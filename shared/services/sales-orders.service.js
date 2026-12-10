import { z } from 'zod';
import { createHash } from 'node:crypto';
import { Prisma } from '@prisma/client';
import { audit } from './audit.service.js';
import { creditAccount,creditOrderSummary,releaseCredit,reserveCredit } from './credit.service.js';
import { operationsGrants } from './operations.service.js';
import { catalogPrice,priceException } from './price-review.service.js';
import { dateOnly,todayInVietnam } from '../utils/dates.js';
import { forbidden,HttpError,missing } from '../utils/http-error.js';
import { pagination,pageSize } from '../utils/pagination.js';
import { calculateSalesAmount,discountRate,unitPrice,wholeVnd } from '../utils/pricing.js';
import { parse,text,uuid } from '../utils/validation.js';
import { deliveryTotals,stopOrderFulfillment } from './order-fulfillment.service.js';
import { orderUnits } from '../utils/order-units.js';
import { normalizePhone } from '../utils/phone.js';
import { activeStatuses } from '../utils/request-status.js';
import { assignedCustomerScope } from '../utils/request-scope.js';
import { skuLookupInput,skuLookupLimit,skuLookupWhere } from '../utils/sku-lookup.js';
import { saleCustomerBranches } from './sale-routes.service.js';
import { queueOrderNotifications } from './notifications.service.js';

export const orderPayments={COD:'Thu hộ khi giao',PREPAID:'Trả trước',CREDIT:'Công nợ'};
export const orderStatuses={DRAFT:'Nháp',SUBMITTED:'Chờ duyệt',APPROVED:'Đã duyệt',RETURNED:'Trả sửa',
  CANCELLED:'Đã hủy',REFUND_PENDING:'Chờ xác nhận hoàn tiền',CLOSED:'Đã chốt giao hàng',REJECTED:'Đã từ chối'};
const destinationInput=z.object({deliveryPointId:z.union([uuid,z.literal(''),z.literal('manual'),z.null()]).optional(),
  deliveryAddress:text(400).optional(),deliveryContact:text(120).optional(),deliveryPhone:text(24).optional(),
  deliveryWindow:text(120).optional()});
const input=destinationInput.extend({warehouseId:uuid,teamId:uuid,quoteId:uuid,
  deliveryOn:text(10,10).transform(dateOnly),payment:z.enum(Object.keys(orderPayments))});
const revisionInput=z.union([z.number(),z.string().regex(/^\d+$/)]).transform(Number).pipe(z.number().int().nonnegative());
const amendmentInput=z.object({revision:revisionInput,reason:text(500,3),deliveryOn:text(10,10).transform(dateOnly),
  payment:z.enum(Object.keys(orderPayments))});
const quantityInput=z.union([z.number(),z.string().regex(/^\d+$/)]).transform(Number).pipe(z.number().int().positive().max(1000000));
const canAmend=status=>['DRAFT','RETURNED','APPROVED'].includes(status);
const directInput=input.omit({quoteId:true}).extend({creationKey:uuid});
const directLinesInput=z.array(z.object({skuId:uuid,unit:z.enum(Object.keys(orderUnits)),quantity:quantityInput,price:unitPrice,
  discountPercent:discountRate.prefault('0')})).min(1).max(30);
const orderReaderRoles=['SALES','MANAGER','ACCOUNTANT','PRICE_APPROVER'];
const waitingPrice={status:'SUBMITTED',priceReview:{is:{approved:null}}};
const minimumFields={orderUnit:true,minOrderQty:true};
const requiresSeparateStaff=(actor,...userIds)=>actor.roleCode!=='ADMIN'&&userIds.includes(actor.id);
const orderSourceStatuses=[...activeStatuses,'WON'];
const buyerFields={id:true,name:true,phone:true};
const hasDestination=order=>Boolean(order.deliveryPointId||order.destination.address);

function declaredPrepayment(payment,input,fallback=null) {
  if (payment!=='PREPAID') return null;
  if (input===undefined) return fallback;
  const value=typeof input==='string'?input.trim():input;
  if (value===''||value===null) return null;
  const amount=wholeVnd.safeParse(value);
  if (!amount.success) throw new HttpError(400,'Số tiền khách trả trước phải là số nguyên đồng không âm.');
  return amount.data;
}

function checkDeclaredAmount(amount,total) {
  if (amount?.gt(total)) throw new HttpError(400,'Số tiền khách trả trước không thể lớn hơn tổng tiền đơn.');
}

function sameDeclaredAmount(first,second) {
  return first===null?second===null:second!==null&&first.eq(second);
}

function enteredDelivery(data) {
  if (data.deliveryPointId==='manual') {
    if (!data.deliveryAddress||data.deliveryAddress.length<5) throw new HttpError(400,'Nhập địa chỉ giao hàng đầy đủ.');
    const phone=data.deliveryPhone?normalizePhone(data.deliveryPhone):null;
    if (data.deliveryPhone&&!phone) throw new HttpError(400,'Số điện thoại người nhận không hợp lệ.');
    return {deliveryPointId:null,manual:{address:data.deliveryAddress,contactName:data.deliveryContact||null,
      phone,window:data.deliveryWindow||null}};
  }
  return {deliveryPointId:data.deliveryPointId||null,manual:null};
}

async function resolveDelivery(db,branchId,customer,{deliveryPointId,manual}) {
  if (deliveryPointId) {
    const point=await db.customerDeliveryPoint.findFirst({where:{id:deliveryPointId,branchId,customerId:customer.id},
      select:{name:true,address:true,contactName:true,phone:true,window:true}});
    if (!point) throw new HttpError(400,'Điểm giao không thuộc khách hàng hoặc chi nhánh của đơn.');
    return point;
  }
  return manual?{name:'Địa chỉ riêng',...manual,contactName:manual.contactName||customer.name,phone:manual.phone||customer.phone}:{};
}

function verifyMinimum(sku,code,quantity,factor) {
  const content=sku?.content;
  if (!content?.minOrderQty) return;
  const sellingUnit=sku.units.find(entry=>entry.unit===content.orderUnit);
  if (!sellingUnit) throw new HttpError(400,'Cần bổ sung quy đổi đơn vị bán cho '+code+'.');
  if (factor.mul(quantity).lt(sellingUnit.factor.mul(content.minOrderQty))) {
    throw new HttpError(400,code+' yêu cầu tối thiểu '+content.minOrderQty+' '+orderUnits[content.orderUnit]+'.');
  }
}

function visibleOrders(actor,grants) {
  return {OR:grants.map(grant=>({branchId:grant.branchId,teamId:grant.teamId||undefined,
    ...(grant.role==='SALES'&&actor.roleCode!=='ADMIN'?{ownerId:actor.id}:{}),
    ...(grant.role==='PRICE_APPROVER'?{submissions:{some:{priceReview:{isNot:null}}}}:{})}))};
}

async function orderGrants(db,actor,roles) {
  const grants=await operationsGrants(db,actor,roles);
  if (!grants.length&&actor.roleCode!=='ADMIN') throw forbidden();
  return grants;
}

function cancellationRole(actor,order,grants) {
  if (['REFUND_PENDING','CLOSED','REJECTED'].includes(order.status)) return null;
  const relevant=grants.filter(grant=>grant.branchId===order.branchId&&(!grant.teamId||grant.teamId===order.teamId));
  if (order.ownerId===actor.id && order.status!=='APPROVED' && relevant.some(grant=>grant.role==='SALES')) return 'SALES';
  if ((actor.roleCode==='ADMIN'||order.ownerId!==actor.id) && relevant.some(grant=>grant.role==='MANAGER')) return 'MANAGER';
  return null;
}

async function resetCommitments(tx,actor,order,reason,data) {
  if (await tx.salesOrderPrepayment.count({where:{submission:{orderId:order.id},reversedAt:null}})) {
    throw new HttpError(409,'Đơn đã xác nhận tiền trả trước. Cần xử lý khoản tiền trước khi hủy hoặc sửa đơn.');
  }
  if (order.lines.some(line=>line.issuedQuantity.gt(0))) {
    throw new HttpError(409,'Đơn đã xuất hàng. Hãy xử lý chứng từ đã xuất trước khi thay đổi đơn.');
  }
  const trips=await stopOrderFulfillment(tx,actor,order,reason,data);
  if (order.status==='APPROVED'&&order.payment==='CREDIT') await releaseCredit(tx,order);
  return trips;
}

export async function cancelSalesOrder(db,actor,rawId,body) {
  const id=parse(uuid,rawId);
  const {revision,reason}=parse(z.object({revision:revisionInput,reason:text(500,3)}),body);
  try {
    return await db.$transaction(async tx=>{
      const grants=await orderGrants(tx,actor,['SALES','MANAGER']);
      const order=await tx.salesOrder.findFirst({where:{id,...visibleOrders(actor,grants)},include:{lines:true,
        submissions:{orderBy:{version:'desc'},take:1}}});
      if (!order) throw missing();
      const actingRole=cancellationRole(actor,order,grants);
      if (!actingRole) throw forbidden();
      if (order.status==='CANCELLED') {
        if (order.cancelReason===reason) return;
        throw new HttpError(409,'Đơn đã hủy với lý do khác.');
      }
      if (order.revision!==revision) throw new HttpError(409,'Đơn vừa thay đổi. Hãy tải lại trang.');
      const now=new Date();
      const trips=await resetCommitments(tx,actor,order,reason,{status:'CANCELLED',cancelledAt:now,cancelReason:reason});
      const latest=order.submissions[0];
      if (latest?.status==='SUBMITTED') await tx.salesOrderSubmission.update({where:{id:latest.id},
        data:{status:'CANCELLED',decidedById:actor.id,decidedAt:now,reason}});
      await audit(tx,actor,'NPP_ORDER_CANCEL',id,{actingRole,from:order.status,to:'CANCELLED',reason,trips});
    },{isolationLevel:'ReadCommitted'});
  } catch(error) {
    if (error.status===409||error.code==='P2034') {
      const grants=await orderGrants(db,actor,['SALES','MANAGER']);
      const order=await db.salesOrder.findFirst({where:{id,...visibleOrders(actor,grants)}});
      if (order?.status==='CANCELLED'&&order.cancelReason===reason&&cancellationRole(actor,order,grants)) return;
    }
    throw error;
  }
}

function orderSnapshot(order) {
  const {destination,warehouseId,payment,quoteId,prepaidDeclared}=order;
  return {destination,deliveryOn:order.deliveryOn.toISOString().slice(0,10),warehouseId,payment,quoteId,total:order.total.toString(),
    prepaidDeclared:prepaidDeclared?.toString()??null,
    lines:order.lines.map(({skuCode,title,quantity,unit,baseUnit,baseQuantity,factor,unitPrice,discountPercent})=>({
      skuCode,title,quantity,unit,baseUnit,baseQuantity:baseQuantity.toString(),factor:factor.toString(),
      unitPrice:unitPrice.toString(),discountPercent:discountPercent.toString()
    }))};
}

export async function amendSalesOrder(db,actor,rawId,body) {
  const id=parse(uuid,rawId);
  const {revision,reason,deliveryOn,payment}=parse(amendmentInput,body);
  if (deliveryOn<dateOnly(todayInVietnam())) throw new HttpError(400,'Chọn ngày giao từ hôm nay trở đi.');
  return db.$transaction(async tx=>{
    const grants=await orderGrants(tx,actor,['SALES']);
    const order=await tx.salesOrder.findFirst({where:{id,...visibleOrders(actor,grants)},include:{lines:{orderBy:{position:'asc'}}}});
    if (!order) throw missing();
    if (order.revision!==revision) throw new HttpError(409,'Đơn vừa thay đổi. Hãy tải lại trang.');
    if (!canAmend(order.status)) throw new HttpError(409,'Trạng thái đơn không cho phép sửa nội dung.');
    if (order.lines.some(line=>line.issuedQuantity.gt(0))) {
      throw new HttpError(409,'Đơn đã xuất hàng. Hãy xử lý chứng từ đã xuất trước khi sửa.');
    }
    const lines=order.lines.map(line=>{
      const quantity=body['qty_'+line.id]===undefined?line.quantity:parse(quantityInput,body['qty_'+line.id]);
      const price=body['price_'+line.id]===undefined?line.unitPrice:parse(unitPrice,body['price_'+line.id]);
      const discountPercent=body['discount_'+line.id]===undefined?line.discountPercent:parse(discountRate,body['discount_'+line.id]);
      return {...line,quantity,unitPrice:new Prisma.Decimal(price),discountPercent,baseQuantity:line.factor.mul(quantity)};
    });
    const authorizedFields=new Set(lines.flatMap(line=>['qty_'+line.id,'price_'+line.id,'discount_'+line.id]));
    if (Object.keys(body).some(key=>/^(qty|price|discount)_/.test(key)&&!authorizedFields.has(key))) {
      throw new HttpError(400,'Có dòng không thuộc đơn bán.');
    }
    const updated=lines.filter((line,index)=>{
      const previous=order.lines[index];
      return line.quantity!==previous.quantity||!line.unitPrice.eq(previous.unitPrice)||!line.discountPercent.eq(previous.discountPercent);
    });
    const changedQuantities=order.sourceId===null?updated.filter(line=>line.quantity!==order.lines.find(item=>item.id===line.id).quantity):[];
    if (changedQuantities.length) {
      const skus=await tx.inventorySku.findMany({where:{id:{in:changedQuantities.map(line=>line.skuId)}},
        include:{units:true,content:{select:minimumFields}}});
      const byId=new Map(skus.map(sku=>[sku.id,sku]));
      for (const line of changedQuantities) verifyMinimum(byId.get(line.skuId),line.skuCode,line.quantity,line.factor);
    }
    const prepaidDeclared=declaredPrepayment(payment,body.prepaidDeclared,order.prepaidDeclared);
    if (!updated.length&&order.payment===payment&&+order.deliveryOn===+deliveryOn&&sameDeclaredAmount(prepaidDeclared,order.prepaidDeclared)) return;
    const total=lines.reduce((value,line)=>value.plus(calculateSalesAmount(line.quantity,line.unitPrice,line.discountPercent)),new Prisma.Decimal(0));
    checkDeclaredAmount(prepaidDeclared,total);
    const before=orderSnapshot(order);
    const trips=await resetCommitments(tx,actor,order,reason,{status:'DRAFT',payment,deliveryOn,total,prepaidDeclared,
      ...(+order.deliveryOn!==+deliveryOn?{deliveryShift:null,deliveryRescheduleReason:null}:{})});
    for (const {id:lineId,quantity,unitPrice,discountPercent,baseQuantity} of updated) {
      await tx.salesOrderLine.update({where:{id:lineId},data:{quantity,unitPrice,discountPercent,baseQuantity}});
    }
    await audit(tx,actor,'NPP_ORDER_AMEND',id,{actingRole:'SALES',from:order.status,to:'DRAFT',reason,trips,
      before,after:orderSnapshot({...order,lines,payment,deliveryOn,total,prepaidDeclared})});
  },{isolationLevel:'ReadCommitted'});
}

async function sourceRequest(db,actor,id,includeItems=false) {
  const request=await db.request.findFirst({where:{id,ownerId:actor.roleCode==='ADMIN'?undefined:actor.id,
    OR:[{kind:'QUOTE',status:{in:orderSourceStatuses}},{salesOrder:{isNot:null}}]},select:{id:true,customerId:true,revision:true,status:true,lossReason:true,
    contactEmail:true,customer:{select:buyerFields},salesOrder:{select:{id:true}},
    quotes:{select:{id:true,version:true,total:true,createdAt:true,items:includeItems},orderBy:{version:'desc'}}}});
  if (!request) throw missing();
  return request;
}

export async function orderForm(db,actor,rawSource) {
  const id=parse(uuid,rawSource);
  const grants=await orderGrants(db,actor,['SALES']);
  const source=await sourceRequest(db,actor,id,true);
  return {source,...await orderChoices(db,grants,source.customerId)};
}

async function orderChoices(db,grants,customerId) {
  const branches=[...new Set(grants.map(grant=>grant.branchId))];
  const [teams,warehouses,points]=await Promise.all([
    db.salesTeam.findMany({where:{id:{in:grants.map(grant=>grant.teamId).filter(Boolean)}},include:{branch:true},orderBy:{name:'asc'}}),
    db.warehouse.findMany({where:{branchId:{in:branches}},include:{branch:true},orderBy:{name:'asc'}}),
    db.customerDeliveryPoint.findMany({where:{branchId:{in:branches},customerId},include:{branch:true},orderBy:{name:'asc'}})
  ]);
  return {teams,warehouses,points,today:todayInVietnam()};
}

async function buyerForDirectOrder(db,actor,id,branchId) {
  const scope=actor.roleCode==='ADMIN'?{}:assignedCustomerScope(actor.id);
  const fields={...buyerFields,priceGroup:true};
  const customer=await db.customer.findFirst({where:{id,...scope},
    select:fields});
  if (customer) return customer;
  const routeBranches=await saleCustomerBranches(db,actor,id);
  if (!routeBranches.length||(branchId&&!routeBranches.includes(branchId))) throw missing();
  const routeCustomer=await db.customer.findUnique({where:{id},select:fields});
  if (!routeCustomer) throw missing();
  return {...routeCustomer,routeBranches};
}

export async function directOrderForm(db,actor,rawCustomer) {
  const id=parse(uuid,rawCustomer);
  const grants=await orderGrants(db,actor,['SALES']);
  const customer=await buyerForDirectOrder(db,actor,id);
  const scoped=customer.routeBranches?grants.filter(grant=>customer.routeBranches.includes(grant.branchId)):grants;
  const [choices,categories]=await Promise.all([orderChoices(db,scoped,id),db.category.findMany({where:{kind:'PRODUCT'},
    select:{id:true,name:true},orderBy:[{sortOrder:'asc'},{name:'asc'}]})]);
  return {customer,categories,...choices};
}

export async function directSkuOptions(db,actor,rawCustomer,query) {
  const id=parse(uuid,rawCustomer);
  const {offset,warehouseId,...filter}=parse(z.object({...skuLookupInput,warehouseId:uuid.optional()}),query);
  const grants=await orderGrants(db,actor,['SALES']);
  const customer=await buyerForDirectOrder(db,actor,id);
  if (customer.routeBranches&&!warehouseId) throw new HttpError(400,'Chọn kho của tuyến để tìm mặt hàng.');
  if (warehouseId&&!await db.warehouse.count({where:{id:warehouseId,branchId:{in:grants.map(grant=>grant.branchId)}}})) throw forbidden();
  if (warehouseId&&customer.routeBranches&&!await db.warehouse.count({where:{id:warehouseId,branchId:{in:customer.routeBranches}}})) throw forbidden();
  const balanceScope={warehouseId};
  const items=await db.inventorySku.findMany({where:{active:true,...skuLookupWhere(filter),
    ...(warehouseId?{stockBalances:{some:balanceScope}}:{})},
    orderBy:{code:'asc'},skip:offset,take:skuLookupLimit,select:{id:true,code:true,name:true,baseUnit:true,units:{select:{unit:true,factor:true}},
      ...(warehouseId?{stockBalances:{where:balanceScope,select:{onHand:true,held:true,quarantined:true}}}:{}),
      content:{select:{groupPrices:true,...minimumFields}}}});
  return items.map(({content,units,stockBalances,...item})=>{
    const reference=catalogPrice({content,units},customer.priceGroup);
    const prices={};
    const minimumUnit=units.find(entry=>entry.unit===content?.orderUnit);
    const minimum=content?.minOrderQty&&minimumUnit?minimumUnit.factor.mul(content.minOrderQty):null;
    const minimumQuantities=minimum?Object.fromEntries(units.map(({unit,factor})=>[unit,minimum.div(factor).ceil().toNumber()])):{};
    if (reference) {
      for (const {unit,factor} of units) {
        const suggested=reference.amount.mul(factor).div(reference.factor).ceil().toString();
        if (unitPrice.safeParse(suggested).success) prices[unit]=suggested;
      }
    }
    const balance=stockBalances?.[0];
    return {...item,units:units.map(({unit})=>({unit})),prices,minimumQuantities,
      ...(balance?{available:balance.onHand.minus(balance.held).minus(balance.quarantined).toString()}:{}),
      price:content?.groupPrices?.[customer.priceGroup]??content?.groupPrices?.STANDARD??null};
  });
}

export async function createDirectOrder(db,actor,rawCustomer,body) {
  const id=parse(uuid,rawCustomer);
  const parsed=parse(directInput,body);
  const {creationKey,warehouseId,teamId,deliveryOn,payment}=parsed;
  const prepaidDeclared=declaredPrepayment(payment,body.prepaidDeclared);
  const shipping=enteredDelivery(parsed);
  const data={warehouseId,teamId,deliveryPointId:shipping.deliveryPointId,deliveryOn,payment};
  let entries=body.lines;
  if (typeof entries==='string') {
    try { entries=JSON.parse(entries); } catch { throw new HttpError(400,'Danh sách mặt hàng không hợp lệ.'); }
  }
  entries=parse(directLinesInput,entries);
  if (new Set(entries.map(entry=>entry.skuId)).size!==entries.length) throw new HttpError(400,'Mỗi SKU chỉ xuất hiện một lần.');
  const fingerprint=createHash('sha256').update(JSON.stringify({
    customerId:id,...data,entries,...(shipping.manual?{manual:shipping.manual}:{}),...(prepaidDeclared!==null?{prepaidDeclared}:{})
  })).digest('hex');
  const grants=await orderGrants(db,actor,['SALES']);
  const grant=grants.find(entry=>entry.teamId===data.teamId);
  if (!grant) throw forbidden();
  const previous=()=>db.salesOrder.findFirst({where:{creationKey,...visibleOrders(actor,grants)}});
  const replay=order=>{
    if (!order) return null;
    if (order.ownerId!==actor.id||order.creationFingerprint!==fingerprint) throw new HttpError(409,'Mã lập đơn đã dùng cho thông tin khác.');
    return order;
  };
  const existing=replay(await previous());
  if (existing) return existing;
  if (data.deliveryOn<dateOnly(todayInVietnam())) throw new HttpError(400,'Ngày giao không thể trước hôm nay.');
  try {
    return await db.$transaction(async tx=>{
      const [customer,warehouse,skus]=await Promise.all([
        buyerForDirectOrder(tx,actor,id,grant.branchId),tx.warehouse.findFirst({where:{id:data.warehouseId,branchId:grant.branchId}}),
        tx.inventorySku.findMany({where:{id:{in:entries.map(entry=>entry.skuId)},active:true},
          include:{units:true,content:{select:minimumFields},stockBalances:{where:{warehouseId:data.warehouseId},select:{skuId:true}}}})
      ]);
      if (!warehouse) throw new HttpError(400,'Kho xuất không hợp lệ.');
      const destination=await resolveDelivery(tx,grant.branchId,customer,shipping);
      const lines=entries.map(({skuId,unit,quantity,price,discountPercent},position)=>{
        const sku=skus.find(item=>item.id===skuId);
        const conversion=sku?.units.find(item=>item.unit===unit);
        if (!conversion) throw new HttpError(400,'SKU hoặc quy đổi đơn vị không còn khả dụng.');
        if (!sku.stockBalances.length) throw new HttpError(400,sku.code+' chưa có tại kho xuất đã chọn.');
        verifyMinimum(sku,sku.code,quantity,conversion.factor);
        return {skuId,skuCode:sku.code,title:sku.name,quantity,unit,discountPercent,unitPrice:price,baseUnit:sku.baseUnit,
          factor:conversion.factor,baseQuantity:conversion.factor.mul(quantity),position};
      });
      const total=lines.reduce((sum,line)=>sum.plus(calculateSalesAmount(line.quantity,line.unitPrice,line.discountPercent)),new Prisma.Decimal(0));
      checkDeclaredAmount(prepaidDeclared,total);
      const order=await tx.salesOrder.create({data:{...data,customerId:customer.id,creationKey,creationFingerprint:fingerprint,
        branchId:grant.branchId,ownerId:actor.id,destination,total,prepaidDeclared,lines:{create:lines}}});
      await audit(tx,actor,'NPP_ORDER_DIRECT',order.id,{actingRole:'SALES',customerId:id,branchId:grant.branchId});
      return order;
    });
  } catch(error) {
    if (error.code==='P2002'||error.code==='P2034') {
      const row=replay(await previous());
      if (row) return row;
    }
    throw error;
  }
}

function checkReplay(existing,actor,data,manual,prepaidDeclared) {
  if (!existing) return null;
  const matches=existing.ownerId===actor.id && ['warehouseId','teamId','deliveryPointId','quoteId','payment']
    .every(field=>data[field]===existing[field]) && +existing.deliveryOn===+data.deliveryOn &&
    sameDeclaredAmount(prepaidDeclared,existing.prepaidDeclared) &&
    (existing.deliveryPointId||(!manual?!existing.destination.address:
      existing.destination.address===manual.address&&existing.destination.window===manual.window&&
      (!manual.contactName||existing.destination.contactName===manual.contactName)&&(!manual.phone||existing.destination.phone===manual.phone)));
  if (!matches) throw new HttpError(409,'Yêu cầu này đã được dùng để lập một đơn với thông tin khác.');
  return existing;
}

export async function createOrderFromQuote(db,actor,rawSource,body) {
  const sourceId=parse(uuid,rawSource);
  const parsed=parse(input,body);
  const {warehouseId,teamId,quoteId,deliveryOn,payment}=parsed;
  const prepaidDeclared=declaredPrepayment(payment,body.prepaidDeclared);
  const shipping=enteredDelivery(parsed);
  const data={warehouseId,teamId,deliveryPointId:shipping.deliveryPointId,quoteId,deliveryOn,payment};
  const grants=await orderGrants(db,actor,['SALES']);
  const grant=grants.find(entry=>entry.teamId===data.teamId);
  if (!grant) throw forbidden();
  const previous=()=>db.salesOrder.findFirst({where:{sourceId,...visibleOrders(actor,grants)}});
  const existing=checkReplay(await previous(),actor,data,shipping.manual,prepaidDeclared);
  if (existing) return existing;
  if (data.deliveryOn<dateOnly(todayInVietnam())) throw new HttpError(400,'Ngày giao không thể trước hôm nay.');
  try {
    return await db.$transaction(async tx=>{
      const source=await sourceRequest(tx,actor,sourceId);
      if (!orderSourceStatuses.includes(source.status)) throw new HttpError(409,'Yêu cầu không còn mở để lập đơn.');
      const [warehouse,destination,quote]=await Promise.all([
        tx.warehouse.findFirst({where:{id:data.warehouseId,branchId:grant.branchId}}),
        resolveDelivery(tx,grant.branchId,source.customer,shipping),
        tx.quoteVersion.findFirst({where:{id:data.quoteId,requestId:sourceId},select:{items:true,total:true}})
      ]);
      if (!warehouse||!quote) throw new HttpError(400,'Kho hoặc phiên bản báo giá không hợp lệ.');
      checkDeclaredAmount(prepaidDeclared,quote.total);
      const skus=await tx.inventorySku.findMany({where:{active:true,code:{in:quote.items.map(item=>item.sku)}},include:{units:true}});
      const skuByCode=new Map(skus.map(sku=>[sku.code.toUpperCase(),sku]));
      const lines=quote.items.map((item,position)=>{
        const sku=skuByCode.get(item.sku.toUpperCase());
        const conversion=sku?.units.find(entry=>entry.unit===item.unit);
        if (!conversion) throw new HttpError(400,'Chưa có SKU vận hành hoặc quy đổi cho '+item.sku+'.');
        return {skuId:sku.id,skuCode:sku.code,title:item.title,quantity:item.quantity,unit:item.unit,
          baseUnit:sku.baseUnit,factor:conversion.factor,baseQuantity:conversion.factor.mul(item.quantity),unitPrice:item.unitPrice,position};
      });
      if (!lines.length) throw new HttpError(400,'Phiên bản báo giá chưa có mặt hàng.');
      const locked=await tx.request.updateMany({where:{id:sourceId,revision:source.revision,status:source.status,
        ownerId:actor.roleCode==='ADMIN'?undefined:actor.id},
        data:{revision:{increment:1},status:'WON',lossReason:null,followUpOn:null}});
      if (!locked.count) throw new HttpError(409,'Yêu cầu vừa thay đổi. Hãy tải lại trang.');
      const order=await tx.salesOrder.create({data:{...data,sourceId,customerId:source.customerId,branchId:grant.branchId,ownerId:actor.id,
        destination,total:quote.total,prepaidDeclared,lines:{create:lines}}});
      if (source.contactEmail) await tx.notificationLog.create({data:{
        requestId:sourceId,orderId:order.id,kind:'QUOTE_FINALIZED',recipient:source.contactEmail
      }});
      if (source.status!=='WON') await tx.requestHistory.create({data:{requestId:sourceId,actorId:actor.id,actorName:actor.name,
        action:'STATUS',before:{status:source.status,lossReason:source.lossReason},after:{status:'WON',lossReason:null}}});
      await audit(tx,actor,'NPP_ORDER_DRAFT',order.id,{actingRole:'SALES',sourceId,quoteId:data.quoteId,branchId:grant.branchId});
      return order;
    });
  } catch(error) {
    if (error.code==='P2002'||error.code==='P2034'||error.status===409) {
      const order=checkReplay(await previous(),actor,data,shipping.manual,prepaidDeclared);
      if (order) return order;
    }
    throw error;
  }
}

export async function listSalesOrders(db,actor,query) {
  const grants=await orderGrants(db,actor,orderReaderRoles);
  const admin=actor.roleCode==='ADMIN';
  const optionalId=z.union([uuid,z.literal('')]).optional();
  const {status,priceReview,ownerId,branchId}=parse(z.object({status:z.enum(['',...Object.keys(orderStatuses)]).optional(),
    priceReview:z.enum(['','waiting']).optional(),ownerId:optionalId,branchId:optionalId}),query);
  const page=pagination(query);
  const priceQueue=priceReview==='waiting';
  const rows=await db.salesOrder.findMany({where:{...visibleOrders(actor,grants),status:priceQueue?'SUBMITTED':status||undefined,
    ...(admin?{ownerId:ownerId||undefined,branchId:branchId||undefined}:{}),
    ...(priceQueue?{submissions:{some:waitingPrice}}:{})},orderBy:[{createdAt:'desc'},{id:'desc'}],
    skip:page.skip,take:page.take,include:{branch:true,warehouse:true,owner:{select:{name:true}},submissions:{where:waitingPrice,take:1,select:{id:true}}}});
  return {rows:rows.slice(0,pageSize),page:page.page,hasNext:rows.length>pageSize,status:priceQueue?'SUBMITTED':status||'',priceQueue};
}

export async function updateOrderDestination(db,actor,rawId,body) {
  const id=parse(uuid,rawId);
  const {revision}=parse(z.object({revision:revisionInput}),body);
  const shipping=enteredDelivery(parse(destinationInput,body));
  return db.$transaction(async tx=>{
    const grants=await orderGrants(tx,actor,['SALES']);
    const visible=visibleOrders(actor,grants);
    const order=await tx.salesOrder.findFirst({where:{id,...visible},include:{customer:{select:buyerFields}}});
    if (!order) throw missing();
    if (order.revision!==revision||!['DRAFT','RETURNED'].includes(order.status)) {
      throw new HttpError(409,'Chỉ sửa điểm giao trên đơn nháp hoặc đơn trả sửa. Hãy tải lại trang.');
    }
    const destination=await resolveDelivery(tx,order.branchId,order.customer,shipping);
    const saved=await tx.salesOrder.updateMany({where:{id,revision,status:order.status,...visible},
      data:{deliveryPointId:shipping.deliveryPointId,destination,revision:{increment:1}}});
    if (!saved.count) throw new HttpError(409,'Đơn vừa thay đổi. Hãy tải lại trang.');
    await audit(tx,actor,'NPP_ORDER_DESTINATION',id,{actingRole:'SALES',before:order.destination,after:destination});
  },{isolationLevel:'ReadCommitted'});
}

export async function getSalesOrder(db,actor,rawId) {
  const id=parse(uuid,rawId);
  const grants=await orderGrants(db,actor,orderReaderRoles);
  const row=await db.salesOrder.findFirst({where:{id,...visibleOrders(actor,grants)},include:{branch:true,
    warehouse:true,team:true,quote:{select:{version:true}},customer:{select:{name:true,phone:true}},lines:{orderBy:{position:'asc'}},
    notifications:{where:{kind:'QUOTE_FINALIZED'},select:{recipient:true,status:true,error:true}},
    submissions:{orderBy:{version:'desc'},select:{id:true,version:true,status:true,submittedAt:true,decidedAt:true,reason:true,
      submittedById:true,submittedBy:{select:{name:true}},decidedBy:{select:{name:true}},
      priceReview:{include:{decidedBy:{select:{name:true}}}},
      prepayment:{select:{accountantId:true,accountant:{select:{name:true}},amount:true,reference:true,
        confirmedAt:true,reversedAt:true,reversedBy:{select:{name:true}},reversalNote:true,refundRequestedAt:true,refundRequestedById:true,
        refundRequestedBy:{select:{name:true}},refundReason:true,refundReference:true,refundAmount:true}}}}}});
  if (!row) throw missing();
  const applicable=grants.filter(grant=>grant.branchId===row.branchId&&(!grant.teamId||grant.teamId===row.teamId));
  const ownSubmission=row.ownerId===actor.id||row.submissions[0]?.submittedById===actor.id;
  const canProcessSubmission=!requiresSeparateStaff(actor,row.ownerId,row.submissions[0]?.submittedById);
  const canEdit=actor.roleCode==='ADMIN'||row.ownerId===actor.id;
  const mutable=canEdit&&applicable.some(grant=>grant.role==='SALES')&&['DRAFT','RETURNED'].includes(row.status);
  const deliveryPoints=mutable?await db.customerDeliveryPoint.findMany({where:{customerId:row.customerId,branchId:row.branchId},
    select:{id:true,name:true,address:true,branchId:true},orderBy:{name:'asc'}}):[];
  const review=canProcessSubmission&&applicable.some(grant=>grant.role==='MANAGER')&&row.status==='SUBMITTED';
  const pricing=row.submissions[0]?.priceReview;
  const needsPrice=Boolean(pricing&&pricing.approved!==true);
  const payment=row.submissions[0]?.prepayment;
  const paid=Boolean(payment&&!payment.reversedAt);
  const prepaid=row.payment==='PREPAID';
  const credit=row.payment==='CREDIT'?await creditOrderSummary(db,row,row.submissions[0]?.id):null;
  const accounting=prepaid&&row.status==='SUBMITTED'&&canProcessSubmission&&applicable.some(grant=>grant.role==='ACCOUNTANT');
  const locked=paid||row.lines.some(line=>line.issuedQuantity.gt(0));
  const amend=!locked&&canEdit&&applicable.some(grant=>grant.role==='SALES')&&canAmend(row.status);
  const cancel=!locked&&row.status!=='CANCELLED'&&Boolean(cancellationRole(actor,row,grants));
  const creditAccounting=Boolean(credit?.commitment&&!credit.commitment.releasedAt&&['APPROVED','CLOSED'].includes(row.status)&&
    !ownSubmission&&applicable.some(grant=>grant.role==='ACCOUNTANT'));
  const managing=!ownSubmission&&applicable.some(grant=>grant.role==='MANAGER');
  const refundEligible=paid&&prepaid&&managing&&row.status==='APPROVED';
  const hasIssued=row.lines.some(line=>line.issuedQuantity.gt(0));
  const refundDelivery=refundEligible&&hasIssued?await deliveryTotals(db,row):null;
  const refundPending=paid&&row.status==='REFUND_PENDING';
  const refundAccountant=refundPending&&payment.refundRequestedById!==actor.id&&!ownSubmission&&
    applicable.some(grant=>grant.role==='ACCOUNTANT');
  return {...row,notifications:canEdit?row.notifications:undefined,credit,refundDelivery,deliveryPoints,actions:{edit:mutable,submit:mutable&&hasDestination(row)&&(row.payment==='COD'||
    (row.total.gt(0)&&((prepaid&&row.branch.allowPrepaid)||credit?.limit.gt(0)))),
    review:review&&!needsPrice&&!requiresSeparateStaff(actor,pricing?.decidedById)&&
      (!prepaid||(paid&&!requiresSeparateStaff(actor,payment.accountantId))),returnOrder:review&&!paid,
    reviewPrice:row.status==='SUBMITTED'&&needsPrice&&!paid&&canProcessSubmission&&applicable.some(grant=>grant.role==='PRICE_APPROVER'),
    confirmPrepaid:accounting&&!payment&&!needsPrice,reversePrepaid:accounting&&paid,
    requestRefund:refundEligible&&(!hasIssued||(refundDelivery.ready&&payment.amount.gt(refundDelivery.delivered))),
    withdrawRefund:refundAccountant,confirmRefund:refundAccountant,
    closeCredit:managing&&row.status==='APPROVED'&&Boolean(credit?.canClose),
    receiveCredit:creditAccounting&&credit.receivable.gt(0),reconcileCredit:creditAccounting&&credit.canReconcile,cancel,amend}};
}

export async function changeOrder(db,actor,rawId,action,body) {
  const id=parse(uuid,rawId);
  const {revision,reason,deliveryOn}=parse(z.object({revision:revisionInput,reason:text(500).optional(),
    deliveryOn:text(10,10).transform(dateOnly).optional()}),body);
  const priceReviewing=action==='approvePrice'||action==='returnPrice';
  const returning=action==='return'||action==='returnPrice';
  const rejecting=action==='reject';
  const reviewing=priceReviewing||action==='approve'||returning||rejecting;
  const actingRole=priceReviewing?'PRICE_APPROVER':reviewing?'MANAGER':'SALES';
  return db.$transaction(async tx=>{
    const grants=await orderGrants(tx,actor,[actingRole]);
    const visible=visibleOrders(actor,grants);
    const order=await tx.salesOrder.findFirst({where:{id,...visible},include:{lines:{orderBy:{position:'asc'}},
      customer:{select:{priceGroup:true}},branch:{select:{allowPrepaid:true,discountThreshold:true}},
      submissions:{orderBy:{version:'desc'},take:1,include:{prepayment:true,priceReview:true}}}});
    if (!order) throw missing();
    if (reviewing&&requiresSeparateStaff(actor,order.ownerId,order.submissions[0]?.submittedById)) throw forbidden();
    if (order.revision!==revision) throw new HttpError(409,'Đơn vừa thay đổi. Hãy tải lại trang.');
    const allowed=reviewing?order.status==='SUBMITTED':['DRAFT','RETURNED'].includes(order.status);
    if (!allowed) throw new HttpError(409,'Trạng thái đơn không cho phép thao tác này.');
    if (['submit','approve'].includes(action)&&!hasDestination(order)) {
      throw new HttpError(400,'Bổ sung địa chỉ giao hàng trước khi gửi duyệt.');
    }
    if ((returning&&!reason)||(priceReviewing&&(!reason||reason.length<3))) throw new HttpError(400,'Nhập lý do quyết định.');
    if (rejecting&&(!reason||reason.length<3)) throw new HttpError(400,'Nhập lý do từ chối đơn.');
    const latest=order.submissions[0];
    const payment=latest?.prepayment;
    const paid=payment&&!payment.reversedAt;
    const pricing=latest?.priceReview;
    if (priceReviewing&&(!pricing||pricing.approved!==null)) throw new HttpError(409,'Phiên bản này không còn chờ duyệt giá.');
    if (action==='approve'&&pricing) {
      if (pricing.approved!==true) throw new HttpError(409,'Cần duyệt giá ngoại lệ trước khi duyệt đơn.');
      if (requiresSeparateStaff(actor,pricing.decidedById)) throw forbidden();
    }
    if (action==='submit'&&order.payment==='CREDIT') {
      const account=await creditAccount(tx,order);
      if (!account?.limitAmount.gt(0)||!order.total.gt(0)) throw new HttpError(400,'Khách chưa có hạn mức công nợ tại chi nhánh hoặc tổng tiền không hợp lệ.');
    }
    if (action==='submit'&&order.payment==='PREPAID'&&(!order.branch.allowPrepaid||!order.total.gt(0))) {
      throw new HttpError(400,'Đơn trả trước cần được bật tại chi nhánh và có tổng tiền lớn hơn 0.');
    }
    if (action==='approve'&&order.payment==='PREPAID') {
      if (!paid||!payment.amount.eq(order.total)) throw new HttpError(409,'Kế toán cần xác nhận đủ tiền cho phiên bản này.');
      if (requiresSeparateStaff(actor,payment.accountantId)) throw forbidden();
    }
    if ((returning||rejecting)&&paid) {
      throw new HttpError(409,'Kế toán cần ghi nhận xử lý khoản tiền trước khi trả sửa hoặc từ chối.');
    }
    const today=dateOnly(todayInVietnam());
    if ((action==='edit'&&(!deliveryOn||deliveryOn<today)) ||
        (['submit','approve'].includes(action)&&order.deliveryOn<today)) throw new HttpError(400,'Chọn ngày giao từ hôm nay trở đi.');
    const status=({submit:'SUBMITTED',approve:'APPROVED',return:'RETURNED',edit:order.status,
      approvePrice:'SUBMITTED',returnPrice:'RETURNED',reject:'REJECTED'})[action];
    if (!status) throw missing();
    const result=await tx.salesOrder.updateMany({where:{id,revision,...visible},data:{status,revision:{increment:1},
      ...(action==='edit'?{deliveryOn,deliveryShift:null,deliveryRescheduleReason:null}:{})}});
    if (!result.count) throw new HttpError(409,'Đơn vừa thay đổi. Hãy tải lại trang.');
    if (action==='submit') {
      const snapshot=orderSnapshot(order);
      const exception=await priceException(tx,order);
      await tx.salesOrderSubmission.create({data:{orderId:id,version:(latest?.version||0)+1,snapshot,submittedById:actor.id,
        ...(exception?{priceReview:{create:exception}}:{})}});
    } else if (reviewing) {
      if (latest?.status!=='SUBMITTED') throw new HttpError(409,'Không có phiên bản đang chờ duyệt.');
      if (action==='approve'&&order.payment==='CREDIT') await reserveCredit(tx,order,latest.id);
      if (priceReviewing) await tx.salesOrderPriceReview.update({where:{submissionId:latest.id},
        data:{approved:action==='approvePrice',decidedAt:new Date(),decidedById:actor.id,reason}});
      if (action!=='approvePrice') await tx.salesOrderSubmission.update({where:{id:latest.id},
        data:{status,decidedById:actor.id,decidedAt:new Date(),reason:reason||null}});
      if (action==='approve') await queueOrderNotifications(tx,[id],'ORDER_APPROVED');
    }
    const event=priceReviewing?(action==='approvePrice'?'NPP_PRICE_APPROVE':'NPP_PRICE_RETURN'):'NPP_ORDER_'+action.toUpperCase();
    await audit(tx,actor,event,id,{actingRole,from:order.status,to:status,...(priceReviewing?{version:latest.version}:{}),
      ...(action==='edit'?{deliveryOn:deliveryOn.toISOString().slice(0,10)}:{}),...(reason?{reason}:{})});
  },{isolationLevel:'ReadCommitted'});
}

export async function changePrepayment(db,actor,rawId,action,body) {
  const id=parse(uuid,rawId);
  const reversing=action==='reverse';
  const {revision,amount,reference,reason}=parse(reversing
    ?z.object({revision:revisionInput,reason:text(500,3)})
    :z.object({revision:revisionInput,amount:wholeVnd.refine(value=>value.gt(0)),reference:text(120,1)}),body);
  try {
    return await db.$transaction(async tx=>{
      const grants=await orderGrants(tx,actor,['ACCOUNTANT']);
      const visible=visibleOrders(actor,grants);
      const order=await tx.salesOrder.findFirst({where:{id,...visible},
        include:{submissions:{orderBy:{version:'desc'},take:1,include:{prepayment:true,priceReview:true}}}});
      if (!order) throw missing();
      if (requiresSeparateStaff(actor,order.ownerId,order.submissions[0]?.submittedById)) throw forbidden();
      const latest=order.submissions[0];
      if (order.payment!=='PREPAID'||order.status!=='SUBMITTED'||latest?.status!=='SUBMITTED') {
        throw new HttpError(409,'Chỉ ghi nhận tiền cho đơn trả trước đang chờ duyệt.');
      }
      if (!reversing&&latest.priceReview&&latest.priceReview.approved!==true) {
        throw new HttpError(409,'Cần duyệt giá ngoại lệ trước khi xác nhận tiền.');
      }
      const payment=latest.prepayment;
      if (reversing&&payment?.reversedById===actor.id&&payment.reversalNote===reason) return;
      if (!reversing&&payment?.accountantId===actor.id&&!payment.reversedAt&&payment.reference===reference&&payment.amount.eq(amount)) return;
      if (reversing?(!payment||payment.reversedAt):payment) {
        throw new HttpError(409,'Phiên bản này không cho phép thay đổi xác nhận tiền.');
      }
      if (!reversing&&!order.total.eq(amount)) throw new HttpError(400,'Số tiền nhận phải bằng tổng tiền đơn.');
      const changed=await tx.salesOrder.updateMany({where:{id,...visible,revision,status:'SUBMITTED'},data:{revision:{increment:1}}});
      if (!changed.count) throw new HttpError(409,'Đơn vừa thay đổi. Hãy tải lại trang.');
      if (reversing) {
        await tx.salesOrderPrepayment.update({where:{id:payment.id},data:{reversedAt:new Date(),reversedById:actor.id,reversalNote:reason}});
      } else {
        await tx.salesOrderPrepayment.create({data:{submissionId:latest.id,branchId:order.branchId,accountantId:actor.id,amount,reference}});
      }
      await audit(tx,actor,reversing?'NPP_PREPAYMENT_REVERSE':'NPP_PREPAYMENT_CONFIRM',id,{version:latest.version,
        ...(reversing?{reason}:{amount:amount.toString(),reference})});
    },{isolationLevel:'ReadCommitted'});
  } catch (error) {
    if (error.code==='P2002') throw new HttpError(409,'Mã chứng từ đã được sử dụng trong chi nhánh.');
    throw error;
  }
}

export async function changePrepaidRefund(db,actor,rawId,action,body) {
  const id=parse(uuid,rawId);
  const confirming=action==='confirm';
  const requesting=action==='request';
  const {revision,reason,amount,reference}=parse(confirming
    ?z.object({revision:revisionInput,amount:wholeVnd.refine(value=>value.gt(0)),reference:text(120,1)})
    :z.object({revision:revisionInput,reason:text(500,3)}),body);
  try {
    return await db.$transaction(async tx=>{
      const role=requesting?'MANAGER':'ACCOUNTANT';
      const grants=await orderGrants(tx,actor,[role]);
      const visible=visibleOrders(actor,grants);
      const order=await tx.salesOrder.findFirst({where:{id,...visible},include:{lines:true,
        submissions:{orderBy:{version:'desc'},take:1,include:{prepayment:true}}}});
      if (!order) throw missing();
      if (order.ownerId===actor.id||order.submissions[0]?.submittedById===actor.id) throw forbidden();
      const submission=order.submissions[0];
      const payment=submission?.prepayment;
      if (order.payment!=='PREPAID'||submission?.status!=='APPROVED'||!payment) {
        throw new HttpError(409,'Đơn chưa có khoản trả trước đã duyệt.');
      }
      if (!requesting&&payment.refundRequestedById===actor.id) throw forbidden();
      const expected=payment.refundAmount??payment.amount;
      if (confirming&&['CANCELLED','CLOSED'].includes(order.status)&&payment.reversedById===actor.id&&
          payment.refundReference===reference&&expected.eq(amount)) return;
      if (requesting&&order.status==='REFUND_PENDING'&&payment.refundRequestedById===actor.id&&payment.refundReason===reason) return;
      if (order.revision!==revision) throw new HttpError(409,'Đơn vừa thay đổi. Hãy tải lại trang.');
      if (payment.reversedAt||order.status!==(requesting?'APPROVED':'REFUND_PENDING')||(!requesting&&!payment.refundRequestedAt)) {
        throw new HttpError(409,'Trạng thái đơn không cho phép xử lý hoàn tiền.');
      }
      const now=new Date();
      const hasIssued=order.lines.some(line=>line.issuedQuantity.gt(0));
      if (requesting) {
        const delivery=hasIssued?await deliveryTotals(tx,order):null;
        if (delivery&&!delivery.ready) throw new HttpError(409,'Cần xác nhận hết số hàng đã xuất và nhận hết hàng hoàn trước khi yêu cầu hoàn tiền.');
        const refundAmount=payment.amount.minus(delivery?.delivered??0);
        if (!refundAmount.gt(0)) throw new HttpError(409,'Đơn không còn khoản trả trước cần hoàn.');
        const trips=await stopOrderFulfillment(tx,actor,order,reason,{status:'REFUND_PENDING'},{keepIssued:hasIssued});
        await tx.salesOrderPrepayment.update({where:{id:payment.id},data:{
          refundRequestedAt:now,refundRequestedById:actor.id,refundReason:reason,refundAmount}});
        await audit(tx,actor,'NPP_PREPAYMENT_REFUND_REQUEST',id,{version:submission.version,reason,trips,amount:refundAmount.toString()});
        return;
      }
      if (confirming&&!amount.eq(expected)) throw new HttpError(400,'Số tiền hoàn phải khớp khoản đã xác định trên đơn.');
      const status=confirming
        ?hasIssued?{status:'CLOSED',fulfillmentClosedAt:now,fulfillmentCloseReason:payment.refundReason}
          :{status:'CANCELLED',cancelledAt:now,cancelReason:payment.refundReason}
        :{status:'APPROVED'};
      const changed=await tx.salesOrder.updateMany({where:{id,revision,status:'REFUND_PENDING'},data:{
        revision:{increment:1},...status}});
      if (!changed.count) throw new HttpError(409,'Đơn vừa thay đổi. Hãy tải lại trang.');
      await tx.salesOrderPrepayment.update({where:{id:payment.id},data:confirming
        ?{refundReference:reference,reversedAt:now,reversedById:actor.id}
        :{refundRequestedAt:null,refundRequestedById:null,refundReason:null,refundAmount:null}});
      await audit(tx,actor,confirming?'NPP_PREPAYMENT_REFUND_CONFIRM':'NPP_PREPAYMENT_REFUND_WITHDRAW',id,
        {version:submission.version,...(confirming?{reference,amount:amount.toString()}:{reason})});
    },{isolationLevel:'ReadCommitted'});
  } catch(error) {
    if (error.code==='P2002') throw new HttpError(409,'Mã chứng từ hoàn tiền đã được sử dụng trong chi nhánh.');
    if (error.code==='P2034') throw new HttpError(409,'Đơn vừa thay đổi. Hãy tải lại trang.');
    throw error;
  }
}
