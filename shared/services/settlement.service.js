import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { audit } from './audit.service.js';
import { operationsGrants } from './operations.service.js';
import { forbidden,HttpError,missing } from '../utils/http-error.js';
import { optionalText,parse,text,uuid } from '../utils/validation.js';
import { calculateSalesAmount } from '../utils/pricing.js';
import { pagination,pageSize } from '../utils/pagination.js';
import { dateOnly } from '../utils/dates.js';
import { tripStatuses } from './trips.service.js';

export const settlementStatuses={MATCHED:'Đã đối soát',DISPUTED:'Có chênh lệch',RESOLVED:'Đã xử lý chênh lệch'};
const zero=new Prisma.Decimal(0);

async function accountantScope(db,actor) {
  if (actor.roleCode==='ADMIN') return {};
  const grants=await operationsGrants(db,actor,['ACCOUNTANT']);
  if (!grants.length) throw forbidden();
  return {status:'HANDED_OFF',warehouse:{branchId:{in:grants.map(grant=>grant.branchId)}}};
}

const optionalId=z.union([uuid,z.literal('')]).optional();
export async function listSettlements(db,actor,query={}) {
  const isAdmin=actor.roleCode==='ADMIN';
  const filter=parse(z.object({branchId:optionalId,driverId:optionalId,accountantId:optionalId,
    status:z.enum(['',...Object.keys(tripStatuses)]).optional(),
    day:text(10,10).or(z.literal('')).optional()}),query);
  const scope=await accountantScope(db,actor);
  const where={...scope,day:filter.day?dateOnly(filter.day):undefined,
    ...(isAdmin?{status:filter.status||undefined,driverId:filter.driverId||undefined,
      warehouse:filter.branchId?{branchId:filter.branchId}:undefined,
      settlement:filter.accountantId?{is:{OR:[{accountantId:filter.accountantId},{resolvedById:filter.accountantId}]}}:undefined}:{})};
  const {page,skip,take}=pagination(query);
  const [trips,total,branches,staff]=await Promise.all([
    db.deliveryTrip.findMany({where,orderBy:[{day:'desc'},{id:'asc'}],skip,take,select:{
      id:true,routeName:true,day:true,shift:true,status:true,driver:{select:{name:true}},
      warehouse:{select:{name:true,branch:{select:{name:true}}}},
      settlement:{select:{status:true,accountant:{select:{name:true}},resolvedBy:{select:{name:true}}}}
    }}),
    db.deliveryTrip.count({where}),
    isAdmin?db.branch.findMany({select:{id:true,name:true},orderBy:{name:'asc'}}):[],
    isAdmin?db.user.findMany({select:{id:true,name:true,active:true},orderBy:[{name:'asc'},{id:'asc'}]}):[]
  ]);
  return {rows:trips.slice(0,pageSize),hasNext:trips.length>pageSize,page,total,filter,branches,staff};
}

async function settlementData(db,actor,id) {
  const scope=await accountantScope(db,actor);
  const trip=await db.deliveryTrip.findFirst({where:{id,...scope},select:{id:true,routeName:true,day:true,status:true,
    driver:{select:{name:true}},warehouse:{select:{name:true,branch:{select:{name:true}}}},
    settlement:{include:{accountant:{select:{name:true}},resolvedBy:{select:{name:true}}}},
    stops:{select:{order:{select:{payment:true}},result:{select:{declaredCod:true,lines:{
      select:{delivered:true,orderLine:{select:{factor:true,unitPrice:true,discountPercent:true}}}}}}}}}});
  if (!trip) throw missing();
  const complete=trip.status==='HANDED_OFF'&&trip.stops.length>0&&trip.stops.every(stop=>stop.result);
  let expected=zero;
  let declared=zero;
  for (const stop of trip.stops) {
    if (!stop.result||stop.order.payment!=='COD') continue;
    declared=declared.plus(stop.result.declaredCod);
    for (const line of stop.result.lines) {
      const {factor,unitPrice,discountPercent}=line.orderLine;
      expected=expected.plus(calculateSalesAmount(line.delivered.div(factor),unitPrice,discountPercent));
    }
  }
  return {trip,complete,expected,declared};
}

export async function getSettlement(db,actor,rawId) {
  return settlementData(db,actor,parse(uuid,rawId));
}

export async function settleTrip(db,actor,rawId,body) {
  const id=parse(uuid,rawId);
  const {received,note}=parse(z.object({received:text(22,1).regex(/^\d{1,22}$/).transform(value=>new Prisma.Decimal(value)),
    note:optionalText(300)}),body);
  const replay=value=>{
    if (!value) return null;
    if (value.accountantId!==actor.id||!value.received.eq(received)||value.note!==note) {
      throw new HttpError(409,'Chuyến đã có số tiền thực nhận. Dùng luồng xử lý chênh lệch nếu cần.');
    }
    return value;
  };
  try {
    return await db.$transaction(async tx=>{
      const {trip,complete,expected,declared}=await settlementData(tx,actor,id);
      if (trip.status!=='HANDED_OFF') throw new HttpError(409,'Chuyến chưa bàn giao. Chưa thể ghi nhận đối soát.');
      const existing=replay(trip.settlement);
      if (existing) return existing;
      if (!complete) throw new HttpError(409,'Chưa có kết quả giao ở tất cả các điểm.');
      const status=expected.eq(received)&&declared.eq(received)?'MATCHED':'DISPUTED';
      if (status==='DISPUTED'&&!note) throw new HttpError(400,'Nhập ghi chú cho chênh lệch tiền.');
      const row=await tx.tripSettlement.create({data:{tripId:id,accountantId:actor.id,expected,declared,received,status,note}});
      await audit(tx,actor,'NPP_TRIP_SETTLE',row.id,{actingRole:'ACCOUNTANT',tripId:id,status,
        expected:expected.toString(),declared:declared.toString(),received:received.toString()});
      return row;
    });
  } catch(error) {
    if (error.code==='P2002'||error.code==='P2034') {
      const {trip}=await settlementData(db,actor,id);
      const existing=replay(trip.settlement);
      if (existing) return existing;
    }
    throw error;
  }
}

export async function resolveSettlement(db,actor,rawId,body) {
  const id=parse(uuid,rawId);
  const resolution=parse(text(300,3),body.resolution);
  return db.$transaction(async tx=>{
    const {trip}=await settlementData(tx,actor,id);
    const row=trip.settlement;
    if (!row) throw missing();
    if (row.status==='RESOLVED'&&row.resolvedById===actor.id&&row.resolution===resolution) return row;
    const changed=await tx.tripSettlement.updateMany({where:{id:row.id,status:'DISPUTED'},data:{status:'RESOLVED',
      resolution,resolvedById:actor.id,resolvedAt:new Date()}});
    if (!changed.count) throw new HttpError(409,'Chuyến không còn chênh lệch đang chờ xử lý.');
    await audit(tx,actor,'NPP_TRIP_RESOLVE',row.id,{actingRole:'ACCOUNTANT',tripId:id,resolution});
    return tx.tripSettlement.findUniqueOrThrow({where:{id:row.id}});
  });
}
