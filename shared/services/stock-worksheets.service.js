import { createHash } from 'node:crypto';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { audit } from './audit.service.js';
import { adjustmentTypes,recordStockAdjustment,stockReceiptForm,warehouseGrants } from './stock.service.js';
import { forbidden,HttpError,missing } from '../utils/http-error.js';
import { pagination,pageSize } from '../utils/pagination.js';
import { parse,text,uuid } from '../utils/validation.js';

export const worksheetLimit=50;
export const worksheetLabels={COUNT:'Kiểm kho',ADJUST:'Điều chỉnh tồn'};
export const worksheetKind=z.enum(Object.keys(worksheetLabels));
const quantity=text(16,1).transform(value=>value.replace(',','.')).pipe(z.string().regex(/^\d{1,12}(\.\d{1,3})?$/));
const snapshot={skuId:uuid,expected:quantity,quantity,note:text(250).default('')};
const countLine=z.object(snapshot);
const adjustLine=z.object({...snapshot,expected:quantity.optional(),type:z.enum(Object.keys(adjustmentTypes)),
  quantity:quantity.refine(value=>Number(value)>0)});
const header=z.object({requestKey:uuid,warehouseId:uuid,reason:text(300).default(''),
  revision:z.coerce.number().int().nonnegative(),intent:z.enum(['draft','post'])});

export async function worksheetList(db,actor,kind,query) {
  const optionalId=z.union([uuid,z.literal('')]).optional();
  const {warehouseId,branchId}=parse(z.object({warehouseId:optionalId,branchId:optionalId}),query);
  const {warehouses}=await stockReceiptForm(db,actor);
  if (warehouseId&&!warehouses.some(warehouse=>warehouse.id===warehouseId)) throw forbidden();
  const branches=[...new Map(warehouses.map(row=>[row.branchId,{id:row.branchId,name:row.branch.name}])).values()];
  if (branchId&&!branches.some(branch=>branch.id===branchId)) throw forbidden();
  const page=pagination(query);
  const rows=await db.stockWorksheet.findMany({where:{kind,warehouseId:warehouseId||{in:warehouses.map(warehouse=>warehouse.id)},
    ...(branchId?{warehouse:{branchId}}:{})},
    include:{warehouse:{include:{branch:true}},actor:{select:{name:true}}},orderBy:[{createdAt:'desc'},{id:'desc'}],skip:page.skip,take:page.take});
  return {warehouses,branches,branchId:branchId||'',warehouseId:warehouseId||'',rows:rows.slice(0,pageSize),page:page.page,hasNext:rows.length>pageSize};
}

export async function worksheetForm(db,actor,kind,query,id) {
  const data=await stockReceiptForm(db,actor,{warehouseId:query.warehouseId});
  const sheet=id?await db.stockWorksheet.findFirst({where:{id:parse(uuid,id),kind,
    warehouseId:{in:data.warehouses.map(warehouse=>warehouse.id)}},include:{actor:{select:{name:true}},postedBy:{select:{name:true}}}}):null;
  if (id&&!sheet) throw missing();
  const warehouse=sheet?data.warehouses.find(warehouse=>warehouse.id===sheet.warehouseId):data.warehouse;
  let lines=sheet?.lines??[];
  if (!sheet&&warehouse&&query.skuId) {
    const sku=await db.inventorySku.findUnique({where:{id:parse(uuid,query.skuId)},select:{id:true,code:true,name:true,baseUnit:true,
      stockBalances:{where:{warehouseId:warehouse.id},select:{onHand:true}}}});
    if (!sku) throw missing();
    if (kind!=='COUNT'||sku.stockBalances.length) {
      lines=[{skuId:sku.id,code:sku.code,name:sku.name,baseUnit:sku.baseUnit,expected:sku.stockBalances[0]?.onHand.toString()??'0',
        quantity:kind==='COUNT'?'':'1',type:'ADJUST_IN',note:''}];
    }
  }
  return {...data,sheet,warehouse,lines,seedSkuId:!sheet?query.skuId:undefined};
}

function worksheetLines(kind,raw,intent) {
  let input;
  try { input=typeof raw==='string'?JSON.parse(raw):raw; } catch { input=null; }
  const schema=kind==='COUNT'?(intent==='draft'?countLine.extend({quantity:quantity.or(z.literal(''))}):countLine):adjustLine;
  const rows=parse(z.array(schema).min(1).max(worksheetLimit),input);
  const lines=rows.map(({skuId,expected,quantity:qty,...line})=>({...line,skuId:skuId.toLowerCase(),
    expected:new Prisma.Decimal(expected??0).toString(),quantity:qty===''?'':new Prisma.Decimal(qty).toString()})).sort((a,b)=>a.skuId.localeCompare(b.skuId));
  if (new Set(lines.map(line=>line.skuId)).size!==lines.length) throw new HttpError(400,'Mỗi SKU chỉ được nhập một lần.');
  return lines;
}

export async function saveWorksheet(db,actor,kind,body) {
  const {requestKey,warehouseId,revision,intent,reason:note}=parse(header,body);
  const grants=await warehouseGrants(db,actor);
  if (!grants.some(grant=>grant.warehouseId===warehouseId)) throw forbidden();
  const reason=kind==='ADJUST'?parse(text(300,3),note):note||'Kiểm kho';
  const lines=worksheetLines(kind,body.lines,intent);
  const fingerprint=createHash('sha256').update(JSON.stringify({kind,warehouseId,reason,lines})).digest('hex');
  const verify=entry=>{
    if (entry&&(entry.warehouseId!==warehouseId||entry.kind!==kind)) throw forbidden();
    if (entry?.postedAt&&entry.fingerprint!==fingerprint) throw new HttpError(409,'Phiếu đã ghi sổ.');
    return entry;
  };

  try {
    return await db.$transaction(async tx=>{
      const previous=verify(await tx.stockWorksheet.findUnique({where:{requestKey}}));
      if (previous?.postedAt||previous?.fingerprint===fingerprint&&intent==='draft') return previous;
      if (previous&&previous.revision!==revision) throw new HttpError(409,'Phiếu đã được cập nhật. Mở lại phiếu để xem dữ liệu mới.');
      if (!previous&&revision!==0) throw missing();
      const skus=await tx.inventorySku.findMany({where:{id:{in:lines.map(line=>line.skuId)}},select:{id:true,code:true,name:true,baseUnit:true,
        stockBalances:{where:{warehouseId},select:{skuId:true}}}});
      const byId=new Map(skus.map(sku=>[sku.id,sku]));
      if (byId.size!==lines.length) throw new HttpError(400,'Có mặt hàng không còn trong danh mục.');
      const savedLines=lines.map(line=>{
        const {code,name,baseUnit,stockBalances}=byId.get(line.skuId);
        if (kind==='COUNT'&&!stockBalances.length) throw new HttpError(400,code+' chưa có tại kho đã chọn. Hãy nhập kho hoặc điều chỉnh tăng tồn trước.');
        const delta=kind==='COUNT'&&line.quantity!==''?new Prisma.Decimal(line.quantity).minus(line.expected).toString():null;
        return {...line,code,name,baseUnit,delta};
      });
      const state={fingerprint,reason,lines:savedLines,
        ...(intent==='post'?{postedAt:new Date(),postedById:actor.id}:{})};
      let entry;
      if (previous) {
        const result=await tx.stockWorksheet.updateMany({where:{id:previous.id,revision,postedAt:null},data:{...state,revision:{increment:1}}});
        if (!result.count) throw new HttpError(409,'Phiếu vừa thay đổi. Mở lại phiếu để kiểm tra.');
        entry=await tx.stockWorksheet.findUniqueOrThrow({where:{id:previous.id}});
      } else {
        entry=await tx.stockWorksheet.create({data:{...state,requestKey,warehouseId,kind,actorId:actor.id}});
      }
      if (intent==='post') {
        for (const line of savedLines) {
          let quantity=new Prisma.Decimal(line.quantity);
          let type=line.type;
          if (kind==='COUNT') {
            await tx.$queryRaw`SELECT skuId FROM StockBalance WHERE warehouseId=${warehouseId} AND skuId=${line.skuId} FOR UPDATE`;
            const balance=await tx.stockBalance.findUniqueOrThrow({where:{warehouseId_skuId:{warehouseId,skuId:line.skuId}}});
            if (!balance.onHand.eq(line.expected)) throw new HttpError(409,line.code+' đã phát sinh biến động. Chọn lại dòng và kiểm đếm trước khi cân bằng.');
            if (quantity.lt(balance.held.plus(balance.quarantined))) {
              throw new HttpError(409,line.code+' có số đếm thấp hơn tổng hàng đang giữ và cách ly.');
            }
            const delta=quantity.minus(balance.onHand);
            if (delta.isZero()) continue;
            type=delta.gt(0)?'ADJUST_IN':'ADJUST_OUT';
            quantity=delta.abs();
          }
          try {
            await recordStockAdjustment(tx,actor,{warehouseId,skuId:line.skuId,quantity,type,reason,worksheetId:entry.id});
          } catch(error) {
            if (error instanceof HttpError) throw new HttpError(error.status,line.code+' · '+error.message);
            throw error;
          }
        }
      }
      await audit(tx,actor,intent==='post'?'NPP_STOCK_WORKSHEET_POST':'NPP_STOCK_WORKSHEET_DRAFT',entry.id,
        {kind,warehouseId,lines:savedLines.length,revision:entry.revision});
      return entry;
    },{isolationLevel:'ReadCommitted',timeout:15000});
  } catch(error) {
    if (['P2002','P2034'].includes(error.code)||error.status===409) {
      const replay=verify(await db.stockWorksheet.findUnique({where:{requestKey}}));
      if (replay?.fingerprint===fingerprint&&(replay.postedAt||intent==='draft')) return replay;
      if (error.code) throw new HttpError(409,'Phiếu hoặc tồn kho vừa thay đổi. Kiểm tra lại trước khi ghi sổ.');
    }
    throw error;
  }
}
