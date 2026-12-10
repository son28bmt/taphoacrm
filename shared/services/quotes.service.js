import { z } from 'zod';
import { Prisma } from '@prisma/client';
import { audit } from './audit.service.js';
import { publicContentWhere } from './content.service.js';
import { HttpError,missing } from '../utils/http-error.js';
import { unitPrice } from '../utils/pricing.js';
import { requestScope } from '../utils/request-scope.js';
import { activeStatuses } from '../utils/request-status.js';
import { optionalText,parse,uuid } from '../utils/validation.js';

export const quoteReorderUrl=(config,quote)=>config.CLIENT_ORIGIN.origin+'/lien-he?bao-gia='+quote.reorderToken;
export const quotePdfName=quote=>'bao-gia-'+quote.requestId+'-v'+quote.version+'.pdf';

async function quoteRequest(db,actor,id) {
  const request=await db.request.findFirst({where:{id,...requestScope(actor)},select:{
    id:true,status:true,kind:true,revision:true,interestCode:true,interestName:true,
    customer:{select:{name:true,priceGroup:true}},
    interest:{select:{id:true,kind:true,code:true,orderUnit:true,minOrderQty:true,groupPrices:true}},
    items:{orderBy:{position:'asc'},select:{id:true,productId:true,sku:true,title:true,quantity:true,unit:true,
      product:{select:{groupPrices:true}}}}
  }});
  if (!request) throw missing();
  return request;
}

function itemsFor(request) {
  if (request.items.length) return request.items;
  const product=request.interest;
  if (request.kind!=='QUOTE' || product?.kind!=='PRODUCT' || !(request.interestCode||product.code) || !product.orderUnit) return [];
  return [{id:product.id,productId:product.id,sku:request.interestCode||product.code,title:request.interestName,
    quantity:product.minOrderQty||1,unit:product.orderUnit,product}];
}

export async function quotePanel(db,actor,rawId) {
  const id=parse(uuid,rawId);
  const request=await quoteRequest(db,actor,id);
  const priceGroup=request.customer.priceGroup;
  const versions=await db.quoteVersion.findMany({where:{requestId:id,request:requestScope(actor)},orderBy:{version:'desc'},
    select:{version:true,total:true,createdAt:true,sellerName:true,priceGroup:true}});
  const canQuote=activeStatuses.includes(request.status)||(request.status==='WON'&&!versions.length);
  const items=canQuote?itemsFor(request).map(({product,...line})=>({
    ...line,unitPrice:product?.groupPrices?.[priceGroup]??product?.groupPrices?.STANDARD??''
  })):[];
  return {items,versions,priceGroup};
}

export async function createQuote(db,actor,rawId,body) {
  const id=parse(uuid,rawId);
  const note=parse(optionalText(500),body.note);
  return db.$transaction(async tx=>{
    const request=await quoteRequest(tx,actor,id);
    if (!activeStatuses.includes(request.status)&&request.status!=='WON') {
      throw new HttpError(409,'Hãy mở lại yêu cầu trước khi lập báo giá mới.');
    }
    const lines=itemsFor(request);
    if (!lines.length) throw new HttpError(400,'Yêu cầu chưa có mặt hàng có thể báo giá.');
    const items=lines.map(({id:lineId,productId,sku,title,quantity,unit})=>({
      productId,sku,title,quantity,unit,unitPrice:parse(unitPrice,body['price_'+lineId])
    }));
    const updated=await tx.request.updateMany({where:{id,revision:request.revision,...requestScope(actor)},
      data:{revision:{increment:1}}});
    if (!updated.count) throw new HttpError(409,'Yêu cầu vừa thay đổi. Hãy tải lại trang.');
    const latest=await tx.quoteVersion.findFirst({where:{requestId:id},orderBy:{version:'desc'},select:{version:true}});
    if (request.status==='WON'&&latest) throw new HttpError(409,'Hãy mở lại yêu cầu trước khi lập báo giá mới.');
    const total=items.reduce((sum,item)=>sum+item.quantity*item.unitPrice,0);
    const quote=await tx.quoteVersion.create({data:{requestId:id,version:(latest?.version||0)+1,items,total,note,
      priceGroup:request.customer.priceGroup,customerName:request.customer.name,sellerName:actor.name}});
    await audit(tx,actor,'CREATE_QUOTE',id,{version:quote.version,total});
    return quote;
  });
}

export async function getQuote(db,actor,rawId,rawVersion) {
  const requestId=parse(uuid,rawId);
  const version=parse(z.string().regex(/^[1-9]\d{0,8}$/).transform(Number),rawVersion);
  const quote=await db.quoteVersion.findFirst({where:{requestId,version,request:requestScope(actor)},
    include:{request:{select:{contactEmail:true}},emailNotification:{select:{id:true,status:true,recipient:true,lastTriedAt:true,error:true}}}});
  if (!quote) throw missing();
  return quote;
}

export async function queueQuoteEmail(db,actor,requestId,version) {
  return db.$transaction(async tx=>{
    const quote=await getQuote(tx,actor,requestId,version);
    if (quote.emailNotification) return quote.emailNotification.id;
    if (!quote.request.contactEmail) throw new HttpError(400,'Yêu cầu này chưa có email người nhận.');
    const result=await tx.notificationLog.createMany({data:[{
      requestId:quote.requestId,quoteId:quote.id,kind:'QUOTE_SENT',recipient:quote.request.contactEmail
    }],skipDuplicates:true});
    if (result.count) await audit(tx,actor,'QUEUE_QUOTE_EMAIL',quote.requestId,{version:quote.version});
    return (await tx.notificationLog.findUniqueOrThrow({where:{quoteId:quote.id},select:{id:true}})).id;
  },{isolationLevel:'ReadCommitted'});
}

export async function reorderProducts(db,token,showPrices=false) {
  const parsed=uuid.safeParse(token);
  if (!parsed.success) throw missing();
  const quote=await db.quoteVersion.findUnique({where:{reorderToken:parsed.data},select:{items:true,priceGroup:true}});
  if (!quote) throw missing();
  const products=await db.content.findMany({where:{AND:[publicContentWhere,{kind:'PRODUCT',code:{not:null},
    id:{in:quote.items.map(item=>item.productId).filter(Boolean)}}]},
    select:{id:true,title:true,code:true,orderUnit:true,minOrderQty:true,groupPrices:true,priceText:true,
      inventorySku:{select:{active:true,units:{select:{unit:true,factor:true}}}}}});
  const byId=new Map(products.map(product=>[product.id,product]));
  const items=quote.items.flatMap(item=>{
    const product=byId.get(item.productId);
    if (!product||product.inventorySku?.active===false) return [];
    const {inventorySku,groupPrices,priceText,...visible}=product;
    const unit=product.orderUnit??item.unit;
    const oldFactor=inventorySku?.units.find(entry=>entry.unit===item.unit)?.factor;
    const currentFactor=inventorySku?.units.find(entry=>entry.unit===unit)?.factor;
    if ((inventorySku&&!currentFactor)||(unit!==item.unit&&(!oldFactor||!currentFactor))) return [];
    const converted=unit===item.unit?new Prisma.Decimal(item.quantity):oldFactor.mul(item.quantity).div(currentFactor).ceil();
    const quantity=Prisma.Decimal.max(converted,product.minOrderQty??1).toNumber();
    if (!Number.isInteger(quantity)||quantity>1_000_000) return [];
    const currentPrice=unitPrice.safeParse(groupPrices?.[quote.priceGroup]??groupPrices?.STANDARD);
    const samePrice=currentPrice.success&&new Prisma.Decimal(currentPrice.data).mul(oldFactor??1)
      .eq(new Prisma.Decimal(item.unitPrice).mul(currentFactor??1));
    const changes=[
      ...(unit!==item.unit?['Đã đổi sang quy cách đang bán']:[]),
      ...(quantity!==item.quantity?['Số lượng đã cập nhật theo quy đổi hoặc mức tối thiểu']:[]),
      ...(!samePrice?['Cần xác nhận lại giá hiện hành']:[])
    ];
    return [{...visible,quantity,unit,changes,...(showPrices&&priceText?{publicPriceText:priceText}:{})}];
  });
  return {items,unavailable:quote.items.length-items.length};
}
