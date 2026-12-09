import { Prisma } from '@prisma/client';
import { fulfillmentQuantity } from '../utils/fulfillment-quantity.js';
import { calculateSalesAmount } from '../utils/pricing.js';
import { operationsGrants } from './operations.service.js';

export async function orderTracking(db,actor,order) {
  const [grants,stops,outsideTrip]=await Promise.all([
    operationsGrants(db,actor,['WAREHOUSE','DISPATCHER','DRIVER','ACCOUNTANT']),
    db.deliveryStop.findMany({where:{orderId:order.id},orderBy:[{trip:{day:'desc'}},{id:'asc'}],select:{
      id:true,tripId:true,lines:{select:{quantity:true,issued:true}},
      trip:{select:{day:true,shift:true,routeName:true,status:true,driverId:true,vehicle:{select:{plate:true}},
        settlement:{select:{status:true}},_count:{select:{stops:{where:{result:null}}}}}},
      result:{select:{outcome:true,declaredCod:true,lines:{select:{orderLineId:true,delivered:true,pendingReturn:true,received:true}}}}
    }}),
    db.stockIssue.count({where:{orderId:order.id,stopId:null}})
  ]);
  const inBranch=grants.filter(grant=>grant.branchId===order.branchId);
  const atWarehouse=role=>inBranch.some(grant=>grant.role===role&&grant.warehouseId===order.warehouseId);
  const warehouse=atWarehouse('WAREHOUSE');
  const dispatcher=atWarehouse('DISPATCHER');
  const accountant=inBranch.some(grant=>grant.role==='ACCOUNTANT');
  const driver=inBranch.some(grant=>grant.role==='DRIVER');
  const lineStates=new Map(order.lines.map(line=>[line.id,{line,delivered:new Prisma.Decimal(0),accounted:new Prisma.Decimal(0)}]));
  let expectedCod=new Prisma.Decimal(0);
  let declaredCod=new Prisma.Decimal(0);
  let pendingReturn=false;
  for (const stop of stops) {
    if (!stop.result) continue;
    if (order.payment==='COD') declaredCod=declaredCod.plus(stop.result.declaredCod);
    for (const result of stop.result.lines) {
      const state=lineStates.get(result.orderLineId);
      state.delivered=state.delivered.plus(result.delivered);
      state.accounted=state.accounted.plus(result.delivered).plus(result.pendingReturn);
      pendingReturn||=result.pendingReturn.gt(result.received);
      if (order.payment==='COD') {
        const {factor,unitPrice,discountPercent}=state.line;
        expectedCod=expectedCod.plus(calculateSalesAmount(result.delivered.div(factor),unitPrice,discountPercent));
      }
    }
  }
  const issued=order.lines.some(line=>line.issuedQuantity.gt(0));
  const fullyIssued=issued&&order.lines.every(line=>line.issuedQuantity.gte(fulfillmentQuantity(line)));
  const held=order.lines.some(line=>line.heldQuantity.gt(0));
  const picked=order.lines.some(line=>line.pickedQuantity.gt(line.allocatedQuantity));
  const warehouseState=fullyIssued?'Đã xuất đủ':issued?'Đã xuất một phần':stops.length?'Đã xếp hàng lên kế hoạch chuyến':
    picked?'Đã soạn, chờ xếp chuyến':held?'Đã giữ hàng, chờ soạn':'Chờ giữ hàng';
  const confirmed=stops.some(stop=>stop.result);
  const delivered=confirmed&&[...lineStates.values()].every(({line,delivered})=>delivered.gte(line.baseQuantity));
  const unconfirmed=[...lineStates.values()].some(({line,accounted})=>line.issuedQuantity.gt(accounted));
  const activeTrips=stops.filter(stop=>!stop.result);
  const deliveryState=delivered&&!unconfirmed?'Đã giao đủ':activeTrips.some(stop=>stop.trip.status==='HANDED_OFF')?'Đang giao':
    confirmed?'Đã có kết quả giao, còn phần chưa giao đủ':activeTrips.length?'Đã xếp chuyến':
    unconfirmed?'Chờ xác nhận hàng đã xuất':'Chưa xếp chuyến';

  return {warehouseState,deliveryState,warehouse,dispatcher,picked,fullyIssued,outsideTrip,pendingReturn,confirmed,
    expectedCod,declaredCod,stops:stops.map(stop=>{
      const {trip}=stop;
      const needsIssue=trip.status==='READY'&&stop.lines.some(line=>line.issued.lt(line.quantity));
      const settlement=trip.settlement?.status??(trip.status!=='HANDED_OFF'?'WAITING_HANDOFF':
        trip._count.stops?'WAITING_DELIVERY':'WAITING_SETTLEMENT');
      return {id:stop.id,tripId:stop.tripId,routeName:trip.routeName,day:trip.day,shift:trip.shift,vehicle:trip.vehicle.plate,
        tripStatus:trip.status,outcome:stop.result?.outcome,needsIssue,settlement,
        canOpen:dispatcher||(driver&&trip.driverId===actor.id&&trip.status!=='DRAFT'),
        canSettle:accountant&&(actor.roleCode==='ADMIN'||trip.status==='HANDED_OFF')};
    })};
}
