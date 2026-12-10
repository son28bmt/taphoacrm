import { createHash } from 'node:crypto';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { audit } from './audit.service.js';
import { operationsGrants } from './operations.service.js';
import { decreaseAvailableStock,increaseStock } from './stock.service.js';
import { todayInVietnam,dateOnly } from '../utils/dates.js';
import { forbidden,HttpError,missing } from '../utils/http-error.js';
import { orderUnits } from '../utils/order-units.js';
import { pagination,pageSize } from '../utils/pagination.js';
import { discountRate,unitPrice,wholeVnd,calculateSalesAmount } from '../utils/pricing.js';
import { parse,text,uuid } from '../utils/validation.js';
import { skuLookupInput,skuLookupLimit,skuLookupWhere } from '../utils/sku-lookup.js';

const zero=new Prisma.Decimal(0);
const roles=['MANAGER','ACCOUNTANT','FIELD_SALES','PRICE_APPROVER'];
const quantity=z.union([z.number(),z.string().regex(/^\d+$/)]).transform(Number).pipe(z.number().int().min(0).max(1000000));
const rowsInput=z.array(z.object({skuId:uuid,unit:z.enum(Object.keys(orderUnits)),quantity:quantity.refine(n=>n>0),
  unitCharge:unitPrice.refine(n=>n>0),floorPrice:unitPrice})).min(1).max(30);
const skuFields={id:true,code:true,name:true,units:{select:{unit:true,factor:true}}};
const revisionInput=z.coerce.number().int().nonnegative();
const transaction={isolationLevel:'ReadCommitted',timeout:15000};
export const handoverStatuses={PENDING:'Đang giao',ACTIVE:'Đang bán',OVERDUE:'Quá hạn',SETTLED:'Đã đối soát',REJECTED:'Đã từ chối'};
export const fieldSaleStatuses={PENDING_PRICE:'Chờ duyệt giá',APPROVED_PRICE:'Đã duyệt giá · Chờ giao và thu tiền',
  POSTED:'Đã ghi nhận bán',REJECTED:'Đã từ chối'};

function branchIds(grants,role) {
  return [...new Set(grants.filter(grant=>grant.role===role).map(grant=>grant.branchId))];
}

function grantsWhere(actor,grants) {
  if (actor.roleCode==='ADMIN') return {};
  return {OR:[...grants.filter(grant=>grant.role!=='FIELD_SALES').map(grant=>({warehouse:{branchId:grant.branchId},
    ...(grant.teamId?{teamId:grant.teamId}:{})})),{saleId:actor.id,warehouse:{branchId:{in:branchIds(grants,'FIELD_SALES')}}}]};
}

function managerTeams(grants,branchId) {
  return grants.filter(grant=>grant.role==='MANAGER'&&grant.branchId===branchId).map(grant=>grant.teamId);
}

function can(actor,grants,role,branchId) {
  return actor.roleCode==='ADMIN'||grants.some(grant=>grant.role===role&&grant.branchId===branchId);
}

async function access(db,actor) {
  const grants=await operationsGrants(db,actor,roles);
  if (actor.roleCode!=='ADMIN'&&!grants.length) throw forbidden();
  return grants;
}

async function scopedHandover(db,actor,id,grants) {
  const row=await db.saleHandover.findFirst({where:{id,...grantsWhere(actor,grants)},include:{sale:{select:{id:true,name:true}},
    warehouse:{include:{branch:true}},lines:{orderBy:{skuId:'asc'},include:{sku:{select:{code:true,name:true,active:true,standardCost:true}}}}}});
  if (!row) throw missing();
  return row;
}

function permissions(actor,row,grants) {
  const {branchId}=row.warehouse;
  const approve=can(actor,grants,'ACCOUNTANT',branchId)&&(actor.roleCode==='ADMIN'||![row.createdById,row.saleId].includes(actor.id));
  const review=can(actor,grants,'PRICE_APPROVER',branchId)&&(actor.roleCode==='ADMIN'||actor.id!==row.saleId);
  const sell=actor.id===row.saleId&&can(actor,grants,'FIELD_SALES',branchId);
  return {approve,review,sell};
}

function statusFor(row,today) {
  return row.status==='ACTIVE'&&row.endsOn<today?'OVERDUE':row.status;
}

export async function listHandovers(db,actor,query) {
  const grants=await access(db,actor);
  const {status}=parse(z.object({status:z.enum(['',...Object.keys(handoverStatuses)]).default('')}),query);
  const today=dateOnly(todayInVietnam());
  const dateFilter=status==='OVERDUE'?{lt:today}:status==='ACTIVE'?{gte:today}:undefined;
  const scope={...grantsWhere(actor,grants)};
  const {skip,take,page}=pagination(query);
  const [rows,overdue]=await Promise.all([
    db.saleHandover.findMany({where:{...scope,status:status==='OVERDUE'?'ACTIVE':status||undefined,endsOn:dateFilter},
      include:{sale:{select:{name:true}},warehouse:{select:{name:true,branch:{select:{name:true}}}}},
      orderBy:[{createdAt:'desc'},{id:'desc'}],skip,take}),
    db.saleHandover.count({where:{...scope,status:'ACTIVE',endsOn:{lt:today}}})
  ]);
  return {rows:rows.slice(0,pageSize).map(row=>({...row,displayStatus:statusFor(row,today)})),overdue,status,page,
    hasNext:rows.length>pageSize,canCreate:actor.roleCode==='ADMIN'||branchIds(grants,'MANAGER').length>0};
}

export async function handoverChoices(db,actor,rawWarehouse) {
  const grants=await access(db,actor);
  if (actor.roleCode!=='ADMIN'&&!branchIds(grants,'MANAGER').length) throw forbidden();
  const warehouseId=parse(uuid.optional(),rawWarehouse);
  const warehouses=await db.warehouse.findMany({
    where:actor.roleCode==='ADMIN'?{}:{branchId:{in:branchIds(grants,'MANAGER')}},
    include:{branch:{select:{name:true}}},orderBy:{name:'asc'}
  });
  const warehouse=warehouseId?warehouses.find(row=>row.id===warehouseId):warehouses[0];
  if (warehouseId&&!warehouse) throw forbidden();
  if (!warehouse) return {warehouses,warehouse:null,staff:[],categories:[]};
  const teams=managerTeams(grants,warehouse.branchId);
  const [staff,categories]=await Promise.all([
    db.user.findMany({where:{active:true,AND:[
      {operationsAccess:{some:{role:'FIELD_SALES',branchId:warehouse.branchId}}},
      {operationsAccess:{some:{role:'SALES',branchId:warehouse.branchId,
        ...(actor.roleCode==='ADMIN'||teams.includes(null)?{}:{teamId:{in:teams}})}}}
    ]},select:{id:true,name:true},orderBy:{name:'asc'}}),
    db.category.findMany({where:{kind:'PRODUCT'},select:{id:true,name:true},orderBy:{name:'asc'}})
  ]);
  return {warehouses,warehouse,staff,categories};
}

export async function handoverSkuOptions(db,actor,query) {
  const {warehouseId,offset,...filter}=parse(z.object({warehouseId:uuid,...skuLookupInput}),query);
  const grants=await access(db,actor);
  const warehouse=await db.warehouse.findUnique({where:{id:warehouseId},select:{branchId:true}});
  if (!warehouse||!can(actor,grants,'MANAGER',warehouse.branchId)) throw forbidden();
  const items=await db.inventorySku.findMany({where:{active:true,stockBalances:{some:{warehouseId}},...skuLookupWhere(filter)},
    select:{...skuFields,stockBalances:{where:{warehouseId},select:{onHand:true,held:true,quarantined:true}}},
    orderBy:[{code:'asc'},{id:'asc'}],skip:offset,take:skuLookupLimit});
  return items.map(({stockBalances:[balance],...sku})=>({...sku,available:balance.onHand.minus(balance.held).minus(balance.quarantined)}));
}

export async function createHandover(db,actor,body) {
  const {warehouseId,saleId,reference,endsOn,targetRevenue}=parse(z.object({warehouseId:uuid,saleId:uuid,reference:text(120,3),
    endsOn:text(10,10).transform(dateOnly),targetRevenue:wholeVnd}),body);
  if (endsOn<dateOnly(todayInVietnam())) throw new HttpError(400,'Thời hạn bàn giao không thể trước hôm nay.');
  const {staff,warehouse}=await handoverChoices(db,actor,warehouseId);
  if (!staff.some(user=>user.id===saleId)) throw new HttpError(400,'Sale cần quyền bán hàng và đi thị trường tại chi nhánh này.');
  let raw;
  try { raw=JSON.parse(body.lines); } catch { raw=null; }
  const entries=parse(rowsInput,raw);
  if (new Set(entries.map(entry=>entry.skuId)).size!==entries.length) throw new HttpError(400,'Mỗi SKU chỉ xuất hiện một lần.');
  return db.$transaction(async tx=>{
    const teams=managerTeams(await access(tx,actor),warehouse.branchId);
    const saleTeam=await tx.operationsAccess.findFirst({where:{userId:saleId,role:'SALES',branchId:warehouse.branchId,
      ...(actor.roleCode==='ADMIN'||teams.includes(null)?{}:{teamId:{in:teams}})},orderBy:{id:'asc'},select:{teamId:true}});
    if (!saleTeam?.teamId) throw forbidden();
    const skus=await tx.inventorySku.findMany({where:{id:{in:entries.map(row=>row.skuId)},active:true,
      stockBalances:{some:{warehouseId}}},select:skuFields});
    const lines=entries.map(line=>{
      const sku=skus.find(item=>item.id===line.skuId);
      const factor=sku?.units.find(unit=>unit.unit===line.unit)?.factor;
      if (!factor) throw new HttpError(400,'SKU hoặc quy đổi không hợp lệ tại kho đã chọn.');
      if (line.floorPrice<line.unitCharge) throw new HttpError(400,'Giá sàn không thể thấp hơn giá giao của '+sku.code+'.');
      return {...line,factor,available:0};
    });
    const row=await tx.saleHandover.create({data:{warehouseId,saleId,teamId:saleTeam.teamId,reference,endsOn,targetRevenue,createdById:actor.id,
      lines:{create:lines}}});
    await audit(tx,actor,'FIELD_HANDOVER_CREATE',row.id,{warehouseId,saleId});
    return row;
  },transaction);
}

function saleSummary(row,sales) {
  const posted=sales.filter(sale=>sale.status==='POSTED');
  const revenue=posted.reduce((sum,sale)=>sum.plus(sale.total),zero);
  const sold=new Map();
  for (const sale of posted) for (const line of sale.lines) sold.set(line.lotLineId,(sold.get(line.lotLineId)||0)+line.quantity);
  return {revenue,sold,
    inventoryDue:row.lines.reduce((sum,line)=>sum.plus(line.unitCharge.mul(sold.get(line.id)||0)),zero)};
}

const saleRelations={lines:{include:{lotLine:{include:{sku:{select:{code:true,name:true}}}}}}};
export async function handoverDetail(db,actor,rawId) {
  const grants=await access(db,actor);
  const row=await scopedHandover(db,actor,parse(uuid,rawId),grants);
  const sales=await db.fieldSale.findMany({where:{handoverId:row.id},include:saleRelations,orderBy:[{createdAt:'desc'},{id:'desc'}]});
  return {row,sales,summary:saleSummary(row,sales),actions:permissions(actor,row,grants),
    status:statusFor(row,dateOnly(todayInVietnam()))};
}

async function lockHandover(tx,row,revision,data={}) {
  const changed=await tx.saleHandover.updateMany({where:{id:row.id,revision,status:row.status},
    data:{...data,revision:{increment:1}}});
  if (!changed.count) throw new HttpError(409,'Phiếu vừa thay đổi. Tải lại trước khi tiếp tục.');
}

async function warehouseMovement(tx,actor,row,line,amount,type) {
  if (!amount) return;
  const quantity=line.factor.mul(amount);
  if (type==='FIELD_ISSUE') {
    if (!line.sku.active||!await decreaseAvailableStock(tx,row.warehouseId,line.skuId,quantity)) {
      throw new HttpError(409,line.sku.code+' không đủ tồn khả dụng hoặc đã ngừng bán.');
    }
  } else await increaseStock(tx,row.warehouseId,line.skuId,quantity);
  await tx.stockMovement.create({data:{warehouseId:row.warehouseId,skuId:line.skuId,actorId:actor.id,type,quantity,
    reason:'Phiếu giao Sale '+row.id+' · '+row.reference}});
}

export async function decideHandover(db,actor,rawId,action,body) {
  const id=parse(uuid,rawId);
  const revision=parse(revisionInput,body.revision);
  return db.$transaction(async tx=>{
    const grants=await access(tx,actor);
    const row=await scopedHandover(tx,actor,id,grants);
    if (!permissions(actor,row,grants).approve) throw forbidden();
    if (row.status!=='PENDING') throw new HttpError(409,'Phiếu đã được xử lý.');
    if (action==='reject') {
      const reason=parse(text(300,3),body.reason);
      await lockHandover(tx,row,revision,{status:'REJECTED',resolution:reason});
      return audit(tx,actor,'FIELD_HANDOVER_REJECT',row.id,{reason});
    }
    if (row.endsOn<dateOnly(todayInVietnam())) throw new HttpError(409,'Phiếu đã qua hạn bán. Hãy lập phiếu mới.');
    const active=await tx.operationsAccess.findMany({where:{userId:row.saleId,user:{active:true},branchId:row.warehouse.branchId,
      role:{in:['SALES','FIELD_SALES']}},select:{role:true},distinct:['role']});
    if (active.length!==2) throw new HttpError(409,'Sale không còn đủ quyền tại chi nhánh.');
    await lockHandover(tx,row,revision,{status:'ACTIVE',approvedAt:new Date()});
    for (const line of row.lines) {
      await warehouseMovement(tx,actor,row,line,line.quantity,'FIELD_ISSUE');
      await tx.saleHandoverLine.update({where:{id:line.id},data:{available:line.quantity,baseCost:line.sku.standardCost?.baseCost??null}});
    }
    await audit(tx,actor,'FIELD_HANDOVER_APPROVE',row.id,{saleId:row.saleId,warehouseId:row.warehouseId});
  },transaction);
}

export async function recordFieldSale(db,actor,rawId,body) {
  const id=parse(uuid,rawId);
  const {requestKey,revision,customerName,reference}=parse(z.object({requestKey:uuid,revision:revisionInput,
    customerName:text(120,2),reference:text(120).default('')}),body);
  const lines=Object.entries(body).filter(([key,value])=>key.startsWith('qty_')&&value!=='')
    .map(([key,value])=>({lotLineId:parse(uuid,key.slice(4)),quantity:parse(quantity,value)}))
    .filter(line=>line.quantity>0).sort((a,b)=>a.lotLineId.localeCompare(b.lotLineId))
    .map(line=>({...line,unitPrice:new Prisma.Decimal(parse(unitPrice,body['price_'+line.lotLineId])),
      discount:parse(discountRate,body['discount_'+line.lotLineId]||'0')}));
  if (!lines.length||lines.length>30) throw new HttpError(400,'Chọn từ 1 đến 30 dòng hàng để lập đơn.');
  const fingerprint=createHash('sha256').update(JSON.stringify({id,customerName,reference,lines})).digest('hex');
  return db.$transaction(async tx=>{
    const grants=await access(tx,actor);
    const row=await scopedHandover(tx,actor,id,grants);
    if (!permissions(actor,row,grants).sell) throw forbidden();
    const existing=await tx.fieldSale.findUnique({where:{requestKey}});
    if (existing) {
      if (existing.fingerprint!==fingerprint||existing.handoverId!==id) throw new HttpError(409,'Mã giao dịch đã dùng.');
      return existing;
    }
    if (statusFor(row,dateOnly(todayInVietnam()))!=='ACTIVE') throw new HttpError(409,'Phiếu chưa được duyệt hoặc đã hết hạn bán.');
    await lockHandover(tx,row,revision);
    let review=false;
    const threshold=row.warehouse.branch.discountThreshold??zero;
    const byId=new Map(row.lines.map(line=>[line.id,line]));
    const items=[];
    for (const line of lines) {
      const lot=byId.get(line.lotLineId);
      if (!lot||!lot.sku.active||lot.available<line.quantity) throw new HttpError(409,'Số lượng vượt tồn được giao hoặc SKU không còn bán.');
      const amount=calculateSalesAmount(line.quantity,line.unitPrice,line.discount);
      if (amount.lt(lot.floorPrice.mul(line.quantity))||line.discount.gt(threshold)) review=true;
      await tx.saleHandoverLine.update({where:{id:lot.id},data:{available:{decrement:line.quantity}}});
      items.push({...line,amount,baseCost:lot.baseCost??lot.sku.standardCost?.baseCost??null});
    }
    const total=items.reduce((sum,line)=>sum.plus(line.amount),zero);
    if (!total.gt(0)) throw new HttpError(400,'Tổng tiền bán phải lớn hơn 0.');
    if (!review&&reference.length<2) throw new HttpError(400,'Nhập tham chiếu thu tiền để ghi nhận đơn bán.');
    const sale=await tx.fieldSale.create({data:{requestKey,fingerprint,handoverId:id,customerName,reference,total,
      status:review?'PENDING_PRICE':'POSTED',postedAt:review?null:new Date(),
      lines:{create:review?items.map(line=>({...line,baseCost:null})):items}}});
    await audit(tx,actor,'FIELD_SALE_CREATE',sale.id,{handoverId:id,status:sale.status,total:total.toString()});
    return sale;
  },transaction).catch(error=>{
    if (error.code==='P2002'||error.code==='P2034') throw new HttpError(409,'Phiếu vừa thay đổi. Tải lại và kiểm tra đơn đã ghi.');
    throw error;
  });
}

export async function reviewFieldSale(db,actor,rawId,rawSale,action,body) {
  const id=parse(uuid,rawId);
  const saleId=parse(uuid,rawSale);
  const {revision,note}=parse(z.object({revision:revisionInput,note:text(300,3)}),body);
  return db.$transaction(async tx=>{
    const grants=await access(tx,actor);
    const row=await scopedHandover(tx,actor,id,grants);
    if (!permissions(actor,row,grants).review) throw forbidden();
    const sale=await tx.fieldSale.findFirst({where:{id:saleId,handoverId:id,
      status:{in:action==='reject'?['PENDING_PRICE','APPROVED_PRICE']:['PENDING_PRICE']}},include:{lines:true}});
    if (!sale||row.status!=='ACTIVE') throw new HttpError(409,'Đơn không còn chờ duyệt giá.');
    if (action==='approve'&&statusFor(row,dateOnly(todayInVietnam()))!=='ACTIVE') throw new HttpError(409,'Phiếu đã hết hạn bán.');
    await lockHandover(tx,row,revision);
    if (action==='reject') for (const line of sale.lines) {
      await tx.saleHandoverLine.update({where:{id:line.lotLineId},data:{available:{increment:line.quantity}}});
    }
    await tx.fieldSale.update({where:{id:saleId},data:{status:action==='approve'?'APPROVED_PRICE':'REJECTED',note}});
    await audit(tx,actor,'FIELD_SALE_'+action.toUpperCase(),saleId,{handoverId:id,note});
  },transaction);
}

export async function completeFieldSale(db,actor,rawId,rawSale,body) {
  const id=parse(uuid,rawId),saleId=parse(uuid,rawSale);
  const {revision,reference}=parse(z.object({revision:revisionInput,reference:text(120,2)}),body);
  return db.$transaction(async tx=>{
    const grants=await access(tx,actor);
    const row=await scopedHandover(tx,actor,id,grants);
    if (!permissions(actor,row,grants).sell) throw forbidden();
    if (statusFor(row,dateOnly(todayInVietnam()))!=='ACTIVE') throw new HttpError(409,'Phiếu đã hết hạn bán.');
    await lockHandover(tx,row,revision);
    const changed=await tx.fieldSale.updateMany({where:{id:saleId,handoverId:id,status:'APPROVED_PRICE'},
      data:{reference,status:'POSTED',postedAt:new Date()}});
    if (!changed.count) throw new HttpError(409,'Đơn chưa được duyệt giá hoặc đã ghi nhận.');
    const lines=await tx.fieldSaleLine.findMany({where:{saleId},select:{lotLineId:true}});
    const lotLines=new Map(row.lines.map(line=>[line.id,line]));
    for (const {lotLineId} of lines) {
      const lot=lotLines.get(lotLineId);
      const baseCost=lot.baseCost??lot.sku.standardCost?.baseCost??null;
      await tx.fieldSaleLine.updateMany({where:{saleId,lotLineId,baseCost:null},data:{baseCost}});
    }
    await audit(tx,actor,'FIELD_SALE_COMPLETE',saleId,{handoverId:id,reference});
  },transaction);
}

export async function settleHandover(db,actor,rawId,body) {
  const id=parse(uuid,rawId);
  const {revision,received,reference,resolution}=parse(z.object({revision:revisionInput,received:wholeVnd,reference:text(120,2),
    resolution:text(300).optional()}),body);
  return db.$transaction(async tx=>{
    const grants=await access(tx,actor);
    const row=await scopedHandover(tx,actor,id,grants);
    if (!permissions(actor,row,grants).approve) throw forbidden();
    if (row.status!=='ACTIVE') throw new HttpError(409,'Phiếu không còn mở để đối soát.');
    await lockHandover(tx,row,revision);
    if (await tx.fieldSale.count({where:{handoverId:id,status:{in:['PENDING_PRICE','APPROVED_PRICE']}}})) {
      throw new HttpError(409,'Hoàn tất hoặc từ chối các đơn ngoại lệ đang mở trước khi đối soát.');
    }
    const returns=row.lines.map(line=>{
      const returned=parse(quantity,body['return_'+line.id]);
      if (returned>line.available) throw new HttpError(400,'Lượng trả vượt lượng còn lại của '+line.sku.code+'.');
      return {line,returned,missing:line.available-returned,sold:line.quantity-line.available};
    });
    const expected=returns.reduce((sum,entry)=>sum.plus(entry.line.unitCharge.mul(entry.sold+entry.missing)),zero);
    if (received.gt(expected)) throw new HttpError(400,'Tiền nộp vượt số phải nộp theo phiếu.');
    if ((returns.some(entry=>entry.missing)||received.lt(expected))&&(!resolution||resolution.length<3)) {
      throw new HttpError(400,'Nhập lý do chênh lệch hàng hoặc tiền.');
    }
    for (const {line,returned,missing:shortage} of returns) {
      await warehouseMovement(tx,actor,row,line,returned,'FIELD_RETURN');
      await tx.saleHandoverLine.update({where:{id:line.id},data:{available:0,returned,missing:shortage}});
    }
    await tx.saleHandover.update({where:{id},data:{status:'SETTLED',settledAt:new Date(),expected,received,settlementRef:reference,
      resolution:resolution||null}});
    await audit(tx,actor,'FIELD_HANDOVER_SETTLE',id,{expected:expected.toString(),received:received.toString(),
      debt:expected.minus(received).toString(),reference});
  },transaction);
}
