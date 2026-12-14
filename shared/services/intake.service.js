import { createHash,randomUUID } from 'node:crypto';
import { z } from 'zod';
import { normalizePhone } from '../utils/phone.js';
import { HttpError } from '../utils/http-error.js';
import { optionalEmail,parse,text,uuid } from '../utils/validation.js';
import { publicContentWhere } from './content.service.js';
import { consentPurposes,privacyNotice,privacyVersion } from './settings.service.js';
import { orderUnits } from '../utils/order-units.js';

const itemsSchema=z.array(z.object({productId:uuid,quantity:z.number().int().min(1).max(1000000),
  unit:z.enum(Object.keys(orderUnits))})).max(30);

function parseItems(value) {
  if (value===undefined||value==='') return [];
  if (typeof value==='string') {
    try { value=JSON.parse(value); } catch { throw new HttpError(400,'Danh sách báo giá không hợp lệ.'); }
  }
  const items=parse(itemsSchema,value);
  if (new Set(items.map(item=>item.productId.toLowerCase())).size!==items.length) {
    throw new HttpError(400,'Mỗi mặt hàng chỉ xuất hiện một lần trong danh sách.');
  }
  return items.map(item=>({...item,productId:item.productId.toLowerCase()}));
}

const inputSchema=z.object({
  submissionKey:uuid,kind:z.enum(['CONTACT','CONSULT','QUOTE','CAREER']),name:text(120,2),
  phone:text(24).transform(normalizePhone).refine(Boolean),email:optionalEmail,message:text(3000,5),
  source:text(200).regex(/^\/(?!\/)[a-z0-9/-]*$/),interestId:text(36).optional().transform(value=>value||null).pipe(uuid.nullable()),
  consent:z.literal('1'),policy:text(30,30),website:z.literal('').optional()
});

function resolveDuplicate(existing,fingerprint) {
  if (existing.fingerprint!==fingerprint) throw new HttpError(409,'Mã biểu mẫu đã được dùng cho nội dung khác.');
  return {id:existing.id,notificationId:null};
}

export async function intake(db,site,body,verifySubmission,turnstileEnabled=false) {
  const items=parseItems(body.quoteItems);
  const messageProvided=typeof body.message==='string' && body.message.trim();
  const input=parse(inputSchema,items.length && !messageProvided?{...body,message:'Yêu cầu báo giá theo danh sách mặt hàng.'}:body);
  const {submissionKey,kind,name,phone,email,message,source,interestId,policy}=input;
  if (items.length && kind!=='QUOTE') throw new HttpError(400,'Danh sách mặt hàng chỉ dùng cho yêu cầu báo giá.');
  const fingerprintFields=[kind,name,phone,email,message,source,interestId,policy];
  if (items.length) fingerprintFields.push(items);
  const fingerprint=createHash('sha256').update(JSON.stringify(fingerprintFields)).digest('hex');
  const bySubmission=()=>db.request.findUnique({where:{submissionKey},select:{id:true,fingerprint:true}});
  const previous=await bySubmission();
  if (previous) return resolveDuplicate(previous,fingerprint);
  if (privacyVersion(site,turnstileEnabled)!==policy) throw new HttpError(409,'Chính sách bảo mật đã thay đổi. Hãy tải lại biểu mẫu.');
  await verifySubmission?.();
  try {
    return await db.$transaction(async tx => {
      const interest=interestId?await tx.content.findFirst({where:{AND:[publicContentWhere,{id:interestId}]},
        select:{id:true,title:true,kind:true,code:true}}):null;
      if (interestId && (!interest || !['PRODUCT','SERVICE','PROJECT','CAREER'].includes(interest.kind))) {
        throw new HttpError(400,'Nội dung quan tâm hiện không khả dụng.');
      }
      if (kind==='CAREER' && (!site.careersEnabled || interest?.kind!=='CAREER') || kind!=='CAREER' && interest?.kind==='CAREER') {
        throw new HttpError(400,'Biểu mẫu không phù hợp với nội dung đã chọn.');
      }
      const products=items.length?await tx.content.findMany({where:{AND:[publicContentWhere,
        {id:{in:items.map(item=>item.productId)},kind:'PRODUCT',code:{not:null}}]},
        select:{id:true,title:true,code:true,orderUnit:true,minOrderQty:true}}):[];
      const byId=new Map(products.map(product=>[product.id,product]));
      const lines=items.map(({productId,quantity,unit},position)=>{
        const product=byId.get(productId);
        if (!product) throw new HttpError(400,'Có mặt hàng không còn bán hoặc chưa có SKU.');
        if (product.orderUnit && (unit!==product.orderUnit || quantity<(product.minOrderQty||1))) {
          throw new HttpError(400,'Kiểm tra đơn vị và số lượng tối thiểu của '+product.code+'.');
        }
        return {productId,quantity,unit,position,sku:product.code,title:product.title};
      });
      await tx.$executeRaw`
        INSERT INTO \`Customer\` (id,name,phone,email,source)
        VALUES (${randomUUID()},${name},${phone},${email},${source}) ON DUPLICATE KEY UPDATE id = id`;
      const customer=await tx.customer.findUniqueOrThrow({where:{phone},include:{owner:{select:{active:true}}}});
      const ownerId=kind!=='CAREER'&&customer.owner?.active?customer.ownerId:null;
      const normalize=value=>value?.normalize('NFC').toLocaleLowerCase('vi')||'';
      const conflict=normalize(customer.name)!==normalize(name) || Boolean(email && normalize(customer.email)!==email);
      const row=await tx.request.create({data:{
        submissionKey,fingerprint,kind,customerId:customer.id,ownerId,contactName:name,contactEmail:email,message,
        source,interestId:interest?.id,interestName:interest?.title,interestCode:interest?.kind==='PRODUCT'?interest.code:null,
        consentAt:new Date(),consentPolicy:policy,conflict,
        ...(lines.length?{items:{create:lines}}:{}),
        history:{create:{actorName:'Website',action:'RECEIVED',before:{},after:{status:'NEW',...(ownerId?{ownerId}:{}),
          consent:{policyVersion:policy,purpose:consentPurposes[kind],notice:privacyNotice(site,turnstileEnabled)}}}}
      },select:{id:true}});
      const notification=await tx.notificationLog.create({data:{
        requestId:row.id,kind:kind==='CAREER'?'CAREER':'INTAKE',recipient:kind==='CAREER'?site.hrEmail:site.notifyEmail
      },select:{id:true}});
      const receipt=kind==='QUOTE'&&email?await tx.notificationLog.create({data:{
        requestId:row.id,kind:'QUOTE_RECEIVED',recipient:email
      },select:{id:true}}):null;
      return {id:row.id,notificationId:notification.id,receiptId:receipt?.id};
    },{isolationLevel:'ReadCommitted'});
  } catch(error) {
    if (error.code!=='P2002') throw error;
    const existing=await bySubmission();
    if (!existing) throw error;
    return resolveDuplicate(existing,fingerprint);
  }
}
