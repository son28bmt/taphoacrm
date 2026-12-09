import { z } from 'zod';
import { audit } from './audit.service.js';
import { assignedCustomerScope,requestScope } from '../utils/request-scope.js';
import { requestOrder,requestSelect } from './requests.service.js';
import { optionalEmail,parse,text,uuid } from '../utils/validation.js';
import { HttpError,missing,forbidden } from '../utils/http-error.js';
import { normalizePhone } from '../utils/phone.js';
import { pageSize,pagination } from '../utils/pagination.js';
import { priceGroup } from '../utils/pricing.js';

export async function listCustomers(db,actor,query) {
  const page=pagination(query);
  const {q,zoneId}=parse(z.object({q:text(120).optional(),zoneId:z.union([uuid,z.literal('')]).optional()}),query);
  const scope=requestScope(actor);
  const customerScope=actor.roleCode==='ADMIN'?{}:assignedCustomerScope(actor.id);
  const where={AND:[customerScope],zoneId:zoneId||undefined};
  if (q) {
    const search=[{name:{contains:q}},{phone:{contains:normalizePhone(q)||q}}];
    const identifier=q.replace(/^KH-/i,'');
    if (uuid.safeParse(identifier).success) search.push({id:identifier});
    where.AND.push({OR:search});
  }
  const [rows,zones]=await Promise.all([
    db.customer.findMany({where,orderBy:[{createdAt:'desc'},{id:'desc'}],skip:page.skip,take:page.take,
      include:{owner:{select:{name:true}},zone:{select:{name:true}},_count:{select:{requests:{where:scope}}}}}),
    db.deliveryZone.findMany({where:actor.roleCode==='ADMIN'?{}:{customers:{some:customerScope}},
      include:{branch:{select:{name:true}}},orderBy:{name:'asc'}})
  ]);
  return {items:rows.slice(0,pageSize),page:page.page,hasNext:rows.length>pageSize,q,zoneId:zoneId||'',zones};
}

export async function customerDetail(db,actor,rawId,query={}) {
  const id=parse(uuid,rawId);
  const scope=requestScope(actor);
  const page=pagination(query);
  const where=actor.roleCode==='ADMIN'?{id}:{id,...assignedCustomerScope(actor.id)};
  const row=await db.customer.findFirst({where,include:{owner:{select:{name:true}},zone:{select:{name:true}},requests:{
    where:scope,orderBy:requestOrder,skip:page.skip,take:page.take,
    select:{...requestSelect,careNotes:{select:{body:true,actorName:true,createdAt:true},orderBy:{createdAt:'desc'}}}
  }}});
  if (!row) throw missing();
  const [saleChoices,zoneChoices]=actor.roleCode==='ADMIN'?await Promise.all([
    db.user.findMany({where:{active:true,roleCode:'SALE'},select:{id:true,name:true,email:true},orderBy:{name:'asc'}}),
    db.deliveryZone.findMany({include:{branch:{select:{name:true}}},orderBy:{name:'asc'}})
  ]):[[],[]];
  return {...row,saleChoices,zoneChoices,requests:row.requests.slice(0,pageSize),hasNext:row.requests.length>pageSize,page:page.page};
}

export async function updateCustomer(db,actor,rawId,body) {
  if (actor.roleCode!=='ADMIN') throw forbidden();
  const id=parse(uuid,rawId);
  const assignmentId=z.union([uuid,z.literal('').transform(()=>null),z.null()]).optional();
  const data=parse(z.object({name:text(120,2),email:optionalEmail,priceGroup:priceGroup.optional(),
    ownerId:assignmentId,zoneId:assignmentId,
    reviewId:text(36).optional().transform(value=>value||null).pipe(uuid.nullable())}),body);
  await db.$transaction(async tx => {
    const old=await tx.customer.findUnique({where:{id}});
    if (!old) throw missing();
    const {reviewId,...values}=data;
    const zoneId=values.zoneId===undefined?old.zoneId:values.zoneId;
    const ownerId=values.ownerId===undefined?old.ownerId:values.ownerId;
    if (zoneId!==old.zoneId||ownerId!==old.ownerId) {
      const zone=zoneId?await tx.deliveryZone.findUnique({where:{id:zoneId}}):null;
      if (zoneId&&!zone) throw new HttpError(400,'Khu vực khách hàng không hợp lệ.');
      if (ownerId&&!await tx.user.count({where:{id:ownerId,active:true,roleCode:'SALE',
        ...(zone?{operationsAccess:{some:{role:'SALES',branchId:zone.branchId}}}:{})}})) {
        throw new HttpError(400,'Người phụ trách cần là Sale đang hoạt động và thuộc chi nhánh của khu vực đã chọn.');
      }
    }
    await tx.customer.update({where:{id},data:values});
    if (reviewId) {
      const result=await tx.request.updateMany({where:{id:reviewId,customerId:id,conflict:true},data:{conflict:false}});
      if (!result.count) throw missing();
      await tx.requestHistory.create({data:{requestId:reviewId,actorId:actor.id,actorName:actor.name,
        action:'CONTACT_REVIEW',before:{conflict:true},after:{conflict:false}}});
    }
    await audit(tx,actor,'UPDATE_CUSTOMER',id,{
      before:{name:old.name,email:old.email,priceGroup:old.priceGroup,ownerId:old.ownerId,zoneId:old.zoneId},
      after:{name:values.name,email:values.email,priceGroup:values.priceGroup||old.priceGroup,ownerId,zoneId},reviewedRequest:reviewId
    });
  });
}
