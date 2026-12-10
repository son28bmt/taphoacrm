import { z } from 'zod';
import { audit } from './audit.service.js';
import { reopenCreditForRetry } from './credit.service.js';
import { operationsGrants } from './operations.service.js';
import { deliveryTotals } from './order-fulfillment.service.js';
import { quantityFields } from './stock.service.js';
import { dateOnly,todayInVietnam } from '../utils/dates.js';
import { forbidden,HttpError,missing } from '../utils/http-error.js';
import { parse,text,uuid } from '../utils/validation.js';
import { Prisma } from '@prisma/client';
import { fulfillmentQuantity,tripCapacity } from '../utils/fulfillment-quantity.js';
import { pagination,pageSize } from '../utils/pagination.js';
import { queueOrderNotifications } from './notifications.service.js';

export const tripStatuses={DRAFT:'Nháp',READY:'Đã chốt chuyến',HANDED_OFF:'Đã bàn giao'};
export const tripShifts={AM:'Ca sáng',PM:'Ca chiều'};
const tripInput=z.object({warehouseId:uuid,vehicleId:uuid,driverId:uuid,
  day:text(10,10).transform(dateOnly),shift:z.enum(Object.keys(tripShifts)),routeName:text(120).optional(),
  routeId:z.union([uuid,z.literal('')]).optional()});
const revisionInput=z.coerce.number().int().nonnegative();
const tripInfo={warehouse:{include:{branch:true}},vehicle:true,driver:{select:{id:true,name:true}},route:{include:{zone:true}}};
const cargoLines={include:{orderLine:{select:{skuCode:true,title:true,baseUnit:true}}}};
const stopInfo={order:{select:{id:true,destination:true,payment:true,status:true,revision:true,deliveryOn:true,deliveryShift:true,
  deliveryRescheduleReason:true,lines:{select:{baseQuantity:true,issuedQuantity:true,retryQuantity:true}}}},lines:cargoLines,
  retryOf:{select:{id:true,stop:{select:{id:true,trip:{select:{id:true,routeName:true}}}}}},
  result:{select:{id:true,outcome:true,declaredCod:true,reason:true,reference:true,createdAt:true,
    retryApprovedAt:true,evidence:{select:{confirmationId:true}},lines:{select:{orderLineId:true,delivered:true,pendingReturn:true,received:true}}}}};
const dueForTrip=trip=>({OR:[{deliveryOn:{lt:trip.day}},{deliveryOn:trip.day,deliveryShift:trip.shift},
  {deliveryOn:trip.day,deliveryShift:null}]});

async function tripAccess(db,actor) {
  const grants=await operationsGrants(db,actor,['DISPATCHER','DRIVER']);
  const dispatcherIds=grants.filter(grant=>grant.role==='DISPATCHER').map(grant=>grant.warehouseId);
  const branches=grants.filter(grant=>grant.role==='DRIVER').map(grant=>grant.branchId);
  if (!dispatcherIds.length&&!branches.length&&actor.roleCode!=='ADMIN') throw forbidden();
  return {dispatcherIds,driverBranches:branches,where:{OR:[{warehouseId:{in:dispatcherIds}},
    {driverId:actor.id,warehouse:{branchId:{in:branches}},status:{in:['READY','HANDED_OFF']}}]}};
}

async function tripChoices(db,warehouses) {
  const selected=await db.warehouse.findMany({where:{id:{in:warehouses}},include:{branch:true},orderBy:{name:'asc'}});
  const branches=selected.map(warehouse=>warehouse.branchId);
  if (!branches.length) return {warehouses:selected,vehicles:[],drivers:[],routes:[]};
  const [vehicles,drivers,routes]=await Promise.all([
    db.deliveryVehicle.findMany({where:{branchId:{in:branches}},include:{branch:true},orderBy:{plate:'asc'}}),
    db.user.findMany({where:{active:true,OR:[{roleCode:'ADMIN'},{operationsAccess:{some:{role:'DRIVER',branchId:{in:branches}}}}]},
      orderBy:{name:'asc'},select:{id:true,name:true,email:true}}),
    db.deliveryRoute.findMany({where:{zone:{branchId:{in:branches}}},include:{zone:{include:{branch:true}}},orderBy:{name:'asc'}})
  ]);
  return {warehouses:selected,vehicles,drivers,routes};
}

export async function listTrips(db,actor,query) {
  const access=await tripAccess(db,actor);
  const {day,driverId,orderId}=parse(z.object({day:text(10,10).or(z.literal('')).optional().transform(value=>value?dateOnly(value):undefined),
    driverId:z.union([uuid,z.literal('')]).optional(),orderId:uuid.optional()}),query);
  const order=orderId?await dispatchOrder(db,access,orderId):null;
  const eligibility=order?{warehouseId:order.warehouseId,status:'DRAFT',stops:{none:{orderId}},
    AND:[{OR:[{day:{gt:order.deliveryOn}},{day:order.deliveryOn,shift:order.deliveryShift??undefined}]}]}:{};
  const {page,skip,take}=pagination(query);
  const admin=actor.roleCode==='ADMIN';
  const [rows,choices,staff]=await Promise.all([
    db.deliveryTrip.findMany({where:{...access.where,...eligibility,day,...(admin?{driverId:driverId||undefined}:{})},
      include:tripInfo,orderBy:[{day:'desc'},{shift:'asc'},{id:'asc'}],skip,take}),
    tripChoices(db,order?[order.warehouseId]:access.dispatcherIds),
    admin?db.user.findMany({where:{OR:[{roleCode:'ADMIN'},{deliveryTrips:{some:{}}},
      {operationsAccess:{some:{role:'DRIVER'}}}]},select:{id:true,name:true,active:true},orderBy:[{name:'asc'},{id:'asc'}]}):[]
  ]);
  return {rows:rows.slice(0,pageSize),choices,staff,order,driverId:driverId||'',page,hasNext:rows.length>pageSize,
    day:day?.toISOString().slice(0,10)||'',today:todayInVietnam()};
}

async function dispatchOrder(db,access,id) {
  const order=await db.salesOrder.findFirst({where:{id,status:'APPROVED',warehouseId:{in:access.dispatcherIds}},
    select:{id:true,warehouseId:true,deliveryOn:true,deliveryShift:true,customer:{select:{name:true}}}});
  if (!order) throw missing();
  return order;
}

async function scopedTrip(db,access,id) {
  const trip=await db.deliveryTrip.findFirst({where:{id,...access.where},include:{...tripInfo,
    stops:{include:stopInfo,orderBy:{position:'asc'}}}});
  if (!trip) throw missing();
  return trip;
}

const retryLinks={where:{retryOfId:{not:null}},select:{retryOfId:true,lines:{select:{orderLineId:true,quantity:true}}}};
const retrySourceFields={id:true,lines:{select:{orderLineId:true,retryQuantity:true}},stop:{select:{trip:{select:{id:true,routeName:true}}}}};

function candidateLines(order,retries,source) {
  return order.lines.map(line=>{
    const retryAllowance=source?.lines.find(entry=>entry.orderLineId===line.id)?.retryQuantity??new Prisma.Decimal(0);
    const free=Prisma.Decimal.min(line.pickedQuantity.minus(line.allocatedQuantity),
      tripCapacity({...line,retryAllowance},retries,source?.id));
    return {...line,free};
  }).filter(line=>line.free.gt(0));
}

function tripCargo(stops) {
  const totals=new Map();
  for (const stop of stops) {
    for (const {orderLine,quantity,issued} of stop.lines) {
      const {skuCode,title,baseUnit}=orderLine;
      const key=JSON.stringify([skuCode,baseUnit]);
      const current=totals.get(key);
      if (current) {
        current.quantity=current.quantity.plus(quantity);
        current.issued=current.issued.plus(issued);
      } else {
        totals.set(key,{skuCode,title,baseUnit,quantity,issued});
      }
    }
  }
  return [...totals.values()].sort((a,b)=>a.skuCode.localeCompare(b.skuCode,'vi')||a.baseUnit.localeCompare(b.baseUnit));
}

export async function tripPrintout(db,actor,rawId,kind) {
  const id=parse(uuid,rawId);
  const root='/quan-tri/van-hanh';
  if (kind==='stops') {
    const trip=await scopedTrip(db,await tripAccess(db,actor),id);
    return {trip,back:root+'/chuyen/'+id};
  }
  const grants=await operationsGrants(db,actor,['DISPATCHER','WAREHOUSE']);
  if (!grants.length) throw forbidden();
  const trip=await db.deliveryTrip.findFirst({where:{id,OR:grants.map(grant=>({
    warehouseId:grant.warehouseId,warehouse:{branchId:grant.branchId},
    status:grant.role==='WAREHOUSE'?{in:['READY','HANDED_OFF']}:undefined
  }))},include:{...tripInfo,stops:{select:{lines:cargoLines},orderBy:{position:'asc'}}}});
  if (!trip) throw missing();
  const dispatching=grants.some(grant=>grant.role==='DISPATCHER'&&grant.warehouseId===trip.warehouseId);
  const back=dispatching?root+'/chuyen/'+id:root+'/kho?warehouseId='+trip.warehouseId;
  return {trip,cargo:tripCargo(trip.stops),back};
}

export async function tripDetail(db,actor,rawId,query={}) {
  const access=await tripAccess(db,actor);
  const trip=await scopedTrip(db,access,parse(uuid,rawId));
  const canEdit=access.dispatcherIds.includes(trip.warehouseId);
  const canDeliver=trip.status==='HANDED_OFF'&&(actor.roleCode==='ADMIN'||
    trip.driverId===actor.id&&access.driverBranches.includes(trip.warehouse.branchId));
  const orderId=parse(uuid.optional(),query.orderId);
  const order=orderId?await dispatchOrder(db,access,orderId):null;
  if (order&&order.warehouseId!==trip.warehouseId) throw missing();
  const allZones=query.allZones==='1'||Boolean(order);
  const suggestedZone=trip.route?.zone;
  const [choices,orders,operationGrants]=await Promise.all([
    canEdit?tripChoices(db,[trip.warehouseId]):null,
    canEdit&&trip.status==='DRAFT'?db.salesOrder.findMany({where:{warehouseId:trip.warehouseId,status:'APPROVED',
      ...dueForTrip(trip),id:{equals:order?.id,notIn:trip.stops.map(stop=>stop.orderId)},
      ...(suggestedZone&&!allZones?{AND:[{OR:[{deliveryPoint:{zoneId:suggestedZone.id}},
        {deliveryPointId:{not:null},deliveryPoint:{is:{zoneId:null}},customer:{zoneId:suggestedZone.id}}]}]}:{}),
      lines:{some:{pickedQuantity:{gt:db.salesOrderLine.fields.allocatedQuantity}}}},
      orderBy:[{deliveryOn:'asc'},{id:'asc'}],take:25,select:{id:true,destination:true,
        deliveryPoint:{select:{zone:{select:{name:true}}}},customer:{select:{zone:{select:{name:true}}}},lines:{select:{
        id:true,skuCode:true,title:true,baseUnit:true,baseQuantity:true,issuedQuantity:true,pickedQuantity:true,allocatedQuantity:true}},
        deliveryStops:{select:{retryOfId:true,lines:{select:{orderLineId:true,quantity:true}},
          result:{select:{retryApprovedAt:true,...retrySourceFields}}}}}}):[],
    operationsGrants(db,actor,['WAREHOUSE','ACCOUNTANT'])
  ]);
  const candidates=orders.flatMap(({deliveryStops,...order})=>{
    const retries=deliveryStops.filter(stop=>stop.retryOfId);
    const choices=[null,...deliveryStops.map(stop=>stop.result).filter(result=>result?.retryApprovedAt)];
    return choices.map(source=>({...order,retry:source,lines:candidateLines(order,retries,source)})).filter(choice=>choice.lines.length);
  });
  const canIssue=trip.status==='READY'&&operationGrants.some(grant=>grant.role==='WAREHOUSE'&&grant.warehouseId===trip.warehouseId);
  const canSettle=trip.status==='HANDED_OFF'&&trip.stops.some(stop=>stop.order.payment==='COD')&&
    operationGrants.some(grant=>grant.role==='ACCOUNTANT'&&grant.branchId===trip.warehouse.branchId);
  return {trip,canEdit,canDeliver,canIssue,canSettle,choices,candidates,cargo:tripCargo(trip.stops),suggestedZone,allZones,order};
}

async function verifyTripAssignments(tx,data,warehouse) {
  const [vehicle,driver]=await Promise.all([
    tx.deliveryVehicle.count({where:{id:data.vehicleId,branchId:warehouse.branchId}}),
    tx.user.count({where:{id:data.driverId,active:true,
      OR:[{roleCode:'ADMIN'},{operationsAccess:{some:{branchId:warehouse.branchId,role:'DRIVER'}}}]}})
  ]);
  if (!vehicle||!driver) throw new HttpError(400,'Xe hoặc tài xế không thuộc chi nhánh của kho.');
}

function tripConflict(error) {
  if (error.code==='P2002') throw new HttpError(409,'Xe, tài xế hoặc thứ tự điểm giao đã được sử dụng.');
  throw error;
}

export async function createTrip(db,actor,body) {
  const {routeId,routeName,...data}=parse(tripInput,body);
  const orderId=parse(uuid.optional(),body.orderId);
  if (data.day<dateOnly(todayInVietnam())) throw new HttpError(400,'Ngày chạy chuyến không thể trước hôm nay.');
  try {
    return await db.$transaction(async tx=>{
      const access=await tripAccess(tx,actor);
      if (!access.dispatcherIds.includes(data.warehouseId)) throw forbidden();
      if (orderId) {
        const order=await dispatchOrder(tx,access,orderId);
        if (order.warehouseId!==data.warehouseId||data.day<order.deliveryOn||
          (+data.day===+order.deliveryOn&&order.deliveryShift&&order.deliveryShift!==data.shift)) {
          throw new HttpError(400,'Chọn kho, ngày và ca phù hợp với đơn cần xếp chuyến.');
        }
      }
      const warehouse=await tx.warehouse.findUniqueOrThrow({where:{id:data.warehouseId}});
      await verifyTripAssignments(tx,data,warehouse);
      const route=routeId?await tx.deliveryRoute.findFirst({where:{id:routeId,zone:{branchId:warehouse.branchId}}}):null;
      if (routeId&&!route) throw new HttpError(400,'Tuyến giao không thuộc chi nhánh của kho.');
      if (!route&&(!routeName||routeName.length<2)) throw new HttpError(400,'Chọn tuyến có sẵn hoặc nhập tên tuyến giao.');
      const trip=await tx.deliveryTrip.create({data:{...data,routeId:route?.id,routeName:route?.name??routeName}});
      await audit(tx,actor,'NPP_TRIP_CREATE',trip.id,{actingRole:'DISPATCHER',warehouseId:warehouse.id});
      return trip;
    });
  } catch(error) { tripConflict(error); }
}

export async function rescheduleDelivery(db,actor,rawTripId,rawStopId,body) {
  const tripId=parse(uuid,rawTripId);
  const stopId=parse(uuid,rawStopId);
  const {revision,day,shift,reason}=parse(z.object({revision:revisionInput,day:text(10,10).transform(dateOnly),
    shift:z.enum(Object.keys(tripShifts)),reason:text(500,3)}),body);
  if (day<dateOnly(todayInVietnam())) throw new HttpError(400,'Ngày giao lại phải từ hôm nay trở đi.');
  return db.$transaction(async tx=>{
    const access=await tripAccess(tx,actor);
    const trip=await scopedTrip(tx,access,tripId);
    if (!access.dispatcherIds.includes(trip.warehouseId)) throw forbidden();
    if (day<trip.day) throw new HttpError(400,'Ngày hẹn lại không thể trước ngày của chuyến giao.');
    const stop=trip.stops.find(item=>item.id===stopId);
    if (!stop) throw missing();
    if (!stop.result) throw new HttpError(409,'Cần xác nhận kết quả giao trước khi hẹn lại.');
    const order=await tx.salesOrder.findUniqueOrThrow({where:{id:stop.order.id},include:{lines:true}});
    if (order.status!=='APPROVED'||order.lines.every(line=>line.issuedQuantity.eq(fulfillmentQuantity(line)))) {
      throw new HttpError(409,'Đơn không còn hàng chưa xuất để hẹn giao lại.');
    }
    if (order.lines.some(line=>line.allocatedQuantity.gt(0))) {
      throw new HttpError(409,'Bỏ phần chưa giao khỏi chuyến đã xếp trước khi đổi lịch.');
    }
    if (!(await deliveryTotals(tx,order)).ready) throw new HttpError(409,'Cần xác nhận toàn bộ phần đã xuất và nhận đủ hàng hoàn.');
    if (order.revision!==revision) throw new HttpError(409,'Đơn vừa thay đổi. Hãy tải lại trang.');
    const changed=await tx.salesOrder.updateMany({where:{id:order.id,revision,status:'APPROVED'},data:{
      deliveryOn:day,deliveryShift:shift,deliveryRescheduleReason:reason,revision:{increment:1}}});
    if (!changed.count) throw new HttpError(409,'Đơn vừa thay đổi. Hãy tải lại trang.');
    await audit(tx,actor,'NPP_DELIVERY_RESCHEDULE',order.id,{tripId,stopId,
      oldDay:order.deliveryOn.toISOString().slice(0,10),oldShift:order.deliveryShift,day:day.toISOString().slice(0,10),shift,reason});
  },{isolationLevel:'ReadCommitted'});
}

export async function authorizeDeliveryRetry(db,actor,rawTripId,rawStopId,body) {
  const tripId=parse(uuid,rawTripId);
  const stopId=parse(uuid,rawStopId);
  const {revision,day,shift,reason}=parse(z.object({revision:revisionInput,day:text(10,10).transform(dateOnly),
    shift:z.enum(Object.keys(tripShifts)),reason:text(500,3)}),body);
  if (day<dateOnly(todayInVietnam())) throw new HttpError(400,'Ngày giao lại phải từ hôm nay trở đi.');
  return db.$transaction(async tx=>{
    const access=await tripAccess(tx,actor);
    const trip=await scopedTrip(tx,access,tripId);
    if (!access.dispatcherIds.includes(trip.warehouseId)) throw forbidden();
    if (day<trip.day) throw new HttpError(400,'Ngày giao lại không thể trước ngày chuyến cũ.');
    const stop=trip.stops.find(item=>item.id===stopId);
    if (!stop) throw missing();
    if (!stop.result||stop.result.outcome==='DELIVERED') throw new HttpError(409,'Điểm giao này chưa có hàng thất bại để giao lại.');
    if (stop.result.retryApprovedAt) throw new HttpError(409,'Lần nhập hoàn này đã được lên lịch giao lại.');
    const order=await tx.salesOrder.findUniqueOrThrow({where:{id:stop.order.id},include:{lines:true}});
    if (order.status!=='APPROVED'||order.lines.some(line=>line.allocatedQuantity.gt(0))) {
      throw new HttpError(409,'Đơn cần còn mở và giải phóng phần đã xếp trước khi giao lại.');
    }
    if (!(await deliveryTotals(tx,order)).ready) throw new HttpError(409,'Cần xác nhận toàn bộ lượng đã xuất và nhập hết hàng hoàn.');
    const receipts=await tx.stockReturn.findMany({where:{confirmationId:stop.result.id},select:{lines:true}});
    const amounts=new Map();
    for (const row of receipts.flatMap(receipt=>receipt.lines)) {
      const matching=stop.lines.filter(line=>row.orderLineId?line.orderLineId===row.orderLineId:line.orderLine.skuCode===row.sku);
      if (matching.length!==1) throw new HttpError(409,'Cần đối chiếu lại mã hàng trên phiếu nhập hoàn cũ.');
      const id=matching[0].orderLineId;
      amounts.set(id,(amounts.get(id)??new Prisma.Decimal(0)).plus(row.sellable));
    }
    const lines=[...amounts].filter(([,amount])=>amount.gt(0));
    if (!lines.length) throw new HttpError(409,'Chưa có hàng hoàn được kho xác nhận có thể bán.');
    if (order.revision!==revision) throw new HttpError(409,'Đơn vừa thay đổi. Hãy tải lại trang.');
    const locked=await tx.salesOrder.updateMany({where:{id:order.id,revision,status:'APPROVED'},data:{
      deliveryOn:day,deliveryShift:shift,deliveryRescheduleReason:reason,revision:{increment:1},
      holdStatus:order.lines.some(line=>line.heldQuantity.gt(0))?'PARTIAL':'NONE'}});
    if (!locked.count) throw new HttpError(409,'Đơn vừa thay đổi. Hãy tải lại trang.');
    if (order.payment==='CREDIT') await reopenCreditForRetry(tx,actor,order);
    const marked=await tx.deliveryConfirmation.updateMany({where:{id:stop.result.id,retryApprovedAt:null},data:{retryApprovedAt:new Date()}});
    if (!marked.count) throw new HttpError(409,'Lần nhập hoàn này đã được lên lịch giao lại.');
    for (const [orderLineId,amount] of lines) {
      const received=stop.result.lines.find(line=>line.orderLineId===orderLineId);
      if (!received||amount.gt(received.pendingReturn)) throw new HttpError(409,'Số hàng hoàn không khớp với xác nhận giao.');
      await tx.deliveryConfirmationLine.update({where:{confirmationId_orderLineId:{confirmationId:stop.result.id,orderLineId}},
        data:{retryQuantity:amount}});
      await tx.salesOrderLine.update({where:{id:orderLineId},data:{retryQuantity:{increment:amount}}});
    }
    await audit(tx,actor,'NPP_DELIVERY_RETRY',order.id,{tripId,stopId,confirmationId:stop.result.id,
      day:day.toISOString().slice(0,10),shift,reason,lines:Object.fromEntries(lines.map(([id,amount])=>[id,amount.toString()]))});
  },{isolationLevel:'ReadCommitted'});
}

export async function changeTrip(db,actor,rawId,action,body) {
  const id=parse(uuid,rawId);
  const revision=parse(revisionInput,body.revision);
  try {
    return await db.$transaction(async tx=>{
      const access=await tripAccess(tx,actor);
      const trip=await scopedTrip(tx,access,id);
      if (!access.dispatcherIds.includes(trip.warehouseId)) throw forbidden();
      if (trip.revision!==revision) throw new HttpError(409,'Chuyến vừa thay đổi. Hãy tải lại trang.');
      if (trip.status==='HANDED_OFF') throw new HttpError(409,'Chuyến đã bàn giao.');
      if (['stop','move','remove','ready'].includes(action)&&trip.status!=='DRAFT') throw new HttpError(409,'Mở lại chuyến nháp để sửa kế hoạch.');
      const locked=await tx.deliveryTrip.updateMany({where:{id,revision},data:{revision:{increment:1}}});
      if (!locked.count) throw new HttpError(409,'Chuyến vừa thay đổi. Hãy tải lại trang.');
      const issued=trip.stops.some(stop=>stop.lines.some(line=>line.issued.gt(0)));
      let detail={};
      if (action==='assign') {
        if (issued) throw new HttpError(409,'Chuyến đã có phiếu xuất theo xe.');
        const data=parse(z.object({vehicleId:uuid,driverId:uuid}),body);
        await verifyTripAssignments(tx,data,trip.warehouse);
        await tx.deliveryTrip.update({where:{id},data});
        detail=data;
      } else if (action==='stop') {
        const orderId=parse(uuid,body.orderId);
        const retryOfId=parse(z.union([uuid,z.literal('')]).optional(),body.retryOfId)||null;
        const quantities=quantityFields(body);
        const order=await tx.salesOrder.findFirst({where:{id:orderId,warehouseId:trip.warehouseId,status:'APPROVED',...dueForTrip(trip)},
          include:{lines:true}});
        if (!order) throw missing();
        const rows=Object.entries(quantities).filter(([,quantity])=>quantity.gt(0));
        if (!rows.length) throw new HttpError(400,'Chọn số lượng xếp chuyến.');
        const changed=await tx.salesOrder.updateMany({where:{id:orderId,revision:order.revision},data:{revision:{increment:1}}});
        if (!changed.count) throw new HttpError(409,'Đơn vừa thay đổi. Hãy tải lại trang.');
        const source=retryOfId?await tx.deliveryConfirmation.findFirst({where:{id:retryOfId,stop:{orderId},
          retryApprovedAt:{not:null}},select:retrySourceFields}):null;
        if (retryOfId&&!source) throw new HttpError(400,'Chọn lượt giao lại thuộc đơn này.');
        const retries=order.lines.some(line=>line.retryQuantity.gt(0))?await tx.deliveryStop.findMany({where:{orderId,...retryLinks.where},
          select:retryLinks.select}):[];
        const available=new Map(candidateLines(order,retries,source).map(line=>[line.id,line.free]));
        for (const [lineId,quantity] of rows) {
          if (!available.has(lineId)||quantity.gt(available.get(lineId))) {
            throw new HttpError(409,'Lượng xếp chuyến vượt phần đã soạn còn trống.');
          }
          await tx.salesOrderLine.update({where:{id:lineId},data:{allocatedQuantity:{increment:quantity}}});
        }
        const position=(trip.stops.at(-1)?.position||0)+1;
        const stop=await tx.deliveryStop.create({data:{tripId:id,orderId,position,retryOfId,
          lines:{create:rows.map(([orderLineId,quantity])=>({orderLineId,quantity}))}}});
        detail={stopId:stop.id,orderId};
      } else if (action==='trim') {
        if (trip.status!=='READY') throw new HttpError(409,'Chỉ xác nhận phần thiếu trước khi bàn giao chuyến đã chốt.');
        const stopId=parse(uuid,body.stopId);
        const reason=parse(text(300,3),body.reason);
        const stop=trip.stops.find(entry=>entry.id===stopId);
        if (!stop) throw missing();
        const short=stop.lines.filter(line=>line.issued.lt(line.quantity));
        if (!short.length) throw new HttpError(409,'Điểm giao đã xuất đủ.');
        await tx.salesOrder.update({where:{id:stop.orderId},data:{revision:{increment:1}}});
        for (const line of short) {
          const remaining=line.quantity.minus(line.issued);
          await tx.salesOrderLine.update({where:{id:line.orderLineId},data:{allocatedQuantity:{decrement:remaining}}});
          const where={stopId_orderLineId:{stopId,orderLineId:line.orderLineId}};
          if (line.issued.gt(0)) await tx.deliveryStopLine.update({where,data:{quantity:line.issued}});
          else await tx.deliveryStopLine.delete({where});
        }
        if (stop.lines.every(line=>line.issued.eq(0))) await tx.deliveryStop.delete({where:{id:stopId}});
        detail={stopId,reason,short:short.map(line=>({sku:line.orderLine.skuCode,quantity:line.quantity.minus(line.issued).toString()}))};
      } else if (action==='remove'||action==='move') {
        const stopId=parse(uuid,body.stopId);
        const stop=trip.stops.find(entry=>entry.id===stopId);
        if (!stop) throw missing();
        if (action==='move') {
          const position=parse(z.coerce.number().int().positive().max(1000),body.position);
          const other=trip.stops.find(entry=>entry.position===position&&entry.id!==stop.id);
          if (other) await tx.deliveryStop.update({where:{id:other.id},data:{position:-position}});
          await tx.deliveryStop.update({where:{id:stop.id},data:{position}});
          if (other) await tx.deliveryStop.update({where:{id:other.id},data:{position:stop.position}});
        } else {
          await tx.salesOrder.update({where:{id:stop.orderId},data:{revision:{increment:1}}});
          for (const line of stop.lines) await tx.salesOrderLine.update({where:{id:line.orderLineId},data:{allocatedQuantity:{decrement:line.quantity}}});
          await tx.deliveryStop.delete({where:{id:stop.id}});
        }
        detail={stopId};
      } else if (action==='ready'||action==='reopen'||action==='handoff') {
        if (action==='ready'&&!trip.stops.length) throw new HttpError(400,'Chuyến chưa có điểm giao.');
        if (action==='reopen'&&(trip.status!=='READY'||issued)) throw new HttpError(409,'Chỉ mở lại chuyến đã chốt và chưa xuất hàng.');
        if (action==='handoff'&&(trip.status!=='READY'||!trip.stops.length||trip.stops.some(stop=>stop.lines.some(line=>line.issued.lt(line.quantity))))) {
          throw new HttpError(409,'Chưa xuất đủ lượng đã xếp chuyến.');
        }
        if (action==='ready'||action==='handoff') await verifyTripAssignments(tx,trip,trip.warehouse);
        const status={ready:'READY',reopen:'DRAFT',handoff:'HANDED_OFF'}[action];
        await tx.deliveryTrip.update({where:{id},data:{status}});
        if (action==='handoff') await queueOrderNotifications(tx,trip.stops.map(stop=>stop.orderId),'ORDER_SHIPPED');
        detail={status};
      } else throw missing();
      await audit(tx,actor,'NPP_TRIP_'+action.toUpperCase(),id,{...detail,actingRole:'DISPATCHER'});
      if (action==='stop') return detail.stopId;
    },{isolationLevel:'ReadCommitted'});
  } catch(error) { tripConflict(error); }
}
