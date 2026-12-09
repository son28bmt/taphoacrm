import { z } from 'zod';
import { operationsGrants } from './operations.service.js';
import { audit } from './audit.service.js';
import { forbidden,HttpError,missing } from '../utils/http-error.js';
import { parse,text,uuid } from '../utils/validation.js';

export const visitOutcomes={VISITED:'Đã ghé',INTERESTED:'Khách quan tâm',ORDERED:'Đã lên đơn',UNAVAILABLE:'Khách vắng'};

const zoneCustomers=zoneId=>({OR:[{zoneId},{deliveryPoints:{some:{zoneId}}}]});
const managerScopes=grants=>grants.filter(grant=>grant.role==='MANAGER').map(grant=>({
  route:{zone:{branchId:grant.branchId}},
  ...(grant.teamId?{sale:{operationsAccess:{some:{role:'SALES',branchId:grant.branchId,teamId:grant.teamId}}}}:{})
}));

function readScope(actor,grants) {
  if (actor.roleCode==='ADMIN') return {};
  const branches=role=>grants.filter(grant=>grant.role===role).map(grant=>grant.branchId);
  return {OR:[...managerScopes(grants),
    {saleId:actor.id,active:true,route:{zone:{branchId:{in:branches('FIELD_SALES')}}}}]};
}

export async function saleCustomerBranches(db,actor,customerId) {
  const grants=await operationsGrants(db,actor,['FIELD_SALES']);
  const assignments=await db.saleRouteAssignment.findMany({where:{saleId:actor.id,active:true,route:{zone:{
    branchId:{in:grants.map(grant=>grant.branchId)},OR:[{customers:{some:{id:customerId}}},
      {points:{some:{customerId}}}]}}},select:{route:{select:{zone:{select:{branchId:true}}}}}});
  return [...new Set(assignments.map(item=>item.route.zone.branchId))];
}

export async function saleRoutes(db,actor) {
  const grants=await operationsGrants(db,actor,['MANAGER','FIELD_SALES']);
  if (actor.roleCode!=='ADMIN'&&!grants.length) throw forbidden();
  const managerBranches=grants.filter(grant=>grant.role==='MANAGER').map(grant=>grant.branchId);
  const scope=actor.roleCode==='ADMIN'?{}:{branchId:{in:managerBranches}};
  const canAssign=actor.roleCode==='ADMIN'||managerBranches.length>0;
  const [rows,routes,staff]=await Promise.all([
    db.saleRouteAssignment.findMany({where:readScope(actor,grants),include:{sale:{select:{name:true}},route:{include:{zone:{include:{branch:true}}}},
      _count:{select:{visits:true}}},orderBy:[{active:'desc'},{createdAt:'desc'}],take:100}),
    canAssign?db.deliveryRoute.findMany({where:{zone:scope},include:{zone:{include:{branch:true}}},orderBy:{name:'asc'}}):[],
    canAssign?db.operationsAccess.findMany({where:{...scope,role:'FIELD_SALES',user:{active:true},
      ...(actor.roleCode==='ADMIN'?{}:{OR:grants.filter(grant=>grant.role==='MANAGER').map(grant=>({branchId:grant.branchId,
        ...(grant.teamId?{user:{operationsAccess:{some:{role:'SALES',branchId:grant.branchId,teamId:grant.teamId}}}}:{})}))})},
      select:{branchId:true,user:{select:{id:true,name:true}}},orderBy:{user:{name:'asc'}}}):[]
  ]);
  return {rows,routes,staff,canAssign};
}

export async function assignSaleRoute(db,actor,body) {
  const {saleId,routeId,enabled}=parse(z.object({saleId:uuid,routeId:uuid,enabled:z.enum(['0','1']).default('1')}),body);
  return db.$transaction(async tx=>{
    const grants=await operationsGrants(tx,actor,['MANAGER']);
    const route=await tx.deliveryRoute.findFirst({where:{id:routeId,...(actor.roleCode==='ADMIN'?{}:
      {zone:{branchId:{in:grants.map(grant=>grant.branchId)}}})},include:{zone:true}});
    if (!route) throw forbidden();
    if (actor.roleCode!=='ADMIN') {
      const allowed=grants.filter(grant=>grant.branchId===route.zone.branchId);
      if (!allowed.some(grant=>grant.teamId===null)&&!await tx.operationsAccess.count({where:{userId:saleId,role:'SALES',
        branchId:route.zone.branchId,teamId:{in:allowed.map(grant=>grant.teamId).filter(Boolean)}}})) throw forbidden();
    }
    if (enabled==='1') {
      const eligible=await tx.operationsAccess.findMany({where:{userId:saleId,user:{active:true},branchId:route.zone.branchId,
        role:{in:['SALES','FIELD_SALES']}},distinct:['role'],select:{role:true}});
      if (eligible.length!==2) throw new HttpError(400,'Sale cần cả quyền bán hàng và đi thị trường tại chi nhánh của tuyến.');
    }
    const row=await tx.saleRouteAssignment.upsert({where:{saleId_routeId:{saleId,routeId}},
      create:{saleId,routeId,active:enabled==='1'},update:{active:enabled==='1'}});
    await audit(tx,actor,'FIELD_ROUTE_ASSIGN',row.id,{saleId,routeId,active:row.active});
    return row;
  });
}

export async function saleRouteDetail(db,actor,rawId,query) {
  const {q}=parse(z.object({q:text(80).default('')}),query);
  const grants=await operationsGrants(db,actor,['MANAGER','FIELD_SALES']);
  const row=await db.saleRouteAssignment.findFirst({where:{id:parse(uuid,rawId),...readScope(actor,grants)},
    include:{sale:{select:{name:true}},route:{include:{zone:{include:{branch:true}}}}}});
  if (!row) throw missing();
  const [customers,visits]=await Promise.all([
    db.customer.findMany({where:{AND:[zoneCustomers(row.route.zoneId),...(q?[{OR:[{name:{contains:q}},{phone:{contains:q}}]}]:[])]},
      select:{id:true,name:true,phone:true,deliveryPoints:{where:{zoneId:row.route.zoneId},select:{name:true,address:true},take:2}},
      orderBy:[{name:'asc'},{id:'asc'}],take:100}),
    db.saleVisit.findMany({where:{assignmentId:row.id},orderBy:{createdAt:'desc'},take:25})
  ]);
  const canVisit=actor.id===row.saleId&&row.active&&grants.some(grant=>grant.role==='FIELD_SALES'&&grant.branchId===row.route.zone.branchId);
  const canAssign=actor.roleCode==='ADMIN'||(grants.some(grant=>grant.role==='MANAGER')&&
    Boolean(await db.saleRouteAssignment.count({where:{id:row.id,OR:managerScopes(grants)}})));
  return {row,customers,visits,canVisit,canAssign,q};
}

export async function recordSaleVisit(db,actor,rawId,body) {
  const id=parse(uuid,rawId);
  const {customerId,outcome,note}=parse(z.object({customerId:uuid,outcome:z.enum(Object.keys(visitOutcomes)),note:text(500).optional()}),body);
  return db.$transaction(async tx=>{
    const grants=await operationsGrants(tx,actor,['FIELD_SALES']);
    const assignment=await tx.saleRouteAssignment.findFirst({where:{id,saleId:actor.id,active:true,
      route:{zone:{branchId:{in:grants.map(grant=>grant.branchId)}}}},include:{route:true}});
    if (!assignment) throw forbidden();
    const customer=await tx.customer.findFirst({where:{id:customerId,...zoneCustomers(assignment.route.zoneId)},select:{name:true}});
    if (!customer) throw missing();
    const visit=await tx.saleVisit.create({data:{assignmentId:id,customerId,customerName:customer.name,outcome,note}});
    await audit(tx,actor,'FIELD_ROUTE_VISIT',visit.id,{assignmentId:id,customerId,outcome});
    return visit;
  });
}
