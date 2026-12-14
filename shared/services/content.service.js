import { z } from 'zod';
import { parse,text,optionalText,httpsLink,uuid } from '../utils/validation.js';
import { HttpError,missing } from '../utils/http-error.js';
import { slugify } from '../utils/slug.js';
import { audit } from './audit.service.js';
import { contentKinds } from './settings.service.js';
import { categoryKinds,publication,sortOrder } from './categories.service.js';
import { pagination,pageSize } from '../utils/pagination.js';
import { orderUnits } from '../utils/order-units.js';
import { priceGroup,priceGroups,unitPrice } from '../utils/pricing.js';

export const contentKind=z.enum(Object.keys(contentKinds));
const mediaId=optionalText(36).pipe(uuid.nullable());
const contentInput=z.object({
  kind:contentKind,title:text(180,2),slug:text(160).optional(),summary:text(500).default(''),body:text(24000).default(''),
  metaTitle:optionalText(180),metaDesc:optionalText(320),tags:optionalText(320),code:optionalText(80),
  specs:optionalText(2000),priceText:optionalText(100),phone:optionalText(32),link:httpsLink,
  orderUnit:z.union([z.literal(''),z.enum(Object.keys(orderUnits)),z.null()]).transform(value=>value||null).optional(),
  minOrderQty:z.union([z.literal(''),z.null(),z.number(),z.string().regex(/^\d+$/)])
    .transform(value=>value===''||value===null?null:Number(value)).pipe(z.number().int().positive().max(2147483647).nullable()).optional(),
  deliveryArea:optionalText(500).optional(),
  originCountry:optionalText(120).optional(),
  responsibleEntity:optionalText(250).optional(),
  publicSaleRestricted:z.enum(['yes','no']).transform(value=>value==='yes').optional(),
  groupPrices:z.partialRecord(priceGroup,z.union([unitPrice,z.literal(''),z.null()])).optional(),
  sortOrder,status:publication,categoryId:mediaId,coverId:mediaId,gallery:z.array(uuid).max(12).default([])
});
export const publicContentWhere={
  status:'PUBLISHED',
  OR:[{categoryId:null},{category:{is:{status:'PUBLISHED'}}}],
  AND:[{OR:[
    {kind:{not:'PRODUCT'}},
    {publicSaleRestricted:false,AND:[
      {OR:[{code:null},{code:{not:'8674658'}}]},
      {NOT:{OR:['Bia','Rượu','Ruou','Beer','Wine'].flatMap(name=>[
        {title:name},{title:{startsWith:name+' '}}
      ])}}
    ]}
  ]}]
};
const sort=[{sortOrder:'asc'},{title:'asc'},{id:'asc'}];
const imageFields={coverId:true,inventorySku:{select:{imageReference:true}}};
const productCardFields={code:true,specs:true,orderUnit:true,priceText:true};

function withPublicImage({inventorySku,...item}) {
  let imageSrc=item.coverId?'/media/'+item.coverId:null;
  if (!imageSrc&&item.kind==='PRODUCT'&&inventorySku?.imageReference) {
    const parsed=httpsLink.safeParse(inventorySku.imageReference);
    if (parsed.success) imageSrc=parsed.data;
  }
  return {...item,imageSrc};
}

export async function listContent(db,kind,query={}) {
  const page=pagination(query);
  const items=await db.content.findMany({where:{kind},orderBy:sort,skip:page.skip,take:page.take,
    include:{category:{select:{name:true}}}});
  return {items:items.slice(0,pageSize),page:page.page,hasNext:items.length>pageSize};
}
export async function publicContent(db,kind,limit=12) {
  const items=await db.content.findMany({where:{AND:[publicContentWhere,{kind}]},orderBy:sort,take:limit,
    select:{id:true,kind:true,title:true,slug:true,...imageFields,summary:true,phone:true,link:true,
      ...(kind==='PRODUCT'?productCardFields:{})}});
  return items.map(withPublicImage);
}
export async function publicListing(db,kind,query) {
  const filter=parse(z.object({group:text(160).optional(),q:text(100).optional()}),query);
  const page=pagination(query);
  const category=filter.group?await db.category.findFirst({where:{kind,slug:filter.group,status:'PUBLISHED'}}):null;
  if (filter.group && !category) throw missing();
  const search=filter.q?{OR:[{title:{contains:filter.q}},{code:{contains:filter.q}}]}:{};
  const items=await db.content.findMany({
    where:{AND:[publicContentWhere,{kind,categoryId:category?.id},search]},
    orderBy:sort,skip:page.skip,take:page.take,
    select:{id:true,kind:true,title:true,slug:true,summary:true,...imageFields,...(kind==='PRODUCT'?productCardFields:{code:true}),
      ...(kind==='ABOUT'?{body:true,link:true,gallery:{select:{id:true,name:true}}}:{})}
  });
  return {items:items.slice(0,pageSize).map(withPublicImage),page:page.page,hasNext:items.length>pageSize,category,filter};
}

export async function quoteProducts(db,query) {
  const {q}=parse(z.object({q:text(100).default('')}),query);
  return db.content.findMany({
    where:{AND:[publicContentWhere,{kind:'PRODUCT',code:{not:null},
      ...(q?{OR:[{title:{contains:q}},{code:{contains:q}}]}:{})}]},
    orderBy:sort,take:12,select:{id:true,title:true,code:true,orderUnit:true,minOrderQty:true}
  });
}

export async function quoteCatalog(db,query={}) {
  const {q,group}=parse(z.object({q:text(100).default(''),group:text(160).default('')}),query);
  const {page,skip,take}=pagination(query);
  const where={AND:[publicContentWhere,{kind:'PRODUCT',code:{not:null},
    ...(group?{category:{kind:'PRODUCT',status:'PUBLISHED',slug:group}}:{}),
    ...(q?{OR:[{title:{contains:q}},{code:{contains:q}}]}:{})}]};
  const [rows,total]=await Promise.all([
    db.content.findMany({where,orderBy:sort,skip,take,select:{id:true,kind:true,title:true,code:true,orderUnit:true,minOrderQty:true,...imageFields}}),
    db.content.count({where})
  ]);
  return {items:rows.slice(0,pageSize).map(withPublicImage),total,nextPage:rows.length>pageSize?page+1:null};
}
export async function publicDetail(db,kind,slug) {
  const record=await db.content.findFirst({where:{AND:[publicContentWhere,{kind,slug}]},
    include:{category:{select:{name:true,slug:true}},gallery:{select:{id:true,name:true},orderBy:[{createdAt:'asc'},{id:'asc'}]},
      inventorySku:imageFields.inventorySku}});
  if (!record) throw missing();
  return withPublicImage(record);
}
export async function getContent(db,id) {
  const record=await db.content.findUnique({where:{id:parse(uuid,id)},include:{gallery:{select:{id:true}}}});
  if (!record) throw missing();
  return record;
}

export async function saveContent(db,actor,rawId,input) {
  const id=rawId?parse(uuid,rawId):null;
  const gallery=typeof input.gallery==='string'?input.gallery.split(/[\s,]+/).filter(Boolean):input.gallery;
  const submittedPrices=Object.keys(priceGroups).filter(code=>Object.hasOwn(input,'price_'+code));
  const groupPrices=submittedPrices.length?Object.fromEntries(submittedPrices.map(code=>[code,input['price_'+code]])):input.groupPrices;
  const fields=parse(contentInput,{...input,gallery,groupPrices});
  const uniqueGallery=[...new Set(fields.gallery)];
  const {gallery:discard,...data}=fields;
  if (data.groupPrices) {
    data.groupPrices=Object.fromEntries(Object.entries(data.groupPrices).filter(([,value])=>value!==''&&value!==null));
  }
  data.slug=slugify(data.slug||data.title);
  if (!data.slug) throw new HttpError(400,'Slug không hợp lệ.');
  if (data.kind==='PRODUCT' && data.code) {
    data.code=data.code.normalize('NFKC').toUpperCase().replace(/\s+/g,'-');
    if (data.code.length>80 || !/^[\p{L}\p{N}][\p{L}\p{N}._/-]*$/u.test(data.code)) {
      throw new HttpError(400,'SKU phải bắt đầu bằng chữ hoặc số và chỉ dùng chữ, số hoặc ký tự . _ / -.');
    }
  }
  return db.$transaction(async tx => {
    let old;
    if (id) {
      old=await tx.content.findUnique({where:{id},select:{kind:true,orderUnit:true,minOrderQty:true}});
      if (!old) throw missing();
      if (old.kind!==data.kind) throw new HttpError(409,'Không thể đổi loại của nội dung đã lưu.');
    }
    if (data.kind==='PRODUCT') {
      const unit=data.orderUnit===undefined?old?.orderUnit:data.orderUnit;
      const minimum=data.minOrderQty===undefined?old?.minOrderQty:data.minOrderQty;
      if (minimum && !unit) throw new HttpError(400,'Chọn đơn vị bán khi nhập số lượng tối thiểu.');
    } else {
      data.orderUnit=null;
      data.minOrderQty=null;
      data.deliveryArea=null;
      delete data.groupPrices;
    }
    const category=data.categoryId&&categoryKinds.includes(data.kind)
      ?await tx.category.findFirst({where:{id:data.categoryId,kind:data.kind},select:{id:true,status:true}}):null;
    if (data.categoryId&&!category) {
      throw new HttpError(400,'Danh mục không phù hợp với nội dung.');
    }
    const images=[...new Set([data.coverId,...uniqueGallery].filter(Boolean))];
    if (images.length && await tx.media.count({where:{id:{in:images}}})!==images.length) {
      throw new HttpError(400,'Có ảnh không tồn tại trong thư viện.');
    }
    const refs=uniqueGallery.map(id=>({id}));
    const row=id?await tx.content.update({where:{id},data:{...data,gallery:{set:refs}}}):
      await tx.content.create({data:{...data,gallery:{connect:refs}}});
    if (data.kind==='PRODUCT'&&data.status==='PUBLISHED'&&category) {
      if (category.status==='HIDDEN') throw new HttpError(400,'Danh mục đang ẩn. Hãy xuất bản danh mục trước khi xuất bản sản phẩm.');
      if (category.status==='DRAFT') {
        await tx.category.update({where:{id:category.id},data:{status:'PUBLISHED'}});
        await audit(tx,actor,'UPDATE_CATEGORY',category.id,{status:'PUBLISHED',productId:row.id});
      }
    }
    await audit(tx,actor,id?'UPDATE_CONTENT':'CREATE_CONTENT',row.id,{kind:row.kind,status:row.status});
    return row;
  },{isolationLevel:'Serializable'});
}

export async function deleteContent(db,actor,id) {
  id=parse(uuid,id);
  await db.$transaction(async tx => {
    if (!await tx.content.findUnique({where:{id},select:{id:true}})) throw missing();
    await tx.content.delete({where:{id}});
    await audit(tx,actor,'DELETE_CONTENT',id);
  });
}
