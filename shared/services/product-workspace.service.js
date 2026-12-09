import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { audit } from './audit.service.js';
import { getCategories } from './categories.service.js';
import { httpsLink,parse,text,uuid } from '../utils/validation.js';
import { forbidden,missing } from '../utils/http-error.js';
import { pagination,pageSize } from '../utils/pagination.js';

const optionalId=z.union([uuid,z.literal('')]).default('');
const input=z.object({q:text(100).default(''),categoryId:optionalId,branchId:optionalId,warehouseId:optionalId,
  sale:z.enum(['','active','stopped','unlinked']).default(''),stock:z.enum(['','available','out']).default('')});

export async function productWorkspace(db,actor,query) {
  if (actor.roleCode!=='ADMIN') throw forbidden();
  const filter=parse(input,query);
  const {q,categoryId,branchId,warehouseId,sale,stock}=filter;
  const page=pagination(query);
  const search='%'+q+'%';
  const [branches,categories,rows]=await Promise.all([
    db.branch.findMany({select:{id:true,name:true,warehouses:{select:{id:true,name:true},orderBy:{name:'asc'}}},orderBy:{name:'asc'}}),
    getCategories(db,{kind:'PRODUCT'}),
    db.$queryRaw`
      WITH totals AS (
        SELECT b.skuId, SUM(b.onHand) AS onHand, SUM(b.onHand-b.held-b.quarantined) AS available
        FROM StockBalance b JOIN Warehouse w ON w.id=b.warehouseId
        WHERE 1=1
        ${branchId?Prisma.sql`AND w.branchId=${branchId}`:Prisma.empty}
        ${warehouseId?Prisma.sql`AND b.warehouseId=${warehouseId}`:Prisma.empty}
        GROUP BY b.skuId
      ), products AS (
        SELECT s.id AS skuId,c.id AS contentId,s.code,s.barcode,COALESCE(c.title,s.name) AS name,
          s.baseUnit,s.active,c.status,c.categoryId,c.coverId,s.imageReference,c.updatedAt
        FROM InventorySku s LEFT JOIN Content c ON c.id=s.contentId
        UNION ALL
        SELECT NULL,c.id,c.code,NULL,c.title,NULL,NULL,c.status,c.categoryId,c.coverId,NULL,c.updatedAt
        FROM Content c LEFT JOIN InventorySku s ON s.contentId=c.id
        WHERE c.kind='PRODUCT' AND s.id IS NULL
      )
      SELECT p.*,k.name AS categoryName,cost.baseCost,t.skuId AS stockedSkuId,
        COALESCE(t.onHand,0) AS onHand,COALESCE(t.available,0) AS available
      FROM products p LEFT JOIN totals t ON t.skuId=p.skuId LEFT JOIN Category k ON k.id=p.categoryId
      LEFT JOIN SkuStandardCost cost ON cost.skuId=p.skuId
      WHERE 1=1
      ${warehouseId?Prisma.sql`AND t.skuId IS NOT NULL`:Prisma.empty}
      ${q?Prisma.sql`AND (p.name LIKE ${search} OR p.code LIKE ${search} OR p.barcode LIKE ${search})`:Prisma.empty}
      ${categoryId?Prisma.sql`AND p.categoryId=${categoryId}`:Prisma.empty}
      ${sale==='active'?Prisma.sql`AND p.active=1`:sale==='stopped'?Prisma.sql`AND p.active=0`:sale==='unlinked'?Prisma.sql`AND p.skuId IS NULL`:Prisma.empty}
      ${stock==='available'?Prisma.sql`AND t.available>0`:stock==='out'?Prisma.sql`AND t.skuId IS NOT NULL AND t.available<=0`:Prisma.empty}
      ORDER BY p.name,p.code,p.contentId,p.skuId LIMIT ${page.take} OFFSET ${page.skip}`
  ]);
  if (branchId&&!branches.some(branch=>branch.id===branchId)) throw missing();
  if (warehouseId&&!branches.some(branch=>branch.warehouses.some(warehouse=>warehouse.id===warehouseId))) throw missing();
  const items=rows.slice(0,pageSize).map(row=>({...row,active:row.active===null?null:Boolean(row.active),
    image:row.coverId?'/media/'+row.coverId:httpsLink.safeParse(row.imageReference).data}));
  return {items,branches,categories,filter,page:page.page,hasNext:rows.length>pageSize};
}

export async function setSkuSaleStatus(db,actor,id,body) {
  if (actor.roleCode!=='ADMIN') throw forbidden();
  const skuId=parse(uuid,id);
  const {active}=parse(z.object({active:z.enum(['0','1']).transform(value=>value==='1')}),body);
  await db.$transaction(async tx=>{
    const before=await tx.inventorySku.findUnique({where:{id:skuId},select:{active:true}});
    if (!before) throw missing();
    const changed=await tx.inventorySku.updateMany({where:{id:skuId,active:!active},data:{active}});
    if (changed.count) await audit(tx,actor,'NPP_SKU_SALE_STATUS',skuId,{before:!active,after:active});
  });
}
