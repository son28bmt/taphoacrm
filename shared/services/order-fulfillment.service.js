import { Prisma } from '@prisma/client';
import { HttpError } from '../utils/http-error.js';
import { calculateSalesAmount } from '../utils/pricing.js';
import { releaseHeldLines } from './stock.service.js';
import { fulfillmentQuantity } from '../utils/fulfillment-quantity.js';

const zero=new Prisma.Decimal(0);

export async function deliveryTotals(db,order) {
  const confirmed=await db.deliveryConfirmationLine.findMany({where:{confirmation:{stop:{orderId:order.id}}},
    select:{orderLineId:true,delivered:true,pendingReturn:true,received:true}});
  return summarizeDelivery(order,confirmed);
}

export function summarizeDelivery(order,confirmed) {
  const byLine=new Map(order.lines.map(line=>[line.id,{delivered:zero,issued:zero}]));
  let returnsComplete=true;
  for (const line of confirmed) {
    const totals=byLine.get(line.orderLineId);
    totals.delivered=totals.delivered.plus(line.delivered);
    totals.issued=totals.issued.plus(line.delivered).plus(line.pendingReturn);
    if (!line.pendingReturn.eq(line.received)) returnsComplete=false;
  }
  const delivered=order.lines.reduce((sum,line)=>sum.plus(calculateSalesAmount(
    byLine.get(line.id).delivered.div(line.factor),line.unitPrice,line.discountPercent)),zero);
  const hasIssued=order.lines.some(line=>line.issuedQuantity.gt(0));
  const fullyIssued=hasIssued&&order.lines.every(line=>line.issuedQuantity.eq(fulfillmentQuantity(line)));
  const ready=hasIssued&&returnsComplete&&order.lines.every(line=>byLine.get(line.id).issued.eq(line.issuedQuantity));
  return {delivered,hasIssued,fullyIssued,ready};
}

export async function stopOrderFulfillment(tx,actor,order,reason,data,{keepIssued=false}={}) {
  // Follow the same lock order as a trip stock issue: trips, order, stock balances.
  const stops=await tx.deliveryStop.findMany({where:{orderId:order.id},include:{lines:true,
    trip:{select:{id:true,revision:true,status:true}}},orderBy:{tripId:'asc'}});
  const removable=[];
  const perLine=new Map();
  for (const stop of stops) {
    const trip=stop.trip;
    if (keepIssued&&trip.status==='HANDED_OFF') continue;
    if (trip.status==='HANDED_OFF'||stop.lines.some(line=>line.issued.gt(0))) {
      throw new HttpError(409,'Điểm giao đã xuất hoặc chưa bàn giao xong. Hãy xử lý chứng từ của chuyến.');
    }
    const changed=await tx.deliveryTrip.updateMany({where:{id:trip.id,revision:trip.revision,status:trip.status},
      data:{revision:{increment:1}}});
    if (!changed.count) throw new HttpError(409,'Chuyến vừa thay đổi. Hãy tải lại trang.');
    removable.push(stop);
    for (const line of stop.lines) {
      const existing=perLine.get(line.orderLineId);
      perLine.set(line.orderLineId,existing?existing.plus(line.quantity):line.quantity);
    }
  }
  const changed=await tx.salesOrder.updateMany({where:{id:order.id,revision:order.revision,status:order.status},
    data:{...data,holdStatus:'NONE',holdExpiresAt:null,revision:{increment:1}}});
  if (!changed.count) throw new HttpError(409,'Đơn vừa thay đổi. Hãy tải lại trang.');
  for (const line of order.lines) {
    if (!line.allocatedQuantity.eq(perLine.get(line.id)||0)) throw new HttpError(409,'Lượng đã xếp chuyến cần được đối chiếu.');
    if (line.allocatedQuantity.gt(0)) {
      await tx.salesOrderLine.update({where:{id:line.id},data:{allocatedQuantity:0}});
      line.allocatedQuantity=zero;
    }
  }
  for (const stop of removable) {
    await tx.deliveryStop.delete({where:{id:stop.id}});
    if (stop.trip.status==='READY' && !await tx.deliveryStop.count({where:{tripId:stop.tripId}})) {
      await tx.deliveryTrip.update({where:{id:stop.tripId},data:{status:'DRAFT'}});
    }
  }
  await releaseHeldLines(tx,actor,order,reason.slice(0,300));
  return removable.map(stop=>stop.tripId);
}
