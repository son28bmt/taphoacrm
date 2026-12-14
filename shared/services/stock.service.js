import { z } from 'zod';
import { createHash } from 'node:crypto';
import { Prisma } from '@prisma/client';
import { audit } from './audit.service.js';
import { operationsGrants } from './operations.service.js';
import { forbidden,HttpError,missing } from '../utils/http-error.js';
import { parse,text,uuid } from '../utils/validation.js';
import { fulfillmentQuantity,tripCapacity } from '../utils/fulfillment-quantity.js';
import { dateRange } from '../utils/dates.js';
import { pagination,pageSize } from '../utils/pagination.js';
import { skuLookupInput,skuLookupLimit,skuLookupWhere } from '../utils/sku-lookup.js';

const receiptQuantity=text(16,1).regex(/^\d{1,12}(\.\d{1,3})?$/).refine(value=>Number(value)>0);
const receiptType=z.enum(['OPENING','RECEIPT']);
const receipt=z.object({requestKey:uuid,warehouseId:uuid,skuId:uuid,type:receiptType,
  quantity:receiptQuantity});
const reasonText=text(300,3);
export const stockReceiptLimit=50;
const quantityInput=text(19,1).regex(/^\d{1,15}(\.\d{1,3})?$/).transform(value=>new Prisma.Decimal(value));
const revisionInput=z.union([z.number(),z.string().regex(/^\d+$/)]).transform(Number).pipe(z.number().int().nonnegative());
const zero=new Prisma.Decimal(0);
const lineOrder=[{skuId:'asc'},{id:'asc'}];
export const adjustmentTypes={ADJUST_IN:'Điều chỉnh tăng tồn',ADJUST_OUT:'Điều chỉnh giảm tồn',
  QUARANTINE_RELEASE:'Đưa hàng cách ly về tồn bán được',QUARANTINE_DISPOSE:'Loại bỏ hàng cách ly'};
export const movementTypes={OPENING:'Tồn đầu kỳ',RECEIPT:'Nhập hàng',HOLD:'Giữ hàng',RELEASE:'Giải phóng',ISSUE:'Xuất hàng',
  RETURN_SELLABLE:'Hoàn có thể bán',RETURN_QUARANTINE:'Hoàn cách ly',EXPIRE:'Hết hạn giữ',
  TRANSFER_OUT:'Xuất chuyển kho',TRANSFER_IN:'Nhập chuyển kho',TRANSFER_RETURN:'Hoàn về kho gửi',
  FIELD_ISSUE:'Giao hàng cho Sale',FIELD_RETURN:'Sale trả hàng về kho',...adjustmentTypes};
const adjustment=receipt.extend({type:z.enum(Object.keys(adjustmentTypes)),reason:reasonText});

function stockReceiptReason(value) {
  const parsed=reasonText.safeParse(value);
  if (!parsed.success) throw new HttpError(400,'Số chứng từ hoặc lý do cần từ 3 đến 300 ký tự.');
  return parsed.data;
}

export async function warehouseGrants(db,actor) {
  const grants=await operationsGrants(db,actor,['WAREHOUSE']);
  if (!grants.length&&actor.roleCode!=='ADMIN') throw forbidden();
  return grants.map(({branchId,warehouseId})=>({branchId,warehouseId}));
}

async function stockWarehouses(db,actor) {
  const grants=await warehouseGrants(db,actor);
  return db.warehouse.findMany({where:{OR:grants.map(({branchId,warehouseId:id})=>({id,branchId}))},
    include:{branch:true},orderBy:{code:'asc'}});
}

export const stockQueueStages={prepare:'Chờ giữ hoặc soạn',hold:'Chờ giữ hàng',pick:'Cần soạn',
  picked:'Đã soạn, chờ xếp chuyến',issue:'Chờ xuất theo chuyến',all:'Tất cả chưa xuất đủ'};
const stockQueueFilters={
  prepare:Prisma.sql`work.needsHold OR work.needsPick`,
  hold:Prisma.sql`work.needsHold`,
  pick:Prisma.sql`work.needsPick`,
  picked:Prisma.sql`work.needsTrip`,
  issue:Prisma.sql`work.needsIssue`,
  action:Prisma.sql`work.needsHold OR work.needsPick OR work.needsIssue`,
  all:Prisma.sql`1=1`
};

export async function stockWork(db,scopes,stage,{q='',page}={}) {
  if (!scopes.length) return page?[]:0;
  const scope=Prisma.join(scopes.map(({warehouseId,branchId})=>
    Prisma.sql`(o.warehouseId=${warehouseId} AND o.branchId=${branchId})`),' OR ');
  const search=q.replace(/^ĐB-/i,'')||q;
  const rows=await db.$queryRaw(Prisma.sql`
    SELECT ${page?Prisma.sql`work.*`:Prisma.sql`COUNT(*) AS total`} FROM (
      SELECT o.id, o.deliveryOn, o.deliveryShift, o.holdExpiresAt, c.name AS customerName,
        EXISTS(SELECT 1 FROM SalesOrderLine l WHERE l.orderId=o.id
          AND l.issuedQuantity+l.heldQuantity<l.baseQuantity+l.retryQuantity) AS needsHold,
        EXISTS(SELECT 1 FROM SalesOrderLine l WHERE l.orderId=o.id AND l.heldQuantity>l.pickedQuantity) AS needsPick,
        EXISTS(SELECT 1 FROM SalesOrderLine l WHERE l.orderId=o.id AND l.pickedQuantity>l.allocatedQuantity) AS needsTrip,
        EXISTS(SELECT 1 FROM DeliveryStop s JOIN DeliveryTrip t ON t.id=s.tripId
          JOIN DeliveryStopLine sl ON sl.stopId=s.id
          WHERE s.orderId=o.id AND t.status='READY' AND sl.issued<sl.quantity) AS needsIssue
      FROM SalesOrder o JOIN Customer c ON c.id=o.customerId
      WHERE (${scope}) AND o.status='APPROVED'
        AND EXISTS(SELECT 1 FROM SalesOrderLine l WHERE l.orderId=o.id AND l.issuedQuantity<l.baseQuantity+l.retryQuantity)
        ${q?Prisma.sql`AND (LOCATE(${search},o.id)>0 OR LOCATE(${q},c.name)>0 OR LOCATE(${q},c.phone)>0)`:Prisma.empty}
    ) AS work
    WHERE ${stockQueueFilters[stage]}
    ${page?Prisma.sql`ORDER BY work.deliveryOn ASC,work.deliveryShift ASC,work.id ASC LIMIT ${page.take} OFFSET ${page.skip}`:Prisma.empty}`);
  return page?rows:Number(rows[0].total);
}

export async function stockOrderQueue(db,actor,query) {
  const {warehouseId,q,stage}=parse(z.object({warehouseId:uuid.optional(),q:text(80).default(''),
    stage:z.enum(Object.keys(stockQueueStages)).default('prepare')}),query);
  const warehouses=await stockWarehouses(db,actor);
  const warehouse=warehouseId?warehouses.find(item=>item.id===warehouseId):warehouses[0];
  if (!warehouse&&warehouseId) throw missing();
  const page=pagination(query);
  const rows=warehouse?await stockWork(db,[{warehouseId:warehouse.id,branchId:warehouse.branchId}],stage,{q,page}):[];
  return {warehouse,warehouses,stage,q,rows:rows.slice(0,pageSize),page:page.page,hasNext:rows.length>pageSize};
}

export async function stockWorkspace(db,actor,query,{includeOrders=true}={}) {
  const {warehouseId,q}=parse(z.object({warehouseId:uuid.optional(),q:text(80).optional()}),query);
  const warehouses=await stockWarehouses(db,actor);
  if (!warehouses.length&&!warehouseId) return {warehouse:null,warehouses,balances:[],movements:[],orders:[],skus:[],q:q||''};
  const warehouse=warehouseId?warehouses.find(item=>item.id===warehouseId):warehouses[0];
  if (!warehouse) throw missing();
  const scope={warehouseId:warehouse.id};
  const [balances,movements,orders,skus]=await Promise.all([
    db.stockBalance.findMany({where:{...scope,...(q?{sku:{OR:[{code:{contains:q}},{name:{contains:q}}]}}:{})},
      include:{sku:true},orderBy:{sku:{code:'asc'}},take:100}),
    db.stockMovement.findMany({where:scope,include:{sku:true},orderBy:[{createdAt:'desc'},{id:'desc'}],take:25}),
    includeOrders?db.salesOrder.findMany({where:{...scope,branchId:warehouse.branchId,status:'APPROVED'},
      select:{id:true,destination:true,holdStatus:true,holdExpiresAt:true,deliveryOn:true,lines:{select:{baseQuantity:true,issuedQuantity:true,retryQuantity:true}}},
      orderBy:[{deliveryOn:'asc'},{id:'asc'}],take:50}):[],
    db.inventorySku.findMany({where:{active:true,stockBalances:{some:scope},...(q?{OR:[{code:{contains:q}},{name:{contains:q}}]}:{})},
      orderBy:{code:'asc'},take:100})
  ]);
  return {warehouse,warehouses,q:q||'',balances,movements,orders,skus};
}

export async function stockLedger(db,actor,query) {
  const {warehouseId,type,q,from,to}=parse(z.object({warehouseId:uuid.optional(),
    type:z.enum(['',...Object.keys(movementTypes)]).optional(),q:text(80).optional(),
    from:text(10).optional(),to:text(10).optional()}),query);
  const grants=await warehouseGrants(db,actor);
  const warehouses=await db.warehouse.findMany({where:{OR:grants.map(({branchId,warehouseId:id})=>({id,branchId}))},
    include:{branch:{select:{name:true}}},orderBy:{code:'asc'}});
  const warehouse=warehouseId?warehouses.find(row=>row.id===warehouseId):warehouses[0];
  if (!warehouse&&!warehouseId) return {warehouse:null,warehouses,type:type||'',q:q||'',from:from||'',to:to||'',rows:[],page:1,hasNext:false};
  if (!warehouse) throw missing();
  const page=pagination(query);
  const rows=await db.stockMovement.findMany({where:{warehouseId:warehouse.id,type:type||undefined,createdAt:dateRange(from,to),
    ...(q?{sku:{OR:[{code:{contains:q}},{name:{contains:q}}]}}:{})},
    include:{sku:{select:{code:true,name:true,baseUnit:true}},actor:{select:{name:true}},worksheet:{select:{kind:true}}},
    orderBy:[{createdAt:'desc'},{id:'desc'}],skip:page.skip,take:page.take});
  return {warehouse,warehouses,type:type||'',q:q||'',from:from||'',to:to||'',rows:rows.slice(0,pageSize),
    page:page.page,hasNext:rows.length>pageSize};
}

function replayReceipt(previous,actor,data) {
  if (!previous) return null;
  if (previous.actorId!==actor.id || !['warehouseId','skuId','type','reason'].every(field=>previous[field]===data[field]) ||
    !previous.quantity.equals(data.quantity)) throw new HttpError(409,'Mã phiếu kho đã được sử dụng.');
  return previous;
}

export async function recordReceiptMovement(tx,actor,data) {
  const movement=await tx.stockMovement.create({data:{...data,actorId:actor.id}});
  const {warehouseId,skuId,quantity}=data;
  if (data.type==='OPENING') {
    await tx.stockBalance.create({data:{warehouseId,skuId,onHand:quantity}});
  } else {
    await increaseStock(tx,warehouseId,skuId,quantity);
  }
  await audit(tx,actor,'NPP_STOCK_'+data.type,movement.id,{actingRole:'WAREHOUSE',warehouseId,skuId,quantity,
    ...(data.receiptId?{receiptId:data.receiptId}:{})});
  return movement;
}

export async function receiveStock(db,actor,body) {
  const data={...parse(receipt,body),reason:stockReceiptReason(body.reason)};
  const grants=await warehouseGrants(db,actor);
  const scope=grants.find(grant=>grant.warehouseId===data.warehouseId);
  if (!scope) throw forbidden();
  const previous=()=>db.stockMovement.findUnique({where:{requestKey:data.requestKey}});
  const replay=replayReceipt(await previous(),actor,data);
  if (replay) return replay;
  try {
    return await db.$transaction(async tx=>{
      const [sku,warehouse]=await Promise.all([
        tx.inventorySku.count({where:{id:data.skuId,active:true}}),
        tx.warehouse.count({where:{id:data.warehouseId,branchId:scope.branchId}})
      ]);
      if (!sku||!warehouse) throw missing();
      return recordReceiptMovement(tx,actor,data);
    });
  } catch(error) {
    if (error.code==='P2002'||error.code==='P2034') {
      const existing=replayReceipt(await previous(),actor,data);
      if (existing) return existing;
      if (error.code==='P2002') throw new HttpError(409,'SKU đã có số dư ở kho này. Hãy dùng phiếu nhập hàng.');
    }
    throw error;
  }
}

const receiptSkuFields={id:true,code:true,name:true,baseUnit:true};
function receiptList(body,name) {
  const value=body[name+'[]']??body[name];
  return Array.isArray(value)?value:value===undefined?[]:[value];
}
export function stockReceiptDraft(body={}) {
  const skuIds=receiptList(body,'skuId');
  const quantities=receiptList(body,'quantity');
  const copied=(value,max)=>typeof value==='string'?value.slice(0,max):'';
  return {warehouseId:copied(body.warehouseId,36),type:copied(body.type,20),reason:copied(body.reason,300),
    requestKey:copied(body.requestKey,36),overLimit:Math.max(skuIds.length,quantities.length)>stockReceiptLimit,
    rows:Array.from({length:Math.min(stockReceiptLimit,Math.max(skuIds.length,quantities.length))},(_,index)=>({
      skuId:copied(skuIds[index],36),quantity:copied(quantities[index],32)
    }))};
}

export async function stockReceiptForm(db,actor,{warehouseId='',rows=[],receiptId}={}) {
  const grants=await warehouseGrants(db,actor);
  const warehouses=await db.warehouse.findMany({where:{id:{in:grants.map(grant=>grant.warehouseId)}},
    include:{branch:{select:{name:true}}},orderBy:[{name:'asc'},{id:'asc'}]});
  const warehouse=warehouseId?warehouses.find(item=>item.id===warehouseId):warehouses[0]??null;
  if (warehouseId&&!warehouse) throw forbidden();
  const ids=rows.map(row=>row.skuId).filter(id=>uuid.safeParse(id).success);
  const [skus,saved,categories]=await Promise.all([
    ids.length?db.inventorySku.findMany({where:{id:{in:ids}},select:receiptSkuFields}):[],
    uuid.safeParse(receiptId).success&&warehouse?db.stockReceipt.findFirst({where:{id:receiptId,warehouseId:warehouse.id},
      include:{movements:{include:{sku:{select:receiptSkuFields}},orderBy:{sku:{code:'asc'}}}}}):null,
    db.category.findMany({where:{kind:'PRODUCT'},select:{id:true,name:true},orderBy:[{sortOrder:'asc'},{name:'asc'}]})
  ]);
  const catalogue=new Map(skus.map(sku=>[sku.id,sku]));
  return {warehouse,warehouses,saved,categories,rows:rows.map(row=>({...row,sku:catalogue.get(row.skuId)}))};
}

export async function findStockReceiptSkus(db,actor,query,{includeInactive=false,warehouseOnly=false}={}) {
  const {warehouseId,offset,...filter}=parse(z.object({warehouseId:uuid,...skuLookupInput}),query);
  const grants=await warehouseGrants(db,actor);
  if (!grants.some(grant=>grant.warehouseId===warehouseId)) throw forbidden();
  const skus=await db.inventorySku.findMany({where:{...skuLookupWhere(filter),...(includeInactive?{}:{active:true}),
    ...(warehouseOnly?{stockBalances:{some:{warehouseId}}}:{})},
    orderBy:[{code:'asc'},{id:'asc'}],skip:offset,take:skuLookupLimit,select:{...receiptSkuFields,
    stockBalances:{where:{warehouseId},select:{onHand:true,held:true,quarantined:true}}}});
  return skus.map(({stockBalances:[balance],...sku})=>({...sku,onHand:balance?.onHand.toString()??'0',inWarehouse:Boolean(balance),
    available:balance?.onHand.minus(balance.held).minus(balance.quarantined).toString()??'0'}));
}

export async function saveStockReceipt(db,actor,body) {
  const draft=stockReceiptDraft(body);
  const {requestKey,warehouseId,type}=parse(z.object({requestKey:uuid,warehouseId:uuid,type:receiptType}),body);
  const grants=await warehouseGrants(db,actor);
  if (!grants.some(grant=>grant.warehouseId===warehouseId)) throw forbidden();
  const reason=stockReceiptReason(body.reason);
  if (draft.overLimit) throw new HttpError(400,'Một phiếu nhập tối đa '+stockReceiptLimit+' mặt hàng.');
  if (!draft.rows.length) throw new HttpError(400,'Chọn ít nhất một mặt hàng để nhập kho.');
  const skuIds=receiptList(body,'skuId');
  const quantities=receiptList(body,'quantity');
  const lines=draft.rows.map((_,index)=>{
    const skuId=skuIds[index],quantity=quantities[index];
    if (!uuid.safeParse(skuId).success) throw new HttpError(400,'Chọn mặt hàng ở dòng '+(index+1)+'.');
    const normalized=receiptQuantity.safeParse(typeof quantity==='string'?quantity.replace(',','.'):quantity);
    if (!normalized.success) throw new HttpError(400,'Số lượng dòng '+(index+1)+' phải lớn hơn 0 và có tối đa 3 chữ số thập phân.');
    return {skuId:skuId.toLowerCase(),quantity:new Prisma.Decimal(normalized.data).toString()};
  }).sort((a,b)=>a.skuId.localeCompare(b.skuId));
  if (new Set(lines.map(line=>line.skuId)).size!==lines.length) {
    throw new HttpError(400,'Một SKU chỉ được xuất hiện một lần. Hãy gộp số lượng vào cùng dòng.');
  }
  const fingerprint=createHash('sha256').update(JSON.stringify({warehouseId,type,reason,lines})).digest('hex');
  const previous=async()=>{
    const entry=await db.stockReceipt.findUnique({where:{requestKey}});
    if (entry&&(entry.actorId!==actor.id||entry.fingerprint!==fingerprint)) {
      throw new HttpError(409,'Phiếu này đã được ghi với nội dung khác. Mở phiếu nhập mới để tiếp tục.');
    }
    return entry;
  };
  const existing=await previous();
  if (existing) return existing;
  try {
    return await db.$transaction(async tx=>{
      const entry=await tx.stockReceipt.create({data:{requestKey,fingerprint,warehouseId,type,reason,actorId:actor.id}});
      const skuIds=lines.map(line=>line.skuId);
      if (await tx.inventorySku.count({where:{id:{in:skuIds},active:true}})!==lines.length) {
        throw new HttpError(400,'Có SKU không còn hoạt động. Bỏ dòng đó và chọn lại mặt hàng.');
      }
      if (type==='OPENING') {
        const alreadyOpen=await tx.stockBalance.findMany({where:{warehouseId,skuId:{in:skuIds}},select:{sku:{select:{code:true}}}});
        if (alreadyOpen.length) throw new HttpError(409,'SKU đã có số dư: '+alreadyOpen.map(item=>item.sku.code).join(', ')+'. Chọn Nhập hàng nếu đây là hàng mới về.');
      }
      for (const line of lines) await recordReceiptMovement(tx,actor,{...line,warehouseId,type,reason,receiptId:entry.id});
      return entry;
    },{isolationLevel:'ReadCommitted'});
  } catch(error) {
    if (!['P2002','P2034'].includes(error.code)) throw error;
    const replay=await previous();
    if (replay) return replay;
    throw new HttpError(409,'Tồn kho vừa thay đổi. Hãy kiểm tra các dòng hàng rồi thử lại.');
  }
}

export function increaseStock(tx,warehouseId,skuId,quantity) {
  return tx.$executeRaw`INSERT INTO \`StockBalance\` (warehouseId,skuId,onHand,held,quarantined)
    VALUES (${warehouseId},${skuId},${quantity},0,0)
    ON DUPLICATE KEY UPDATE onHand=onHand+CAST(${quantity} AS DECIMAL(18,3))`;
}

export function decreaseAvailableStock(tx,warehouseId,skuId,quantity) {
  return tx.$executeRaw`UPDATE \`StockBalance\` SET onHand=onHand-CAST(${quantity} AS DECIMAL(18,3))
    WHERE warehouseId=${warehouseId} AND skuId=${skuId} AND onHand-held-quarantined>=CAST(${quantity} AS DECIMAL(18,3))`;
}

export async function recordStockAdjustment(tx,actor,data) {
  const {warehouseId,skuId,quantity,type}=data;
  const movement=await tx.stockMovement.create({data:{...data,actorId:actor.id}});
  if (type==='ADJUST_IN') {
    await increaseStock(tx,warehouseId,skuId,quantity);
  } else if (type==='ADJUST_OUT') {
    const changed=await decreaseAvailableStock(tx,warehouseId,skuId,quantity);
    if (!changed) throw new HttpError(409,'Số giảm vượt tồn khả dụng sau khi trừ hàng giữ và cách ly.');
  } else {
    const changed=await tx.stockBalance.updateMany({where:{warehouseId,skuId,quarantined:{gte:quantity}},data:{
      quarantined:{decrement:quantity},...(type==='QUARANTINE_DISPOSE'?{onHand:{decrement:quantity}}:{})}});
    if (!changed.count) throw new HttpError(409,'Số xử lý vượt lượng hàng cách ly còn lại.');
  }
  const balance=await tx.stockBalance.findUniqueOrThrow({where:{warehouseId_skuId:{warehouseId,skuId}}});
  await audit(tx,actor,'NPP_STOCK_'+type,movement.id,{actingRole:'WAREHOUSE',warehouseId,skuId,quantity,reason:data.reason,
    onHand:balance.onHand.toString(),held:balance.held.toString(),quarantined:balance.quarantined.toString()});
  return movement;
}

export async function adjustStock(db,actor,body) {
  const data=parse(adjustment,body);
  const {warehouseId,skuId,quantity,type}=data;
  const scope=(await warehouseGrants(db,actor)).find(grant=>grant.warehouseId===warehouseId);
  if (!scope) throw forbidden();
  const previous=()=>db.stockMovement.findUnique({where:{requestKey:data.requestKey}});
  const existing=replayReceipt(await previous(),actor,data);
  if (existing) return existing;
  try {
    return await db.$transaction(async tx=>{
      const [sku,warehouse]=await Promise.all([tx.inventorySku.count({where:{id:skuId}}),
        tx.warehouse.count({where:{id:warehouseId,branchId:scope.branchId}})]);
      if (!sku||!warehouse) throw missing();
      return recordStockAdjustment(tx,actor,{...data,quantity:new Prisma.Decimal(quantity)});
    },{isolationLevel:'ReadCommitted'});
  } catch(error) {
    if (['P2002','P2034'].includes(error.code)) {
      const replay=replayReceipt(await previous(),actor,data);
      if (replay) return replay;
      throw new HttpError(409,'Tồn kho vừa thay đổi. Hãy kiểm tra rồi thử lại.');
    }
    throw error;
  }
}

async function stockOrder(db,actor,id) {
  const grants=await warehouseGrants(db,actor);
  const order=await db.salesOrder.findFirst({where:{id,OR:grants},include:{lines:{orderBy:lineOrder}}});
  if (!order) throw missing();
  if (order.status!=='APPROVED'||!order.lines.length) throw new HttpError(409,'Chỉ xử lý hàng cho đơn đã duyệt và có mặt hàng.');
  return order;
}

export async function stockOrderDetail(db,actor,rawId,query={}) {
  const order=await stockOrder(db,actor,parse(uuid,rawId));
  const {stopId}=parse(z.object({stopId:uuid.optional()}),query);
  const [issues,stops]=await Promise.all([
    db.stockIssue.findMany({where:{orderId:order.id},orderBy:[{createdAt:'desc'},{id:'desc'}],
      include:{lines:{include:{orderLine:true}},actor:{select:{name:true}},stop:{include:{trip:true}}}}),
    db.deliveryStop.findMany({where:{orderId:order.id,trip:{warehouseId:order.warehouseId,status:'READY'}},
      include:{lines:true,trip:{include:{vehicle:true}}}})
  ]);
  const selected=stopId?stops.find(stop=>stop.id===stopId):null;
  if (stopId&&!selected) throw missing();
  const retries=!selected&&order.lines.some(line=>line.retryQuantity.gt(0))?await db.deliveryStop.findMany({
    where:{orderId:order.id,retryOfId:{not:null}},select:{lines:true}
  }):[];
  const canIssue=line=>{
    if (!selected) return Prisma.Decimal.min(line.pickedQuantity.minus(line.allocatedQuantity),tripCapacity(line,retries));
    const allocation=selected.lines.find(entry=>entry.orderLineId===line.id);
    return allocation?allocation.quantity.minus(allocation.issued):zero;
  };
  return {...order,issues,stops,selected,lines:order.lines.map(line=>({...line,fulfillmentQuantity:fulfillmentQuantity(line)})),
    issueLines:order.lines.map(line=>({...line,available:canIssue(line)})).filter(line=>line.available.gt(0))};
}

export function quantityFields(body) {
  return Object.fromEntries(Object.entries(body).filter(([key])=>key.startsWith('qty_')&&body[key]!=='')
    .map(([key,value])=>[parse(uuid,key.slice(4)),parse(quantityInput,value)]));
}

function checkLineIds(order,quantities) {
  if (Object.keys(quantities).some(id=>!order.lines.some(line=>line.id===id))) {
    throw new HttpError(400,'Dòng hàng không thuộc đơn này.');
  }
}

function verifyRevision(order,raw) {
  if (raw!==undefined&&parse(revisionInput,raw)!==order.revision) throw new HttpError(409,'Đơn vừa thay đổi. Hãy tải lại trang.');
}

async function lockOrder(tx,order) {
  const updated=await tx.salesOrder.updateMany({where:{id:order.id,revision:order.revision,status:'APPROVED'},
    data:{revision:{increment:1}}});
  if (!updated.count) throw new HttpError(409,'Đơn vừa thay đổi. Hãy tải lại trang.');
}

function holdState(lines) {
  if (!lines.some(line=>line.heldQuantity.gt(0))) return 'NONE';
  return lines.every(line=>line.heldQuantity.plus(line.issuedQuantity).eq(fulfillmentQuantity(line)))?'HELD':'PARTIAL';
}

async function releaseQuantity(tx,actor,order,line,amount,type,reason) {
  const quantity=amount.toString();
  const count=await tx.$executeRaw`
    UPDATE \`StockBalance\` SET held=held-CAST(${quantity} AS DECIMAL(18,3))
    WHERE warehouseId=${order.warehouseId} AND skuId=${line.skuId} AND held>=CAST(${quantity} AS DECIMAL(18,3))`;
  if (!count) throw new HttpError(409,'Số lượng đang giữ cần đối chiếu cho '+line.skuCode+'.');
  line.heldQuantity=line.heldQuantity.minus(amount);
  if (type==='RELEASE') line.pickedQuantity=zero;
  await tx.salesOrderLine.update({where:{id:line.id},data:{heldQuantity:line.heldQuantity,pickedQuantity:line.pickedQuantity}});
  await tx.stockMovement.create({data:{warehouseId:order.warehouseId,skuId:line.skuId,orderId:order.id,
    actorId:actor?.id,type,quantity,reason}});
}

export async function releaseHeldLines(tx,actor,order,reason) {
  if (order.lines.some(line=>line.allocatedQuantity.gt(0))) {
    throw new HttpError(409,'Bỏ phần đã xếp chuyến trước khi giải phóng hàng.');
  }
  for (const line of [...order.lines].sort((a,b)=>a.skuId.localeCompare(b.skuId))) {
    if (line.heldQuantity.gt(0)) await releaseQuantity(tx,actor,order,line,line.heldQuantity,'RELEASE',reason);
  }
}

async function nextHoldDeadline(tx,order) {
  if (order.holdExpiresAt) return order.holdExpiresAt;
  const warehouse=await tx.warehouse.findUniqueOrThrow({where:{id:order.warehouseId},select:{holdMinutes:true}});
  return warehouse.holdMinutes?new Date(Date.now()+warehouse.holdMinutes*60_000):null;
}

export async function expireStockHolds(db,now=new Date()) {
  const due=await db.salesOrder.findMany({where:{status:'APPROVED',holdExpiresAt:{lte:now}},
    select:{id:true},orderBy:[{holdExpiresAt:'asc'},{id:'asc'}],take:25});
  let released=0;
  for (const {id} of due) {
    try {
      released+=await db.$transaction(async tx=>{
        const order=await tx.salesOrder.findFirst({where:{id,status:'APPROVED',holdExpiresAt:{lte:now}},include:{lines:{orderBy:lineOrder}}});
        if (!order) return 0;
        const locked=await tx.salesOrder.updateMany({where:{id,revision:order.revision,holdExpiresAt:{lte:now}},
          data:{holdExpiresAt:null,revision:{increment:1}}});
        if (!locked.count) return 0;
        const expired=[];
        for (const line of order.lines) {
          const amount=line.heldQuantity.minus(line.pickedQuantity);
          if (!amount.gt(0)) continue;
          await releaseQuantity(tx,null,order,line,amount,'EXPIRE','Hết thời hạn giữ phần chưa soạn');
          expired.push({sku:line.skuCode,quantity:amount.toString()});
        }
        await tx.salesOrder.update({where:{id},data:{holdStatus:holdState(order.lines)}});
        if (!expired.length) return 0;
        await audit(tx,null,'NPP_STOCK_EXPIRE',id,{actingRole:'SYSTEM',expired});
        return 1;
      },{isolationLevel:'ReadCommitted'});
    } catch(error) {
      console.error('Stock hold expiry failed',error.code||error.name);
    }
  }
  return released;
}

export async function changeStockHold(db,actor,rawId,hold,body) {
  const id=parse(uuid,rawId);
  const partial=hold&&Object.keys(body).some(key=>key.startsWith('qty_'));
  const quantities=partial?quantityFields(body):{};
  const reason=hold&&!partial?null:parse(text(300,3),body.reason);
  return db.$transaction(async tx=>{
    const order=await stockOrder(tx,actor,id);
    verifyRevision(order,body.revision);
    checkLineIds(order,quantities);
    if (!hold) {
      if (!order.lines.some(line=>line.heldQuantity.gt(0))) return order;
      await lockOrder(tx,order);
      await releaseHeldLines(tx,actor,order,reason);
      const holdStatus='NONE';
      await tx.salesOrder.update({where:{id},data:{holdStatus,holdExpiresAt:null}});
      await audit(tx,actor,'NPP_STOCK_RELEASE',id,{actingRole:'WAREHOUSE',warehouseId:order.warehouseId,reason});
      return {...order,holdStatus};
    }
    const changes=order.lines.map(line=>({line,amount:partial?quantities[line.id]||zero:
      fulfillmentQuantity(line).minus(line.issuedQuantity).minus(line.heldQuantity)}));
    if (changes.every(({amount})=>amount.eq(0))) return order;
    if (order.holdExpiresAt&&order.holdExpiresAt<=new Date()) throw new HttpError(409,'Lượt giữ đã hết hạn. Hãy tải lại sau khi hệ thống giải phóng.');
    await lockOrder(tx,order);
    const {warehouseId}=order;
    for (const {line,amount} of changes) {
      if (amount.eq(0)) continue;
      const {skuId,skuCode}=line;
      if (amount.plus(line.heldQuantity).plus(line.issuedQuantity).gt(fulfillmentQuantity(line))) {
        throw new HttpError(400,'Số giữ vượt phần chưa xuất của '+skuCode+'.');
      }
      const quantity=amount.toString();
      const count=await tx.$executeRaw`
        UPDATE \`StockBalance\` SET held=held+CAST(${quantity} AS DECIMAL(18,3))
        WHERE warehouseId=${warehouseId} AND skuId=${skuId} AND onHand-held-quarantined>=CAST(${quantity} AS DECIMAL(18,3))`;
      if (!count) throw new HttpError(409,'Không đủ tồn khả dụng cho '+skuCode+'.');
      line.heldQuantity=line.heldQuantity.plus(amount);
      await tx.salesOrderLine.update({where:{id:line.id},data:{heldQuantity:line.heldQuantity}});
      await tx.stockMovement.create({data:{warehouseId,skuId,orderId:id,actorId:actor.id,
        type:'HOLD',quantity,reason}});
    }
    const holdStatus=holdState(order.lines);
    const holdExpiresAt=await nextHoldDeadline(tx,order);
    await tx.salesOrder.update({where:{id},data:{holdStatus,holdExpiresAt}});
    await audit(tx,actor,'NPP_STOCK_HOLD',id,{actingRole:'WAREHOUSE',warehouseId,reason});
    return {...order,holdStatus};
  },{isolationLevel:'ReadCommitted'});
}

export async function pickStock(db,actor,rawId,body) {
  const id=parse(uuid,rawId);
  const revision=parse(revisionInput,body.revision);
  const quantities=quantityFields(body);
  if (!Object.keys(quantities).length) throw new HttpError(400,'Nhập số lượng soạn theo từng dòng.');
  return db.$transaction(async tx=>{
    const order=await stockOrder(tx,actor,id);
    verifyRevision(order,revision);
    checkLineIds(order,quantities);
    await lockOrder(tx,order);
    const picked=[];
    for (const line of order.lines) {
      const amount=quantities[line.id];
      if (!amount) continue;
      if (amount.gt(line.heldQuantity)) throw new HttpError(400,'Số soạn vượt lượng giữ của '+line.skuCode+'.');
      if (amount.lt(line.allocatedQuantity)) throw new HttpError(409,'Số soạn không thể thấp hơn lượng đã xếp chuyến.');
      if (amount.gt(line.pickedQuantity)&&order.holdExpiresAt&&order.holdExpiresAt<=new Date()) {
        throw new HttpError(409,'Phần hàng chưa soạn đã hết hạn giữ.');
      }
      await tx.salesOrderLine.update({where:{id:line.id},data:{pickedQuantity:amount}});
      picked.push({sku:line.skuCode,before:line.pickedQuantity.toString(),after:amount.toString()});
      line.pickedQuantity=amount;
    }
    if (!order.holdExpiresAt&&order.lines.some(line=>line.heldQuantity.gt(line.pickedQuantity))) {
      await tx.salesOrder.update({where:{id},data:{holdExpiresAt:await nextHoldDeadline(tx,order)}});
    }
    await audit(tx,actor,'NPP_STOCK_PICK',id,{actingRole:'WAREHOUSE',picked});
    return order;
  },{isolationLevel:'ReadCommitted'});
}

export async function issueStock(db,actor,rawId,body) {
  const id=parse(uuid,rawId);
  const {requestKey,reference,revision,stopId}=parse(z.object({requestKey:uuid,reference:text(120,3),revision:revisionInput,
    stopId:z.union([uuid,z.literal('')]).optional().transform(value=>value||null)}),body);
  const quantities=Object.entries(quantityFields(body)).filter(([,value])=>value.gt(0)).sort(([a],[b])=>a.localeCompare(b));
  if (!quantities.length) throw new HttpError(400,'Nhập số lượng thực tế bàn giao.');
  const fingerprint=createHash('sha256').update(JSON.stringify(stopId?{reference,quantities,stopId}:{reference,quantities})).digest('hex');
  const previous=()=>db.stockIssue.findUnique({where:{requestKey}});
  const replay=row=>{
    if (!row) return null;
    if (row.orderId!==id||row.actorId!==actor.id||row.fingerprint!==fingerprint) throw new HttpError(409,'Mã phiếu xuất đã dùng cho dữ liệu khác.');
    return row;
  };
  await stockOrder(db,actor,id);
  const existing=replay(await previous());
  if (existing) return existing;
  try {
    return await db.$transaction(async tx=>{
      const order=await stockOrder(tx,actor,id);
      const existing=replay(await tx.stockIssue.findUnique({where:{requestKey}}));
      if (existing) return existing;
      verifyRevision(order,revision);
      const amounts=Object.fromEntries(quantities);
      checkLineIds(order,amounts);
      const stop=stopId?await tx.deliveryStop.findFirst({where:{id:stopId,orderId:id,
        trip:{warehouseId:order.warehouseId,status:'READY'}},include:{lines:true,trip:{select:{id:true,revision:true}}}}):null;
      if (stopId && !stop) throw new HttpError(409,'Điểm giao chưa thuộc chuyến đã chốt tại kho này.');
      if (stop) {
        const locked=await tx.deliveryTrip.updateMany({where:{id:stop.trip.id,status:'READY',revision:stop.trip.revision},
          data:{revision:{increment:1}}});
        if (!locked.count) throw new HttpError(409,'Chuyến vừa thay đổi. Hãy tải lại trang.');
      }
      await lockOrder(tx,order);
      const retries=!stop&&order.lines.some(line=>line.retryQuantity.gt(0))?await tx.deliveryStop.findMany({
        where:{orderId:id,retryOfId:{not:null}},select:{lines:true}
      }):[];
      const issue=await tx.stockIssue.create({data:{requestKey,fingerprint,reference,orderId:id,actorId:actor.id,stopId}});
      for (const line of order.lines) {
        const amount=amounts[line.id];
        if (!amount) continue;
        if (amount.gt(line.pickedQuantity)||amount.gt(line.heldQuantity)) {
          throw new HttpError(400,'Số bàn giao vượt lượng đã soạn của '+line.skuCode+'.');
        }
        const stopLine=stop?.lines.find(entry=>entry.orderLineId===line.id);
        if (stop) {
          if (!stopLine||amount.gt(stopLine.quantity.minus(stopLine.issued))||amount.gt(line.allocatedQuantity)) {
            throw new HttpError(400,'Số bàn giao vượt lượng còn lại đã xếp chuyến của '+line.skuCode+'.');
          }
          await tx.deliveryStopLine.update({where:{stopId_orderLineId:{stopId,orderLineId:line.id}},data:{issued:{increment:amount}}});
        } else if (amount.gt(line.pickedQuantity.minus(line.allocatedQuantity))) {
          throw new HttpError(409,'Lượng đã xếp chuyến phải xuất theo điểm giao của chuyến.');
        } else if (amount.gt(tripCapacity(line,retries))) {
          throw new HttpError(409,'Hàng giao lại phải xuất theo điểm giao liên kết với lần hoàn.');
        }
        const quantity=amount.toString();
        const count=await tx.$executeRaw`UPDATE \`StockBalance\`
          SET onHand=onHand-CAST(${quantity} AS DECIMAL(18,3)),held=held-CAST(${quantity} AS DECIMAL(18,3))
          WHERE warehouseId=${order.warehouseId} AND skuId=${line.skuId}
            AND onHand>=CAST(${quantity} AS DECIMAL(18,3)) AND held>=CAST(${quantity} AS DECIMAL(18,3))`;
        if (!count) throw new HttpError(409,'Số dư cần đối chiếu trước khi xuất '+line.skuCode+'.');
        line.heldQuantity=line.heldQuantity.minus(amount);
        line.issuedQuantity=line.issuedQuantity.plus(amount);
        await tx.salesOrderLine.update({where:{id:line.id},data:{heldQuantity:line.heldQuantity,
          pickedQuantity:{decrement:amount},issuedQuantity:line.issuedQuantity,...(stop?{allocatedQuantity:{decrement:amount}}:{})}});
        await tx.stockIssueLine.create({data:{issueId:issue.id,orderLineId:line.id,quantity:amount}});
        await tx.stockMovement.create({data:{warehouseId:order.warehouseId,skuId:line.skuId,orderId:id,issueId:issue.id,
          actorId:actor.id,type:'ISSUE',quantity:amount,reason:reference}});
      }
      const holdStatus=holdState(order.lines);
      await tx.salesOrder.update({where:{id},data:{holdStatus,...(holdStatus==='NONE'?{holdExpiresAt:null}:{})}});
      await audit(tx,actor,'NPP_STOCK_ISSUE',issue.id,{actingRole:'WAREHOUSE',orderId:id,reference});
      return issue;
    },{isolationLevel:'ReadCommitted'});
  } catch(error) {
    if (['P2002','P2034'].includes(error.code)||error.status===409) {
      const existing=replay(await previous());
      if (existing) return existing;
    }
    throw error;
  }
}
