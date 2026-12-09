import { createHash } from 'node:crypto';
import { z } from 'zod';
import { audit } from './audit.service.js';
import { operationsGrants } from './operations.service.js';
import { imageContentType } from './media.service.js';
import { quantityFields } from './stock.service.js';
import { forbidden,HttpError,missing } from '../utils/http-error.js';
import { optionalText,parse,text,uuid } from '../utils/validation.js';

export const deliveryOutcomes={DELIVERED:'Giao đủ',PARTIAL:'Giao một phần',FAILED:'Giao thất bại'};
const input=z.object({requestKey:uuid,declaredCod:text(16,1).regex(/^\d{1,16}$/),reason:optionalText(300),reference:optionalText(120)});

function evidenceData(file) {
  if (!file) return null;
  const bytes=file.buffer;
  const mime=imageContentType(bytes)??(bytes.subarray(0,5).toString()==='%PDF-'?'application/pdf':null);
  if (!mime) throw new HttpError(400,'Chứng từ cần là ảnh JPG, PNG, WebP hoặc PDF.');
  return {mime,bytes};
}

export async function confirmDelivery(db,actor,rawTripId,rawStopId,body,file) {
  const tripId=parse(uuid,rawTripId);
  const stopId=parse(uuid,rawStopId);
  const data=parse(input,body);
  data.declaredCod=BigInt(data.declaredCod).toString();
  const quantities=Object.entries(quantityFields(body)).sort(([a],[b])=>a.localeCompare(b));
  const evidence=evidenceData(file);
  const fingerprint=createHash('sha256').update(JSON.stringify({declaredCod:data.declaredCod,
    reason:data.reason,reference:data.reference,quantities,
    ...(evidence?{evidence:createHash('sha256').update(evidence.bytes).digest('hex')}:{})})).digest('hex');
  const args={stopId,driverId:actor.id};
  const existing=()=>db.deliveryConfirmation.findUnique({where:{requestKey:data.requestKey}});
  const replay=result=>{
    if (!result) return null;
    if (result.stopId!==stopId||result.driverId!==actor.id||result.fingerprint!==fingerprint) {
      throw new HttpError(409,'Mã xác nhận đã được sử dụng cho dữ liệu khác.');
    }
    return result;
  };
  try {
    return await db.$transaction(async tx=>{
      const grants=await operationsGrants(tx,actor,['DRIVER']);
      if (!grants.length) throw forbidden();
      const stop=await tx.deliveryStop.findFirst({where:{id:stopId,tripId,trip:{driverId:actor.roleCode==='ADMIN'?undefined:actor.id,status:'HANDED_OFF',
        warehouse:{branchId:{in:grants.map(grant=>grant.branchId)}}}},include:{
          lines:{include:{orderLine:{select:{sku:{select:{standardCost:{select:{baseCost:true}}}}}}}},
          order:{select:{payment:true}}
        }});
      if (!stop) throw missing();
      const previous=replay(await tx.deliveryConfirmation.findUnique({where:{requestKey:data.requestKey}}));
      if (previous) return previous;
      if (stop.order.payment!=='COD'&&data.declaredCod!=='0') throw new HttpError(400,'Đơn này không thu hộ.');
      const amounts=new Map(quantities);
      if (amounts.size!==stop.lines.length) throw new HttpError(400,'Nhập số thực giao cho từng dòng đã lên xe.');
      const lines=stop.lines.map(line=>{
        const delivered=amounts.get(line.orderLineId);
        if (!delivered||delivered.gt(line.issued)) throw new HttpError(400,'Số giao vượt lượng đã lên xe hoặc thiếu dòng hàng.');
        return {orderLineId:line.orderLineId,delivered,pendingReturn:line.issued.minus(delivered),
          baseCost:delivered.gt(0)?line.orderLine.sku.standardCost?.baseCost??null:null};
      });
      if (!lines.length) throw new HttpError(409,'Điểm giao chưa có hàng xuất.');
      const outcome=lines.every(line=>line.pendingReturn.eq(0))?'DELIVERED':lines.some(line=>line.delivered.gt(0))?'PARTIAL':'FAILED';
      if (outcome!=='DELIVERED'&&!data.reason) throw new HttpError(400,'Nhập lý do giao thiếu hoặc không giao được.');
      const result=await tx.deliveryConfirmation.create({data:{...data,...args,fingerprint,outcome,lines:{create:lines},
        ...(evidence?{evidence:{create:evidence}}:{})}});
      await audit(tx,actor,'NPP_DELIVERY_CONFIRM',result.id,{actingRole:actor.roleCode==='ADMIN'?'ADMIN':'DRIVER',tripId,stopId,outcome,declaredCod:data.declaredCod,
        ...(evidence?{evidenceMime:evidence.mime}:{})});
      return result;
    });
  } catch(error) {
    if (error.code==='P2002'||error.code==='P2034') {
      const result=replay(await existing());
      if (result) return result;
      throw new HttpError(409,'Điểm giao đã được xác nhận hoặc vừa thay đổi. Hãy tải lại trang.');
    }
    throw error;
  }
}

export async function getDeliveryEvidence(db,actor,tripId,stopId) {
  const grants=await operationsGrants(db,actor,['DRIVER','DISPATCHER']);
  if (!grants.length) throw forbidden();
  const row=await db.deliveryEvidence.findFirst({where:{confirmation:{stop:{id:parse(uuid,stopId),tripId:parse(uuid,tripId),trip:{
    OR:grants.map(grant=>({warehouse:{branchId:grant.branchId},...(grant.role==='DRIVER'?{driverId:actor.id}:{warehouseId:grant.warehouseId})}))
  }}}}});
  if (!row) throw missing();
  return row;
}
