import { createHash } from 'node:crypto';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { audit } from './audit.service.js';
import { columns,rowIssue } from './catalog-workbook.js';
import { catalogCode } from '../utils/catalog-input.js';
import { forbidden,HttpError } from '../utils/http-error.js';
import { orderUnits } from '../utils/order-units.js';
import { slugify } from '../utils/slug.js';
import { parse,uuid } from '../utils/validation.js';

const productKind='PRODUCT';
const sharedFields=['name','categoryCode','categoryName','baseUnit','barcode','brand','supplier','imageReference'];
const attributes=['barcode','brand','supplier','imageReference'];
const fingerprint=value=>createHash('sha256').update(JSON.stringify(value,(_key,entry)=>{
  if (!entry||typeof entry!=='object'||Array.isArray(entry)) return entry;
  return Object.fromEntries(Object.keys(entry).sort().map(key=>[key,entry[key]]));
})).digest('hex');
const stableSlug=(name,key)=>(slugify(name).slice(0,130)||'san-pham')+'-'+fingerprint(key).slice(0,14);
const normalizedName=value=>value.normalize('NFC').trim().replace(/\s+/gu,' ');
const displayRows=rows=>rows.slice(0,20).join(', ')+(rows.length>20?' và '+(rows.length-20)+' dòng đã đánh dấu':'');
const unitSchema=z.enum(Object.keys(orderUnits));
const mappingsSchema=z.object({
  categories:z.record(z.string().max(180),z.object({id:z.union([uuid,z.literal('')]).optional(),
    code:z.union([catalogCode(80),z.literal('')]).optional()})).default({}),
  units:z.record(z.string().max(80),unitSchema).default({})
});

export function readCatalogMapping(raw) {
  if (!raw) return {categories:{},units:{}};
  let input;
  try { input=JSON.parse(raw); } catch { throw new HttpError(400,'Lựa chọn ghép danh mục không hợp lệ.'); }
  return parse(mappingsSchema,input);
}

function groupRows(file,issues) {
  const groups=new Map();
  for (const {row,values} of file.rows) {
    if (!values.sku) continue;
    if (!groups.has(values.sku)) groups.set(values.sku,[]);
    groups.get(values.sku).push({row,values});
  }
  return [...groups].map(([sku,rows])=>{
    const values={};
    const source={};
    const packs=new Map();
    const hints=new Set();
    for (const field of sharedFields) {
      const supplied=rows.filter(row=>row.values[field]);
      if (!supplied.length) continue;
      const [first]=supplied;
      values[field]=first.values[field];
      source[field]=first.row;
      if (supplied.some(row=>row.values[field]!==values[field])) {
        const lines=displayRows(supplied.map(item=>item.row));
        for (const row of supplied) issues.push(rowIssue(row.row,sku,columns[field],
          'Giá trị mâu thuẫn trong nhóm SKU ở dòng '+lines+'. Giữ một giá trị cho cả nhóm.'));
      }
    }
    for (const {row,values:fields} of rows) {
      const {packUnit,factor,unitHint}=fields;
      if (unitHint) hints.add(unitHint);
      if (Boolean(packUnit)!==Boolean(factor)) {
        issues.push(rowIssue(row,sku,columns[packUnit?'factor':'packUnit'],'Điền đủ đơn vị đóng gói và hệ số hoặc để trống cả hai.'));
      }
      if (!packUnit||!factor) continue;
      const earlier=packs.get(packUnit);
      if (earlier) issues.push(rowIssue(row,sku,columns.packUnit,
        'Quy cách bị lặp với dòng '+earlier.row+'. Gộp thành một dòng cho mỗi đơn vị.'));
      else packs.set(packUnit,{unit:packUnit,factor:new Prisma.Decimal(factor).toString(),row});
    }
    return {sku,rows:rows.map(row=>row.row),values,source,packs:[...packs.values()],hints:[...hints]};
  });
}

const contentFields={id:true,code:true,title:true,categoryId:true,updatedAt:true,orderUnit:true,status:true};
const skuFields={id:true,code:true,name:true,baseUnit:true,contentId:true,active:true,barcode:true,brand:true,supplier:true,imageReference:true,
  units:{orderBy:{unit:'asc'},select:{unit:true,factor:true}},content:{select:{code:true,kind:true}},
  _count:{select:{orderLines:true,stockBalances:true,stockMovements:true}}};
const categoryFields={id:true,code:true,name:true,slug:true,status:true};

function categoryRequests(groups) {
  const requests=new Map();
  for (const group of groups) {
    const {categoryCode,categoryName}=group.values;
    const key=categoryCode?'code:'+categoryCode:categoryName?'name:'+categoryName:'sku:'+group.sku;
    group.categoryKey=key;
    if (!requests.has(key)) requests.set(key,{key,code:categoryCode,name:categoryName,groups:[]});
    requests.get(key).groups.push(group);
  }
  return [...requests.values()];
}

function categoryPlan(requests,choices,mapping,existingBySku,issues) {
  const byCode=new Map(choices.filter(category=>category.code).map(category=>[category.code,category]));
  const byId=new Map(choices.map(category=>[category.id,category]));
  const mutations=new Map();
  const claimed=new Map();
  const needsCategory=[];
  const mismatches=[];
  const categoryBySku=new Map();
  for (const request of requests) {
    const provided=mapping.categories[request.key];
    const group=request.groups[0];
    const sourceRow=group.source.categoryCode??group.source.categoryName??group.rows[0];
    const note=(column,message)=>issues.push(rowIssue(sourceRow,group.sku,columns[column],message));
    const suppliedNames=request.groups.filter(entry=>entry.values.categoryName);
    const name=suppliedNames[0]?.values.categoryName;
    const conflictingNames=suppliedNames.some(entry=>entry.values.categoryName!==name);
    if (conflictingNames) {
      const rows=displayRows(suppliedNames.map(entry=>entry.source.categoryName));
      for (const entry of suppliedNames) issues.push(rowIssue(entry.source.categoryName,entry.sku,columns.categoryName,
        'Mã danh mục có nhiều tên ở dòng '+rows+'. Thống nhất một tên.'));
    }
    const code=provided?.code||request.code;
    const matched=code?byCode.get(code):null;
    const selected=provided?.id?byId.get(provided.id):null;
    if (provided?.id&&!selected) note('categoryCode','Danh mục đã chọn không còn khả dụng. Hãy chọn lại.');
    if (selected&&((matched&&matched.id!==selected.id)||(code&&selected.code&&selected.code!==code))) {
      note('categoryCode','Danh mục đã chọn không khớp mã. Chọn danh mục đúng hoặc sửa mã ghép.');
    }
    const implicit=!code&&!name&&!provided?.id?byId.get(existingBySku.get(group.sku)?.categoryId):null;
    const current=selected??matched??implicit;
    if (!current&&(!code||!name)) {
      note('categoryCode','Chọn danh mục có sẵn hoặc điền cả mã và tên danh mục để tạo mới.');
    }
    if ((!matched&&!implicit)||provided?.id||provided?.code) {
      needsCategory.push({key:request.key,name,code:request.code,existingId:provided?.id??'',overrideCode:provided?.code??'',
        rows:request.groups.flatMap(item=>item.rows)});
    }
    if (!current&&(!code||!name)) continue;
    const identity=current?.id??'new:'+code;
    const owner=code?claimed.get(code):null;
    if (owner&&owner!==identity) note('categoryCode','Mã đang được ghép vào nhiều danh mục. Chọn cùng một danh mục.');
    if (code) claimed.set(code,identity);
    const previous=mutations.get(identity);
    const effectiveCode=current?.code||code;
    if (previous?.code&&effectiveCode&&previous.code!==effectiveCode) {
      note('categoryCode','Một danh mục được gán nhiều mã. Chỉ giữ một mã.');
    }
    if (!current&&previous&&previous.name!==name) {
      note('categoryName','Các nhóm ghép cùng mã vào danh mục mới phải dùng một tên.');
    }
    if (!previous||(!previous.code&&effectiveCode)) mutations.set(identity,{
      id:current?.id??null,code:effectiveCode??null,name:current?.name??name,status:current?.status??'DRAFT',
      slug:current?.slug??stableSlug(name,'category:'+code),
      action:!current?'create':!current.code&&effectiveCode?'update':'unchanged'
    });
    if (current&&name&&normalizedName(current.name)!==name) mismatches.push({
      code:effectiveCode??'—',name,existing:current.name,rows:request.groups.flatMap(item=>item.rows)
    });
    for (const entry of request.groups) categoryBySku.set(entry.sku,identity);
  }
  return {categories:[...mutations.entries()],categoryBySku,needsCategory,mismatches};
}

function productPlan(group,sku,content,categoryKey,mapping,issues) {
  const {values,source}=group;
  const note=(field,message,row=source[field]??group.rows[0])=>issues.push(rowIssue(row,group.sku,columns[field],message));
  if (sku?.contentId&&(sku.contentId!==content?.id||sku.content?.kind!==productKind)) {
    note('sku','SKU đang liên kết với nội dung khác. Kiểm tra lại liên kết trước khi nhập.');
  }
  const name=values.name??content?.title??sku?.name;
  if (!name) note('name','Nhập tên cho sản phẩm mới.');
  const manualUnit=mapping.units[group.sku];
  const baseUnit=values.baseUnit??sku?.baseUnit??manualUnit;
  if (!baseUnit) note('baseUnit','Chọn đơn vị cơ sở. Đơn vị tính từ file cũ chỉ là gợi ý.');
  const currentUnits=new Map((sku?.units??[]).map(entry=>[entry.unit,entry.factor.toString()]));
  const changingBase=Boolean(sku&&baseUnit&&sku.baseUnit!==baseUnit);
  const hasTransactions=Boolean(sku&&Object.values(sku._count).some(Boolean));
  if (changingBase&&hasTransactions) note('baseUnit','SKU đã có đơn hàng hoặc chứng từ kho. Giữ đơn vị cơ sở hiện tại.');
  if (changingBase&&[...currentUnits.keys()].some(unit=>unit!==sku.baseUnit&&unit!==baseUnit&&!group.packs.some(pack=>pack.unit===unit))) {
    note('baseUnit','Khi đổi đơn vị cơ sở, khai báo lại hệ số cho mọi quy cách còn dùng.');
  }
  if ((!sku||changingBase)&&content?.orderUnit&&baseUnit&&content.orderUnit!==baseUnit&&
    !group.packs.some(pack=>pack.unit===content.orderUnit)) {
    note('baseUnit','Khai báo quy cách cho đơn vị đang bán trên website ('+orderUnits[content.orderUnit]+').');
  }
  for (const pack of group.packs) {
    if (pack.unit===baseUnit) note('packUnit','Đơn vị đóng gói phải khác đơn vị cơ sở.',pack.row);
    // New conversions may be added without changing quantities on historical documents.
    if (hasTransactions&&currentUnits.has(pack.unit)&&currentUnits.get(pack.unit)!==pack.factor) {
      note('factor','SKU đã có giao dịch. Giữ hệ số hiện tại của quy cách này.',pack.row);
    }
  }
  const packs=group.packs.map(pack=>({...pack,
    action:!currentUnits.has(pack.unit)?'create':currentUnits.get(pack.unit)!==pack.factor?'update':'unchanged'}));
  const skuChanges={};
  for (const field of attributes) if (values[field]&&values[field]!==sku?.[field]) skuChanges[field]=values[field];
  if (values.name&&values.name!==sku?.name) skuChanges.name=values.name;
  if (changingBase) skuChanges.baseUnit=baseUnit;
  return {...group,name,baseUnit,categoryKey,inventory:sku,content,skuChanges,packs,changingBase,
    createSlug:name&&!content?stableSlug(name,'product:'+group.sku):null,
    action:!sku||!content?'create':!sku.contentId||Object.keys(skuChanges).length||values.name&&values.name!==content.title||
      packs.some(pack=>pack.action!=='unchanged')?'update':'unchanged'};
}

export async function previewCatalog(db,actor,file,mapping={categories:{},units:{}}) {
  if (actor.roleCode!=='ADMIN') throw forbidden();
  const issues=[...file.issues];
  const groups=groupRows(file,issues);
  if (!file.rows.length) issues.push(rowIssue(2,'',columns.sku,'Nhập ít nhất một dòng sản phẩm bên dưới tiêu đề.'));
  const codes=groups.map(group=>group.sku);
  const [choices,contents,skus]=await Promise.all([
    db.category.findMany({where:{kind:productKind},select:categoryFields,orderBy:[{name:'asc'},{id:'asc'}]}),
    db.content.findMany({where:{kind:productKind,code:{in:codes}},select:contentFields,orderBy:{code:'asc'}}),
    db.inventorySku.findMany({where:{code:{in:codes}},select:skuFields,orderBy:{code:'asc'}})
  ]);
  const contentsBySku=new Map(contents.map(content=>[content.code.toUpperCase(),content]));
  const skusByCode=new Map(skus.map(sku=>[sku.code.toUpperCase(),sku]));
  const {categories,categoryBySku,needsCategory,mismatches}=categoryPlan(categoryRequests(groups),choices,mapping,contentsBySku,issues);
  const categoriesByKey=new Map(categories);
  const products=groups.map(group=>{
    const categoryKey=categoryBySku.get(group.sku);
    const row=productPlan(group,skusByCode.get(group.sku),contentsBySku.get(group.sku),categoryKey,mapping,issues);
    row.category=categoriesByKey.get(categoryKey)?.name;
    if (row.action==='unchanged'&&row.content.categoryId!==categoriesByKey.get(categoryKey)?.id) row.action='update';
    return row;
  });
  const newCategories=categories.map(([,row])=>row).filter(category=>category.action==='create');
  const [reservedCategorySlugs,reservedProductSlugs]=await Promise.all([
    db.category.findMany({where:{slug:{in:newCategories.map(category=>category.slug)}},select:{slug:true}}),
    db.content.findMany({where:{slug:{in:products.map(product=>product.createSlug).filter(Boolean)}},select:{slug:true}})
  ]);
  const occupiedCategorySlugs=new Set(reservedCategorySlugs.map(row=>row.slug));
  const occupiedProductSlugs=new Set(reservedProductSlugs.map(row=>row.slug));
  for (const product of products) {
    if (occupiedProductSlugs.has(product.createSlug)) issues.push(rowIssue(product.rows[0],product.sku,columns.sku,
      'Đường dẫn của sản phẩm đã được sử dụng. Kiểm tra nội dung có sẵn hoặc sửa tên trong tệp.'));
    if (occupiedCategorySlugs.has(categoriesByKey.get(product.categoryKey)?.slug)&&
      categoriesByKey.get(product.categoryKey)?.action==='create') {
      issues.push(rowIssue(product.rows[0],product.sku,columns.categoryCode,
        'Đường dẫn của danh mục đã được sử dụng. Chọn danh mục hiện có hoặc sửa mã hoặc tên.'));
    }
  }
  const counts=rows=>Object.fromEntries(['create','update','unchanged'].map(action=>[action,rows.filter(row=>row.action===action).length]));
  const summary={source:file.rows.length,products:counts(products),categories:counts(categories.map(([,row])=>row)),
    packs:counts(products.flatMap(product=>product.packs))};
  const relatedCategories=choices.filter(category=>categoriesByKey.has(category.id));
  const digest=fingerprint({file,mapping,contents,skus,relatedCategories,categories,products,issues,mismatches});
  return {products,categories,summary,issues,choices,mismatches,needsCategory,digest,mapping};
}

export async function importCatalog(db,actor,file,mapping,digest,acceptMismatches,publish=true) {
  if (actor.roleCode!=='ADMIN') throw forbidden();
  return db.$transaction(async tx=>{
    const plan=await previewCatalog(tx,actor,file,mapping);
    if (plan.digest!==digest) throw new HttpError(409,'Dữ liệu liên quan đã đổi. Hãy cập nhật bản xem trước.');
    if (plan.issues.length) throw new HttpError(400,'Sửa hết lỗi trước khi nhập.');
    if (plan.mismatches.length&&!acceptMismatches) throw new HttpError(400,'Xác nhận dùng tên danh mục hiện có trước khi nhập.');
    const status=publish?'PUBLISHED':'DRAFT';
    const summary={...plan.summary,published:publish?plan.products.length:0};
    const categoryIds=new Map();
    for (const [key,category] of plan.categories) {
      const {id,code,name,slug,action}=category;
      let categoryId=id;
      if (action==='create') categoryId=(await tx.category.create({data:{kind:productKind,code,name,slug,status}})).id;
      else if (action==='update'||publish&&category.status!=='PUBLISHED') {
        await tx.category.update({where:{id},data:{code,...(publish?{status}:{})}});
      }
      categoryIds.set(key,categoryId);
    }
    for (const product of plan.products) {
      const {inventory:sku,content,name,baseUnit,values,categoryKey,skuChanges,packs,changingBase}=product;
      const categoryId=categoryIds.get(categoryKey);
      const contentRow=content??await tx.content.create({data:{kind:productKind,code:product.sku,
        title:name,slug:product.createSlug,summary:'',body:'',categoryId,orderUnit:baseUnit,status}});
      if (content&&(categoryId!==content.categoryId||values.name&&values.name!==content.title||publish&&content.status!==status)) {
        await tx.content.update({where:{id:content.id},data:{categoryId,...(values.name?{title:values.name}:{}),...(publish?{status}:{})}});
      }
      let inventoryId=sku?.id;
      if (!sku) {
        const created=await tx.inventorySku.create({data:{code:product.sku,name,baseUnit,contentId:contentRow.id,...skuChanges,
          units:{create:{unit:baseUnit,factor:1}}}});
        inventoryId=created.id;
      } else {
        const changes={...skuChanges,...(!sku.contentId?{contentId:contentRow.id}:{})};
        if (Object.keys(changes).length) await tx.inventorySku.update({where:{id:sku.id},data:changes});
        if (changingBase) {
          // A cost per old base unit cannot be carried into a different base unit.
          await tx.skuStandardCost.deleteMany({where:{skuId:inventoryId}});
          if (!packs.some(pack=>pack.unit===sku.baseUnit)) {
            await tx.inventorySkuUnit.deleteMany({where:{skuId:sku.id,unit:sku.baseUnit}});
          }
          await tx.inventorySkuUnit.upsert({where:{skuId_unit:{skuId:sku.id,unit:baseUnit}},
            create:{skuId:sku.id,unit:baseUnit,factor:1},update:{factor:1}});
        }
      }
      for (const pack of packs) {
        if (pack.action==='unchanged') continue;
        await tx.inventorySkuUnit.upsert({where:{skuId_unit:{skuId:inventoryId,unit:pack.unit}},
          create:{skuId:inventoryId,unit:pack.unit,factor:pack.factor},update:{factor:pack.factor}});
      }
    }
    await audit(tx,actor,'NPP_CATALOG_IMPORT',digest,{format:file.format,summary});
    return summary;
  },{isolationLevel:'Serializable',timeout:60_000,maxWait:10_000});
}
