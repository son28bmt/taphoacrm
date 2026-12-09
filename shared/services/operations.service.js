import { z } from 'zod';
import { audit } from './audit.service.js';
import { forbidden,HttpError,missing } from '../utils/http-error.js';
import { normalizePhone } from '../utils/phone.js';
import { orderUnits } from '../utils/order-units.js';
import { discountRate,wholeVnd } from '../utils/pricing.js';
import { catalogCode as code,conversionFactor as factorSchema } from '../utils/catalog-input.js';
import { optionalText,parse,text,uuid } from '../utils/validation.js';
import { pagination } from '../utils/pagination.js';

export const operationsRoles={SALES:'Sale',MANAGER:'Quản lý',ACCOUNTANT:'Kế toán',WAREHOUSE:'Thủ kho',DISPATCHER:'Điều phối',
  DRIVER:'Tài xế',PRICE_APPROVER:'Duyệt giá ngoại lệ',FIELD_SALES:'Sale đi thị trường'};
const unit=z.enum(Object.keys(orderUnits));
const branchInput=z.object({code:code(30),name:text(120,2)});
const facilityInput=branchInput.extend({branchId:uuid});
const optionalId=z.union([uuid,z.literal(''),z.null()]).optional().transform(value=>value||null);
const accessInput=z.object({userId:uuid,branchId:uuid,role:z.enum(Object.keys(operationsRoles)),
  warehouseId:optionalId,teamId:optionalId});
const pointInput=z.object({customerId:uuid,branchId:uuid,zoneId:optionalId,name:text(120,2),address:text(400,5),
  contactName:text(120,2),phone:text(24).transform(normalizePhone).refine(Boolean),window:optionalText(120)});
const skuInput=z.object({code:code(80),name:text(180,2),baseUnit:unit,contentId:optionalId,
  packUnit:z.union([unit,z.literal('')]).optional(),packFactor:text(12).optional()});

const byName=[{name:'asc'},{id:'asc'}];

export async function grantOperationsAccess(tx,actor,input) {
  if (actor.roleCode!=='ADMIN') throw forbidden();
  const data=parse(accessInput,input);
  if (data.warehouseId && data.teamId) throw new HttpError(400,'Chọn kho hoặc đội, không chọn cả hai.');
  if (['WAREHOUSE','DISPATCHER'].includes(data.role)!==Boolean(data.warehouseId) ||
    (data.role==='SALES'&&!data.teamId) || (data.teamId&&!['SALES','MANAGER'].includes(data.role))) {
    throw new HttpError(400,'Phạm vi không phù hợp với vai trò.');
  }
  const [user,branch,warehouse,team]=await Promise.all([
    tx.user.count({where:{id:data.userId,active:true}}),tx.branch.count({where:{id:data.branchId}}),
    data.warehouseId?tx.warehouse.count({where:{id:data.warehouseId,branchId:data.branchId}}):1,
    data.teamId?tx.salesTeam.count({where:{id:data.teamId,branchId:data.branchId}}):1
  ]);
  if (!user||!branch||!warehouse||!team) throw new HttpError(400,'Tài khoản, kho hoặc đội không thuộc phạm vi đã chọn.');
  const row=await tx.operationsAccess.create({data:{...data,scopeKey:data.warehouseId||data.teamId||data.branchId}});

  await audit(tx,actor,'NPP_ACCESS',row.id,{userId:row.userId,role:row.role,branchId:row.branchId,scopeKey:row.scopeKey});
  return row;
}
export const setupTabs={'chi-nhanh':'Chi nhánh và kho',quyen:'Quyền vận hành',sku:'SKU và quy đổi',
  'giao-hang':'Khu vực và tuyến giao','khach-hang':'Điểm giao và công nợ'};
const setupPageSize=10;

export async function setupProductChoices(db,actor,query) {
  if (actor.roleCode!=='ADMIN') throw forbidden();
  const {q}=parse(z.object({q:text(80,1)}),query);
  return db.content.findMany({where:{kind:'PRODUCT',inventorySku:null,code:{not:null},
    OR:[{code:{contains:q}},{title:{contains:q}}]},select:{id:true,code:true,title:true},orderBy:{code:'asc'},take:15});
}

export async function operationsSetup(db,actor,query) {
  if (actor.roleCode!=='ADMIN') throw forbidden();
  const {customerId,q,tab:requestedTab,focusSku}=parse(z.object({customerId:optionalId,q:text(80).optional(),
    tab:z.enum(Object.keys(setupTabs)).optional(),focusSku:optionalId}),query);
  const tab=requestedTab||(customerId?'khach-hang':q?'sku':'chi-nhanh');
  const {page}=pagination(query);
  const slice={skip:(page-1)*setupPageSize,take:setupPageSize+1};
  const facilities=tab==='chi-nhanh';
  const accessTab=tab==='quyen';
  const showCustomer=tab==='khach-hang'&&Boolean(customerId);
  const [branches,users,access,skus,customer,points,creditAccounts]=await Promise.all([
    tab==='sku'?[]:db.branch.findMany({orderBy:byName,include:{warehouses:facilities||accessTab?{orderBy:byName}:false,
      teams:facilities||accessTab?{orderBy:byName}:false,deliveryVehicles:facilities?{orderBy:byName}:false,
      deliveryZones:tab==='giao-hang'||showCustomer?{orderBy:byName,include:{routes:{orderBy:byName}}}:false}}),
    accessTab?db.user.findMany({where:{active:true},select:{id:true,name:true,email:true},orderBy:byName}):[],
    accessTab?db.operationsAccess.findMany({where:q?{user:{OR:[{name:{contains:q}},{email:{contains:q}}]}}:{},
      orderBy:[{user:{name:'asc'}},{role:'asc'},{id:'asc'}],...slice,include:{user:{select:{name:true,email:true}},branch:true,team:true,warehouse:true}}):[],
    tab==='sku'?db.inventorySku.findMany({where:q?{OR:[{code:{contains:q}},{name:{contains:q}},{barcode:{contains:q}}]}:{},
      include:{units:true},orderBy:{code:'asc'},...slice}):[],
    customerId?db.customer.findUnique({where:{id:customerId},select:{id:true,name:true,phone:true}}):null,
    showCustomer?db.customerDeliveryPoint.findMany({where:{customerId},include:{branch:true,zone:true},orderBy:byName}):[],
    showCustomer?db.creditAccount.findMany({where:{customerId},include:{branch:{select:{name:true}}},orderBy:{branch:{name:'asc'}}}):[]
  ]);
  if (customerId && !customer) throw missing();
  return {tab,branches,users,access:access.slice(0,setupPageSize),skus:skus.slice(0,setupPageSize),customer,points,creditAccounts,
    focusSku,q:q||'',page,hasNext:access.length>setupPageSize||skus.length>setupPageSize};
}

export async function saveOperationsSetup(db,actor,action,body) {
  if (actor.roleCode!=='ADMIN') throw forbidden();
  return db.$transaction(async tx=>{
    let row;
    if (action==='branch') row=await tx.branch.create({data:parse(branchInput,body)});
    else if (['warehouse','team','zone'].includes(action)) {
      const data=parse(facilityInput,body);
      if (!await tx.branch.count({where:{id:data.branchId}})) throw missing();
      const model={warehouse:tx.warehouse,team:tx.salesTeam,zone:tx.deliveryZone}[action];
      row=await model.create({data});
    } else if (action==='route') {
      const data=parse(branchInput.extend({zoneId:uuid}),body);
      if (!await tx.deliveryZone.count({where:{id:data.zoneId}})) throw missing();
      row=await tx.deliveryRoute.create({data});
    } else if (action==='hold-policy') {
      const data=parse(z.object({id:uuid,holdMinutes:z.union([z.literal('').transform(()=>null),
        z.string().regex(/^\d{1,5}$/).transform(Number).pipe(z.number().int().min(1).max(10080))])}),body);
      if (!await tx.warehouse.count({where:{id:data.id}})) throw missing();
      row=await tx.warehouse.update({where:{id:data.id},data:{holdMinutes:data.holdMinutes}});
    } else if (action==='prepaid-policy') {
      const {id,allowPrepaid}=parse(z.object({id:uuid,allowPrepaid:z.enum(['0','1']).transform(value=>value==='1')}),body);
      if (!await tx.branch.count({where:{id}})) throw missing();
      row=await tx.branch.update({where:{id},data:{allowPrepaid}});
    } else if (action==='discount-policy') {
      const {id,threshold}=parse(z.object({id:uuid,threshold:z.union([z.literal('').transform(()=>null),discountRate])}),body);
      if (!await tx.branch.count({where:{id}})) throw missing();
      row=await tx.branch.update({where:{id},data:{discountThreshold:threshold}});
      await audit(tx,actor,'NPP_DISCOUNT_POLICY',id,{threshold:threshold?.toString()??null});
      return row;
    } else if (action==='credit-limit') {
      const {customerId,branchId,limitAmount}=parse(z.object({customerId:uuid,branchId:uuid,limitAmount:wholeVnd}),body);
      const [customer,branch]=await Promise.all([tx.customer.count({where:{id:customerId}}),tx.branch.count({where:{id:branchId}})]);
      if (!customer||!branch) throw missing();
      row=await tx.creditAccount.upsert({where:{customerId_branchId:{customerId,branchId}},
        create:{customerId,branchId,limitAmount},update:{limitAmount}});
      await audit(tx,actor,'NPP_CREDIT_LIMIT',row.id,{customerId,branchId,limitAmount:limitAmount.toString()});
      return row;
    } else if (action==='vehicle') {
      const data=parse(z.object({branchId:uuid,plate:code(20),name:text(120,2)}),body);
      if (!await tx.branch.count({where:{id:data.branchId}})) throw missing();
      row=await tx.deliveryVehicle.create({data});
    } else if (action==='access') {
      return grantOperationsAccess(tx,actor,body);
    } else if (action==='revoke') {
      const id=parse(uuid,body.id);
      row=await tx.operationsAccess.findUnique({where:{id}});
      if (!row) throw missing();
      await tx.operationsAccess.delete({where:{id}});
    } else if (action==='point') {
      const data=parse(pointInput,body);
      const [customer,branch]=await Promise.all([tx.customer.count({where:{id:data.customerId}}),tx.branch.count({where:{id:data.branchId}})]);
      if (!customer||!branch) throw missing();
      if (data.zoneId&&!await tx.deliveryZone.count({where:{id:data.zoneId,branchId:data.branchId}})) {
        throw new HttpError(400,'Khu vực giao phải thuộc chi nhánh của điểm giao.');
      }
      row=await tx.customerDeliveryPoint.create({data});
    } else if (action==='point-zone') {
      const {id,customerId,zoneId}=parse(z.object({id:uuid,customerId:uuid,zoneId:optionalId}),body);
      const point=await tx.customerDeliveryPoint.findFirst({where:{id,customerId}});
      if (!point) throw missing();
      if (zoneId&&!await tx.deliveryZone.count({where:{id:zoneId,branchId:point.branchId}})) {
        throw new HttpError(400,'Khu vực giao phải thuộc chi nhánh của điểm giao.');
      }
      row=await tx.customerDeliveryPoint.update({where:{id},data:{zoneId}});
      await audit(tx,actor,'NPP_POINT_ZONE',id,{from:point.zoneId,to:zoneId});
      return row;
    } else if (action==='sku') {
      const {packUnit,packFactor,...data}=parse(skuInput,body);
      if (Boolean(packUnit)!==Boolean(packFactor) || packUnit===data.baseUnit) throw new HttpError(400,'Quy đổi phải dùng đơn vị khác đơn vị cơ sở và có hệ số.');
      if (data.contentId && !await tx.content.count({where:{id:data.contentId,kind:'PRODUCT',code:data.code}})) {
        throw new HttpError(400,'SKU phải khớp mã sản phẩm đang liên kết.');
      }
      const units=[{unit:data.baseUnit,factor:'1'}];
      if (packUnit) units.push({unit:packUnit,factor:parse(factorSchema,packFactor)});
      row=await tx.inventorySku.create({data:{...data,units:{create:units}}});
    } else if (action==='sku-unit') {
      const data=parse(z.object({id:uuid,unit,factor:factorSchema}),body);
      row=await tx.inventorySku.findUnique({where:{id:data.id}});
      if (!row) throw missing();
      if (data.unit===row.baseUnit) throw new HttpError(400,'Hệ số của đơn vị cơ sở luôn là 1.');
      await tx.inventorySkuUnit.create({data:{skuId:row.id,unit:data.unit,factor:data.factor}});
    } else throw missing();
    await audit(tx,actor,'NPP_'+action.toUpperCase(),row.id,
      action==='revoke'?{userId:row.userId,role:row.role,branchId:row.branchId,scopeKey:row.scopeKey}:
        action==='hold-policy'?{holdMinutes:row.holdMinutes}:action==='prepaid-policy'?{allowPrepaid:row.allowPrepaid}:{});
    return row;
  });
}

export async function operationsGrants(db,actor,roles) {
  if (actor.roleCode==='ADMIN') {
    const needsWarehouses=roles.some(role=>['WAREHOUSE','DISPATCHER'].includes(role));
    const branches=await db.branch.findMany({select:{id:true,
      warehouses:needsWarehouses?{select:{id:true}}:false,
      teams:roles.includes('SALES')?{select:{id:true}}:false}});
    return branches.flatMap(branch=>roles.flatMap(role=>{
      const scope={role,branchId:branch.id,warehouseId:null,teamId:null};
      if (role==='WAREHOUSE'||role==='DISPATCHER') return branch.warehouses.map(({id})=>({...scope,warehouseId:id}));
      if (role==='SALES') return branch.teams.map(({id})=>({...scope,teamId:id}));
      return [scope];
    }));
  }
  return db.operationsAccess.findMany({where:{userId:actor.id,user:{active:true},role:{in:roles}},
    select:{role:true,branchId:true,warehouseId:true,teamId:true}});
}
