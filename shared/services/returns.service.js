import { createHash } from 'node:crypto';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { audit } from './audit.service.js';
import { quantityFields,warehouseGrants } from './stock.service.js';
import { HttpError,missing } from '../utils/http-error.js';
import { parse,text,uuid } from '../utils/validation.js';
import { pagination,pageSize } from '../utils/pagination.js';

const zero=new Prisma.Decimal(0);
const confirmationInfo={stop:{include:{trip:{select:{id:true,warehouseId:true,routeName:true,warehouse:{select:{name:true}}}},
  order:{select:{id:true,destination:true}}}},lines:{omit:{baseCost:true},include:{
    orderLine:{select:{skuId:true,skuCode:true,title:true,baseUnit:true}}}}};

function returnScope(grants) {
  return {stop:{trip:{OR:grants.map(({warehouseId,branchId})=>({warehouseId,warehouse:{branchId}}))}}};
}

export async function listReturns(db,actor,query={}) {
  const grants=await warehouseGrants(db,actor);
  const {status}=parse(z.object({status:z.enum(['','pending','all']).optional()}),query);
  const showAll=actor.roleCode==='ADMIN'&&status!=='pending';
  const {page,skip,take}=pagination(query);
  const rows=await db.deliveryConfirmation.findMany({where:{...returnScope(grants),
    lines:{some:{pendingReturn:{gt:showAll?0:db.deliveryConfirmationLine.fields.received}}}},include:confirmationInfo,
    orderBy:[{createdAt:showAll?'desc':'asc'},{id:'asc'}],skip,take});
  return {rows:rows.slice(0,pageSize),page,hasNext:rows.length>pageSize,showAll};
}

async function allowedReturn(db,actor,id) {
  const grants=await warehouseGrants(db,actor);
  const row=await db.deliveryConfirmation.findFirst({where:{id,...returnScope(grants)},include:confirmationInfo});
  if (!row) throw missing();
  return row;
}

export async function getReturn(db,actor,rawId) {
  const record=await allowedReturn(db,actor,parse(uuid,rawId));
  const receipts=await db.stockReturn.findMany({where:{confirmationId:record.id},orderBy:{createdAt:'desc'},
    select:{id:true,reference:true,createdAt:true,lines:true,actor:{select:{name:true}}}});
  return {record,receipts};
}

export async function receiveReturn(db,actor,rawId,body) {
  const id=parse(uuid,rawId);
  const {requestKey,reference}=parse(z.object({requestKey:uuid,reference:text(120,3)}),body);
  function amounts(prefix) {
    return quantityFields(Object.fromEntries(Object.entries(body).filter(([key])=>key.startsWith(prefix))
      .map(([key,value])=>['qty_'+key.slice(prefix.length),value])));
  }
  const sellable=amounts('sellable_');
  const quarantine=amounts('quarantine_');
  const rows=[...new Set([...Object.keys(sellable),...Object.keys(quarantine)])].sort().map(orderLineId=>({orderLineId,
    sellable:sellable[orderLineId]||zero,quarantine:quarantine[orderLineId]||zero}))
    .filter(row=>row.sellable.gt(0)||row.quarantine.gt(0));
  if (!rows.length) throw new HttpError(400,'Nhập số lượng hàng hoàn thực nhận.');
  const fingerprint=createHash('sha256').update(JSON.stringify({reference,rows})).digest('hex');
  const previous=()=>db.stockReturn.findUnique({where:{requestKey}});
  const replay=row=>{
    if (!row) return null;
    if (row.confirmationId!==id||row.actorId!==actor.id||row.fingerprint!==fingerprint) {
      throw new HttpError(409,'Mã nhận hoàn đã được sử dụng.');
    }
    return row;
  };
  await allowedReturn(db,actor,id);
  const existing=replay(await previous());
  if (existing) return existing;
  try {
    return await db.$transaction(async tx=>{
      const confirmation=await allowedReturn(tx,actor,id);
      const existing=replay(await tx.stockReturn.findUnique({where:{requestKey}}));
      if (existing) return existing;
      const validated=rows.map(row=>{
        const item=confirmation.lines.find(line=>line.orderLineId===row.orderLineId);
        const total=row.sellable.plus(row.quarantine);
        if (!item||total.gt(item.pendingReturn.minus(item.received))) throw new HttpError(400,'Số nhận vượt phần đang chờ hoàn.');
        return {...row,item,total};
      }).sort((a,b)=>a.item.orderLine.skuId.localeCompare(b.item.orderLine.skuId));
      const receipt=await tx.stockReturn.create({data:{requestKey,reference,fingerprint,confirmationId:id,actorId:actor.id,
        lines:validated.map(({item,sellable,quarantine})=>({orderLineId:item.orderLineId,sku:item.orderLine.skuCode,title:item.orderLine.title,
          sellable:sellable.toString(),quarantine:quarantine.toString()}))}});
      const {warehouseId}=confirmation.stop.trip;
      for (const {item,total,sellable,quarantine} of validated) {
        const changed=await tx.deliveryConfirmationLine.updateMany({where:{confirmationId:id,orderLineId:item.orderLineId,
          received:item.received},data:{received:{increment:total}}});
        if (!changed.count) throw new HttpError(409,'Số đã nhận vừa thay đổi. Hãy tải lại trang.');
        const skuId=item.orderLine.skuId;
        await tx.stockBalance.update({where:{warehouseId_skuId:{warehouseId,skuId}},data:{onHand:{increment:total},
          quarantined:{increment:quarantine}}});
        for (const [type,quantity] of [['RETURN_SELLABLE',sellable],['RETURN_QUARANTINE',quarantine]]) {
          if (quantity.gt(0)) await tx.stockMovement.create({data:{warehouseId,skuId,quantity,type,orderId:confirmation.stop.order.id,
            returnId:receipt.id,actorId:actor.id,reason:reference}});
        }
      }
      await audit(tx,actor,'NPP_STOCK_RETURN',receipt.id,{actingRole:'WAREHOUSE',warehouseId,confirmationId:id});
      return receipt;
    },{isolationLevel:'ReadCommitted'});
  } catch(error) {
    if (['P2002','P2034'].includes(error.code)||error.status===409||error.status===400) {
      const row=replay(await previous());
      if (row) return row;
    }
    throw error;
  }
}
