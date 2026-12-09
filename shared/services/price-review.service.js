import { Prisma } from '@prisma/client';
import { unitPrice } from '../utils/pricing.js';

export function catalogPrice(sku,priceGroup) {
  const catalog=sku?.content;
  const unit=catalog?.orderUnit;
  const factor=sku?.units.find(entry=>entry.unit===unit)?.factor;
  const parsed=unitPrice.safeParse(catalog?.groupPrices?.[priceGroup]??catalog?.groupPrices?.STANDARD);
  return parsed.success&&parsed.data>0&&factor?.gt(0)
    ?{amount:new Prisma.Decimal(parsed.data),unit,factor}:null;
}

export async function priceException(db,order) {
  const threshold=order.branch.discountThreshold;
  if (threshold===null||!order.lines.length) return null;
  const priceGroup=order.customer.priceGroup;
  const skus=await db.inventorySku.findMany({where:{id:{in:order.lines.map(line=>line.skuId)}},
    select:{id:true,units:{select:{unit:true,factor:true}},content:{select:{orderUnit:true,groupPrices:true}}}});
  const byId=new Map(skus.map(sku=>[sku.id,sku]));
  const allowedRate=new Prisma.Decimal(100).minus(threshold);
  const exceptions=[];
  for (const line of order.lines) {
    const reference=catalogPrice(byId.get(line.skuId),priceGroup);
    const actualRate=new Prisma.Decimal(100).minus(line.discountPercent);
    // Multiply both prices by the opposite conversion factor to avoid rounding at the threshold.
    const belowFloor=reference&&line.unitPrice.mul(actualRate).mul(reference.factor)
      .lt(reference.amount.mul(allowedRate).mul(line.factor));
    if (line.discountPercent.gt(threshold)||belowFloor||!reference) {
      exceptions.push({sku:line.skuCode,title:line.title,unit:line.unit,unitPrice:line.unitPrice.toString(),
        discount:line.discountPercent.toString(),belowFloor:Boolean(belowFloor),discountExceeded:line.discountPercent.gt(threshold),
        reference:reference?{amount:reference.amount.toString(),unit:reference.unit}:null});
    }
  }
  return exceptions.length?{threshold,priceGroup,exceptions}:null;
}
