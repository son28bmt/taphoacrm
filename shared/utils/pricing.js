import { z } from 'zod';
import { Prisma } from '@prisma/client';

export const priceGroups={STANDARD:'Khách thường',RESELLER:'Đại lý',DISTRIBUTOR:'Nhà phân phối'};
export const priceGroup=z.enum(Object.keys(priceGroups));
export const discountRate=z.string().trim().regex(/^\d{1,3}(\.\d{1,2})?$/)
  .transform(value=>new Prisma.Decimal(value)).refine(value=>value.lte(100));
export const unitPrice=z.union([z.number(),z.string().regex(/^\d{1,9}$/)])
  .transform(Number).pipe(z.number().int().min(0).max(100000000));
export const wholeVnd=z.union([z.number().int().nonnegative().safe(),z.string()])
  .transform(String).pipe(z.string().regex(/^(0|[1-9]\d{0,15})$/)).transform(value=>new Prisma.Decimal(value));
const formatter=new Intl.NumberFormat('vi-VN');
export const formatVnd=value=>formatter.format(typeof value==='number'?value:
  BigInt(typeof value==='string'?value:value.toFixed(0)))+' đ';

export function calculateSalesAmount(quantity,unitPrice,discountPercent) {
  const multiplier=new Prisma.Decimal(100).minus(discountPercent).div(100);
  return new Prisma.Decimal(quantity).mul(unitPrice).mul(multiplier).toDecimalPlaces(0,Prisma.Decimal.ROUND_HALF_UP);
}
