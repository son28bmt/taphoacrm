import { createHash } from 'node:crypto';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { audit } from './audit.service.js';
import { decreaseAvailableStock,increaseStock,warehouseGrants } from './stock.service.js';
import { forbidden,HttpError,missing } from '../utils/http-error.js';
import { pagination,pageSize } from '../utils/pagination.js';
import { parse,text,uuid } from '../utils/validation.js';

export const transferStatuses={PREPARING:'Đang soạn',SENT:'Đã gửi',RECEIVED:'Đã nhận đủ',
  DISCREPANCY:'Lệch cần đối chiếu',RECONCILED:'Đã đối chiếu',CANCELLED:'Đã hủy'};
export const transferLimit=50;
const qty=text(16,1).transform(value=>value.replace(',','.')).pipe(z.string().regex(/^\d{1,12}(\.\d{1,3})?$/))
  .transform(value=>new Prisma.Decimal(value));
const warehouseLabel={include:{branch:{select:{name:true}}}};
const waypoints={source:warehouseLabel,destination:warehouseLabel};
const transitions={gui:{from:'PREPARING',to:'SENT'},nhan:{from:'SENT',to:'RECEIVED'},
  'doi-chieu':{from:'DISCREPANCY',to:'RECONCILED'},huy:{from:'PREPARING',to:'CANCELLED'}};
const zero=new Prisma.Decimal(0);

async function scope(db,actor) {
  const ids=(await warehouseGrants(db,actor)).map(row=>row.warehouseId);
  return {ids,where:{OR:[{sourceId:{in:ids}},{destinationId:{in:ids}}]}};
}

export async function transferAlertCount(db,actor) {
  const {where}=await scope(db,actor);
  return db.stockTransfer.count({where:{...where,status:'DISCREPANCY'}});
}

export async function transferList(db,actor,query) {
  const {status}=parse(z.object({status:z.enum(['',...Object.keys(transferStatuses)]).default('')}),query);
  const {where,ids}=await scope(db,actor);
  const page=pagination(query);
  const [rows,alerts]=await Promise.all([
    db.stockTransfer.findMany({where:{...where,status:status||undefined},include:{...waypoints,_count:{select:{lines:true}}},
      orderBy:[{createdAt:'desc'},{id:'desc'}],skip:page.skip,take:page.take}),
    db.stockTransfer.count({where:{...where,status:'DISCREPANCY'}})
  ]);
  return {status,alerts,canCreate:ids.length>0,rows:rows.slice(0,pageSize),page:page.page,hasNext:rows.length>pageSize};
}

export async function transferWarehouses(db,actor) {
  const {ids}=await scope(db,actor);
  const destinations=await db.warehouse.findMany({...warehouseLabel,orderBy:[{branch:{name:'asc'}},{name:'asc'}]});
  return {sources:destinations.filter(row=>ids.includes(row.id)),destinations};
}

export async function transferDetail(db,actor,rawId) {
  const id=parse(uuid,rawId);
  const {ids,where}=await scope(db,actor);
  const row=await db.stockTransfer.findFirst({where:{id,...where},
    include:{...waypoints,actor:{select:{name:true}},lines:{orderBy:{skuId:'asc'}}}});
  if (!row) throw missing();
  return {row,canSend:ids.includes(row.sourceId),canReceive:ids.includes(row.destinationId)};
}

export async function createTransfer(db,actor,body) {
  const canonicalId=uuid.transform(value=>value.toLowerCase());
  const {requestKey,sourceId,destinationId,reference}=parse(z.object({
    requestKey:canonicalId,sourceId:canonicalId,destinationId:canonicalId,reference:text(120,3)
  }),body);
  const {ids}=await scope(db,actor);
  if (!ids.includes(sourceId)) throw forbidden();
  if (sourceId===destinationId) throw new HttpError(400,'Kho gửi và kho nhận phải khác nhau.');
  let raw;
  try { raw=JSON.parse(body.lines); } catch { raw=null; }
  const lines=parse(z.array(z.object({skuId:uuid,quantity:qty.refine(value=>value.gt(0))})).min(1).max(transferLimit),raw)
    .map(line=>({...line,skuId:line.skuId.toLowerCase()})).sort((a,b)=>a.skuId.localeCompare(b.skuId));
  if (new Set(lines.map(line=>line.skuId)).size!==lines.length) throw new HttpError(400,'Mỗi SKU chỉ xuất hiện một lần.');
  const fingerprint=createHash('sha256').update(JSON.stringify({sourceId,destinationId,reference,lines})).digest('hex');
  const previous=async()=>{
    const row=await db.stockTransfer.findUnique({where:{requestKey}});
    if (row&&(row.actorId!==actor.id||row.fingerprint!==fingerprint)) throw new HttpError(409,'Mã phiếu đã được dùng cho thông tin khác.');
    return row;
  };
  const existing=await previous();
  if (existing) return existing;
  try {
    return await db.$transaction(async tx=>{
      const [destination,items]=await Promise.all([
        tx.warehouse.count({where:{id:destinationId}}),
        tx.stockBalance.findMany({where:{warehouseId:sourceId,skuId:{in:lines.map(line=>line.skuId)}},
          select:{sku:{select:{id:true,code:true,name:true,baseUnit:true}}}})
      ]);
      if (!destination) throw new HttpError(400,'Kho nhận không tồn tại.');
      const skus=new Map(items.map(({sku})=>[sku.id,sku]));
      if (skus.size!==lines.length) throw new HttpError(400,'Có mặt hàng chưa được quản lý tại kho gửi.');
      const row=await tx.stockTransfer.create({data:{requestKey,fingerprint,sourceId,destinationId,reference,actorId:actor.id,
        lines:{create:lines.map(({skuId,quantity})=>{
          const {code,name,baseUnit}=skus.get(skuId);
          return {skuId,quantity,code,name,baseUnit};
        })}}});
      await audit(tx,actor,'NPP_TRANSFER_PREPARE',row.id,{sourceId,destinationId});
      return row;
    });
  } catch(error) {
    if (['P2002','P2034'].includes(error.code)) {
      const row=await previous();
      if (row) return row;
    }
    throw error;
  }
}

function lineAmounts(body,lines) {
  const keys=Object.keys(body).filter(key=>key.startsWith('qty_'));
  if (keys.length!==lines.length) throw new HttpError(400,'Nhập số lượng cho từng dòng cần xác nhận, kể cả số 0.');
  return lines.map(line=>({line,amount:parse(qty,body['qty_'+line.skuId])}));
}

export async function changeTransfer(db,actor,rawId,action,body) {
  if (!Object.hasOwn(transitions,action)) throw missing();
  const {from,to}=transitions[action];
  const revision=parse(z.union([z.number(),z.string().regex(/^\d+$/)]).transform(Number).pipe(z.number().int().nonnegative()),body.revision);
  try {
    return await db.$transaction(async tx=>{
      const {row,canSend,canReceive}=await transferDetail(tx,actor,rawId);
      if (!(action==='nhan'?canReceive:canSend)) throw forbidden();
      if (row.status!==from||row.revision!==revision) throw new HttpError(409,'Phiếu đã thay đổi. Kiểm tra trạng thái hiện tại.');
      const now=new Date();
      const state={status:to,revision:{increment:1}};
      let amounts=[];
      if (action==='gui') state.sentAt=now;
      if (action==='nhan') {
        amounts=lineAmounts(body,row.lines);
        const mismatch=amounts.some(({line,amount})=>!amount.eq(line.quantity));
        const note=typeof body.note==='string'?body.note:'';
        if (mismatch&&note.trim().length<3) throw new HttpError(400,'Nhập lý do chênh lệch trước khi xác nhận.');
        state.receiptNote=parse(text(300),note)||null;
        state.status=mismatch?'DISCREPANCY':to;
        state.receivedAt=now;
      }
      if (action==='doi-chieu') {
        amounts=lineAmounts(body,row.lines.filter(line=>line.received.lt(line.quantity)));
        if (amounts.some(({line,amount})=>amount.gt(line.quantity.minus(line.received)))) {
          throw new HttpError(400,'Số hàng xác nhận còn hoặc đã về kho gửi vượt lượng thiếu.');
        }
        state.resolution=parse(text(300,3),body.note);
        state.reconciledAt=now;
      }
      const changed=await tx.stockTransfer.updateMany({where:{id:row.id,revision,status:from},data:state});
      if (!changed.count) throw new HttpError(409,'Phiếu đã thay đổi. Kiểm tra trạng thái hiện tại.');
      const movement=(warehouseId,skuId,quantity,type)=>tx.stockMovement.create({data:{
        warehouseId,skuId,quantity,type,transferId:row.id,actorId:actor.id,reason:row.reference}});
      if (action==='gui') {
        for (const line of row.lines) {
          if (!await decreaseAvailableStock(tx,row.sourceId,line.skuId,line.quantity)) {
            throw new HttpError(409,line.code+' không đủ tồn khả dụng tại kho gửi.');
          }
          await movement(row.sourceId,line.skuId,line.quantity,'TRANSFER_OUT');
        }
      }
      for (const {line,amount} of amounts) {
        const receiving=action==='nhan';
        const warehouseId=receiving?row.destinationId:row.sourceId;
        const credited=receiving?Prisma.Decimal.min(amount,line.quantity):amount;
        await tx.stockTransferLine.update({where:{transferId_skuId:{transferId:row.id,skuId:line.skuId}},
          data:receiving?{received:amount}:{returned:amount}});
        if (credited.gt(zero)) {
          await increaseStock(tx,warehouseId,line.skuId,credited);
          await movement(warehouseId,line.skuId,credited,receiving?'TRANSFER_IN':'TRANSFER_RETURN');
        }
      }
      await audit(tx,actor,'NPP_TRANSFER_'+state.status,row.id,{sourceId:row.sourceId,destinationId:row.destinationId});
    },{isolationLevel:'ReadCommitted',timeout:15000});
  } catch(error) {
    if (error.code==='P2034') throw new HttpError(409,'Tồn kho vừa thay đổi. Kiểm tra phiếu và thử lại.');
    throw error;
  }
}
