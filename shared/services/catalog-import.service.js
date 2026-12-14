import { createHash,randomUUID } from 'node:crypto';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { audit } from './audit.service.js';
import { recordReceiptMovement } from './stock.service.js';
import { columns,groupPriceColumns,productContentColumns,rowIssue } from './catalog-workbook.js';
import { catalogCode } from '../utils/catalog-input.js';
import { forbidden,HttpError } from '../utils/http-error.js';
import { orderUnits } from '../utils/order-units.js';
import { slugify } from '../utils/slug.js';
import { parse,uuid } from '../utils/validation.js';

const productKind='PRODUCT';
const attributes=['barcode','brand','supplier','imageReference','active'];
const contentAttributes=Object.keys(productContentColumns).filter(field=>!['gallery','status'].includes(field));
const priceFields=Object.keys(groupPriceColumns);
const sharedFields=['name','categoryCode','categoryName','baseUnit','baseCost',...attributes,
  'contentId',...Object.keys(productContentColumns),...priceFields];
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
    const key=values.sku||(values.contentId?'unassigned:'+values.contentId:null);
    if (!key) continue;
    if (!groups.has(key)) groups.set(key,[]);
    groups.get(key).push({row,values});
  }
  return [...groups].map(([sku,rows])=>{
    const values={};
    const source={};
    const packs=new Map();
    const hints=new Set();
    for (const field of sharedFields) {
      const supplied=rows.filter(row=>Object.hasOwn(row.values,field));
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
    return {sku,missingSku:!rows[0].values.sku,rows:rows.map(row=>row.row),values,source,packs:[...packs.values()],hints:[...hints]};
  });
}

const contentFields={id:true,code:true,title:true,categoryId:true,updatedAt:true,status:true,groupPrices:true,
  gallery:{select:{id:true},orderBy:{id:'asc'}},...Object.fromEntries(contentAttributes.map(field=>[field,true]))};
const skuFields={id:true,code:true,name:true,baseUnit:true,contentId:true,active:true,barcode:true,brand:true,supplier:true,imageReference:true,
  units:{orderBy:{unit:'asc'},select:{unit:true,factor:true}},content:{select:{code:true,kind:true}},
  standardCost:{select:{baseCost:true}},
  _count:{select:{orderLines:true,stockBalances:true,stockMovements:true}}};
const categoryFields={id:true,code:true,name:true,slug:true,status:true};

export async function exportCatalogRows(db,actor) {
  if (actor.roleCode!=='ADMIN') throw forbidden();
  const contentRows=await db.content.findMany({where:{kind:productKind},orderBy:[{code:'asc'},{id:'asc'}],
    select:{...contentFields,category:{select:categoryFields},inventorySku:{select:{
      baseUnit:true,active:true,barcode:true,brand:true,supplier:true,imageReference:true,
      units:skuFields.units,standardCost:skuFields.standardCost
    }}}});
  return contentRows.flatMap(content=>{
    const sku=content.inventorySku;
    const row={contentId:content.id,sku:content.code,name:content.title,baseUnit:sku?.baseUnit,
      categoryCode:content.category?.code,categoryName:content.category?.name,status:content.status,
      baseCost:sku?.standardCost?.baseCost.toString(),gallery:content.gallery.map(photo=>photo.id).join(', ')};
    if (sku) {
      for (const field of attributes) row[field]=sku[field];
      row.active=sku.active?'Đang bán':'Ngừng bán';
    }
    for (const field of contentAttributes) row[field]=content[field];
    row.publicSaleRestricted=content.publicSaleRestricted?'Có':'Không';
    for (const field of priceFields) row[field]=content.groupPrices?.[field.slice(6)];
    const packs=sku?.units.filter(unit=>unit.unit!==sku.baseUnit)??[];
    return packs.length?packs.map((pack,index)=>({...(index===0?row:{sku:row.sku}),packUnit:pack.unit,factor:pack.factor.toString()})):[row];
  });
}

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

function categoryPlan(requests,choices,mapping,existingBySku,skusByCode,issues) {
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
    const existingCategories=new Set(request.groups.map(entry=>existingBySku.get(entry.sku)?.categoryId));
    const existingCategory=existingCategories.size===1?byId.get(existingCategories.values().next().value):null;
    const implicit=!code&&!provided?.id&&existingCategory&&(!name||normalizedName(existingCategory.name)===name)?existingCategory:null;
    const current=selected??matched??implicit;
    if (!current&&!code&&!name&&!provided?.id&&(existingBySku.has(group.sku)||skusByCode.has(group.sku))) continue;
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

function productPlan(group,sku,content,categoryKey,mapping,issues,updateOnly) {
  const {values,source}=group;
  const note=(field,message,row=source[field]??group.rows[0])=>issues.push(rowIssue(row,group.sku,columns[field],message));
  if (sku?.contentId&&(sku.contentId!==content?.id||sku.content?.kind!==productKind)) {
    note('sku','SKU đang liên kết với nội dung khác. Kiểm tra lại liên kết trước khi nhập.');
  }
  if (updateOnly&&(!values.contentId||values.contentId!==content?.id||
      content.code!==null&&content.code.toUpperCase()!==group.sku||content.code===null&&sku&&sku.contentId!==content.id)) {
    note('contentId','Mã sản phẩm gốc và SKU không khớp. Giữ nguyên hai cột theo file xuất.');
  }
  const name=values.name??content?.title??sku?.name;
  if (!name) note('name','Nhập tên cho sản phẩm mới.');
  const manualUnit=mapping.units[group.sku];
  const baseUnit=values.baseUnit??sku?.baseUnit??manualUnit;
  const websiteOnly=updateOnly&&content&&!sku&&!baseUnit&&!group.packs.length&&
    !['baseCost',...attributes].some(field=>Object.hasOwn(values,field));
  if (group.missingSku&&!websiteOnly) note('sku','Nhập SKU trước khi thêm thông tin kho cho sản phẩm.');
  if (!baseUnit&&!websiteOnly) note('baseUnit','Chọn đơn vị cơ sở. Đơn vị tính từ file cũ chỉ là gợi ý.');
  const currentUnits=new Map((sku?.units??[]).map(entry=>[entry.unit,entry.factor.toString()]));
  const changingBase=Boolean(sku&&baseUnit&&sku.baseUnit!==baseUnit);
  const hasTransactions=Boolean(sku&&Object.values(sku._count).some(Boolean));
  if (changingBase&&hasTransactions) note('baseUnit','SKU đã có đơn hàng hoặc chứng từ kho. Giữ đơn vị cơ sở hiện tại.');
  if (changingBase&&[...currentUnits.keys()].some(unit=>unit!==sku.baseUnit&&unit!==baseUnit&&!group.packs.some(pack=>pack.unit===unit))) {
    note('baseUnit','Khi đổi đơn vị cơ sở, khai báo lại hệ số cho mọi quy cách còn dùng.');
  }
  const orderUnit=values.orderUnit??content?.orderUnit??(!content?baseUnit:null);
  const existingConversion=currentUnits.has(orderUnit)&&(!changingBase||orderUnit!==sku.baseUnit);
  if (baseUnit && orderUnit && orderUnit!==baseUnit && !existingConversion && !group.packs.some(pack=>pack.unit===orderUnit)) {
    note(values.orderUnit?'orderUnit':'baseUnit','Khai báo quy cách cho đơn vị đang bán trên website ('+orderUnits[orderUnit]+').');
  }
  if ((values.minOrderQty??content?.minOrderQty)&&!orderUnit) note('orderUnit','Chọn đơn vị bán để khai báo số lượng tối thiểu.');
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
  for (const field of attributes) if (Object.hasOwn(values,field)&&values[field]!==sku?.[field]) skuChanges[field]=values[field];
  if (values.name&&values.name!==sku?.name) skuChanges.name=values.name;
  if (changingBase) skuChanges.baseUnit=baseUnit;
  const contentChanges={};
  if (updateOnly&&!group.missingSku&&content?.id===values.contentId&&content?.code===null&&!sku) contentChanges.code=group.sku;
  for (const field of contentAttributes) if (Object.hasOwn(values,field)&&values[field]!==content?.[field]) contentChanges[field]=values[field];
  if (values.name&&values.name!==content?.title) contentChanges.title=values.name;
  if (values.status&&values.status!==content?.status) contentChanges.status=values.status;
  const groupPrices={...content?.groupPrices};
  for (const key of priceFields.filter(key=>Object.hasOwn(values,key))) groupPrices[key.slice(6)]=values[key];
  if (priceFields.some(key=>Object.hasOwn(values,key)&&values[key]!==content?.groupPrices?.[key.slice(6)])) {
    contentChanges.groupPrices=groupPrices;
  }
  const galleryIds=values.gallery?.split(',').sort();
  const gallery=galleryIds&&galleryIds.join(',')!==(content?.gallery??[]).map(photo=>photo.id).join(',')
    ?galleryIds:undefined;
  const baseCost=values.baseCost===undefined?undefined:new Prisma.Decimal(values.baseCost).toString();
  return {...group,name,baseUnit,categoryKey,inventory:sku,content,skuChanges,contentChanges,packs,changingBase,gallery,baseCost,websiteOnly,
    targetSlug:contentChanges.slug??(name&&!content?stableSlug(name,'product:'+group.sku):null),
    action:!content||!sku&&!websiteOnly?'create':sku&&!sku.contentId||Object.keys(skuChanges).length||Object.keys(contentChanges).length||gallery||
      baseCost!==undefined&&baseCost!==sku.standardCost?.baseCost.toString()||
      packs.some(pack=>pack.action!=='unchanged')?'update':'unchanged'};
}

async function planOpeningStock(db,file,products,issues) {
  const rows=file.rows.filter(({values})=>values.sku&&(values.openingQuantity||values.warehouseCode||values.branchCode));
  if (!rows.length) return [];
  const codes=[...new Set(rows.map(({values})=>values.warehouseCode).filter(Boolean))];
  const warehouses=await db.warehouse.findMany({where:{code:{in:codes}},orderBy:{id:'asc'},
    select:{id:true,code:true,name:true,branch:{select:{code:true,name:true}}}});
  const bySku=new Map(products.map(product=>[product.sku,product]));
  const seen=new Set();
  const lines=[];
  for (const {row,values} of rows) {
    const {sku,openingQuantity,warehouseCode,branchCode}=values;
    const note=(key,message)=>issues.push(rowIssue(row,sku,columns[key],message));
    if (!openingQuantity||!warehouseCode) {
      note(openingQuantity?'warehouseCode':'openingQuantity','Điền cả số lượng tồn đầu kỳ và mã kho.');
      continue;
    }
    const matches=warehouses.filter(warehouse=>warehouse.code.toUpperCase()===warehouseCode&&
      (!branchCode||warehouse.branch.code.toUpperCase()===branchCode));
    if (matches.length!==1) {
      note('warehouseCode',matches.length?'Mã kho bị trùng. Điền thêm mã chi nhánh.':'Không tìm thấy kho theo mã đã nhập.');
      continue;
    }
    const [warehouse]=matches;
    const product=bySku.get(sku);
    if ((product.values.active??product.inventory?.active??true)===false) {
      note('openingQuantity','Chỉ ghi tồn đầu kỳ cho SKU đang hoạt động.');
      continue;
    }
    const key=warehouse.id+'|'+sku;
    if (seen.has(key)) {
      note('openingQuantity','Mỗi SKU chỉ ghi số lượng một lần ở cùng kho. Gộp số lượng vào một dòng.');
      continue;
    }
    seen.add(key);
    lines.push({row,sku,skuId:product.inventory?.id,warehouse,quantity:new Prisma.Decimal(openingQuantity).toString(),
      unit:product.baseUnit});
  }
  const keys=lines.filter(line=>line.skuId).map(({warehouse,skuId})=>({warehouseId:warehouse.id,skuId}));
  const balances=keys.length?await db.stockBalance.findMany({where:{OR:keys},select:{warehouseId:true,skuId:true}}):[];
  const existing=new Set(balances.map(balance=>balance.warehouseId+'|'+balance.skuId));
  for (const line of lines) {
    if (existing.has(line.warehouse.id+'|'+line.skuId)) issues.push(rowIssue(line.row,line.sku,columns.openingQuantity,
      'SKU đã có số dư ở kho này. Dùng Nhập kho để cộng thêm hàng.'));
  }
  return lines;
}

async function recordOpeningStock(tx,actor,lines,ids) {
  const byWarehouse=new Map();
  for (const line of lines) {
    const warehouseId=line.warehouse.id;
    if (!byWarehouse.has(warehouseId)) byWarehouse.set(warehouseId,[]);
    byWarehouse.get(warehouseId).push({skuId:ids.get(line.sku),quantity:line.quantity});
  }
  for (const [warehouseId,items] of byWarehouse) {
    const reason='Tồn đầu kỳ từ tệp nhập sản phẩm Excel';
    const receipt=await tx.stockReceipt.create({data:{requestKey:randomUUID(),fingerprint:fingerprint({warehouseId,items,reason}),
      warehouseId,type:'OPENING',reason,actorId:actor.id}});
    for (const item of items) await recordReceiptMovement(tx,actor,{
      ...item,warehouseId,type:'OPENING',reason,receiptId:receipt.id
    });
  }
}

export async function previewCatalog(db,actor,file,mapping={categories:{},units:{}}) {
  if (actor.roleCode!=='ADMIN') throw forbidden();
  const issues=[...file.issues];
  const groups=groupRows(file,issues);
  const updateOnly=file.recognized.includes(columns.contentId);
  if (!file.rows.length) issues.push(rowIssue(2,'',columns.sku,'Nhập ít nhất một dòng sản phẩm bên dưới tiêu đề.'));
  const codes=groups.map(group=>group.sku);
  const originalIds=updateOnly?groups.map(group=>group.values.contentId).filter(Boolean):[];
  const [choices,contents,skus]=await Promise.all([
    db.category.findMany({where:{kind:productKind},select:categoryFields,orderBy:[{name:'asc'},{id:'asc'}]}),
    db.content.findMany({where:{kind:productKind,OR:[{code:{in:codes}},{id:{in:originalIds}}]},
      select:contentFields,orderBy:{id:'asc'}}),
    db.inventorySku.findMany({where:{code:{in:codes}},select:skuFields,orderBy:{code:'asc'}})
  ]);
  const contentsBySku=new Map(contents.filter(content=>content.code).map(content=>[content.code.toUpperCase(),content]));
  const contentsById=new Map(contents.map(content=>[content.id,content]));
  const usedIds=new Set();
  if (updateOnly) for (const group of groups) {
    const id=group.values.contentId;
    if (!id) continue;
    if (usedIds.has(id)) issues.push(rowIssue(group.rows[0],group.sku,columns.contentId,'Mã sản phẩm gốc đang được gán cho nhiều SKU.'));
    usedIds.add(id);
    if (!contentsBySku.has(group.sku)) {
      const content=contentsById.get(id);
      if (content?.code===null) contentsBySku.set(group.sku,content);
    }
  }
  const skusByCode=new Map(skus.map(sku=>[sku.code.toUpperCase(),sku]));
  const {categories,categoryBySku,needsCategory,mismatches}=categoryPlan(
    categoryRequests(groups),choices,mapping,contentsBySku,skusByCode,issues);
  const categoriesByKey=new Map(categories);
  const products=groups.map(group=>{
    const categoryKey=categoryBySku.get(group.sku);
    const row=productPlan(group,skusByCode.get(group.sku),contentsBySku.get(group.sku),categoryKey,mapping,issues,updateOnly);
    row.category=categoriesByKey.get(categoryKey)?.name;
    if (row.action==='unchanged'&&row.content.categoryId!==(categoriesByKey.get(categoryKey)?.id??null)) row.action='update';
    return row;
  });
  const newCategories=categories.map(([,row])=>row).filter(category=>category.action==='create');
  const imageIds=new Set(products.flatMap(({values})=>[values.coverId,...(values.gallery?.split(',')??[])].filter(Boolean)));
  const [reservedCategorySlugs,reservedProductSlugs,media]=await Promise.all([
    db.category.findMany({where:{slug:{in:newCategories.map(category=>category.slug)}},select:{slug:true}}),
    db.content.findMany({where:{slug:{in:products.map(product=>product.targetSlug).filter(Boolean)}},select:{slug:true,id:true}}),
    imageIds.size?db.media.findMany({where:{id:{in:[...imageIds]}},select:{id:true}}):[]
  ]);
  const occupiedCategorySlugs=new Set(reservedCategorySlugs.map(row=>row.slug));
  const occupiedProductSlugs=new Map(reservedProductSlugs.map(row=>[row.slug,row.id]));
  const claimedSlugs=new Set();
  const availableImages=new Set(media.map(row=>row.id));
  for (const product of products) {
    const {targetSlug,source,values}=product;
    if (targetSlug) {
      const owner=occupiedProductSlugs.get(targetSlug);
      if ((owner&&owner!==product.content?.id)||claimedSlugs.has(targetSlug)) issues.push(rowIssue(
        source.slug??product.rows[0],product.sku,columns[values.slug?'slug':'sku'],
        'Đường dẫn của sản phẩm đã được sử dụng. Kiểm tra nội dung có sẵn hoặc sửa tên trong tệp.'));
      claimedSlugs.add(targetSlug);
    }
    for (const key of ['coverId','gallery']) {
      if (values[key]?.split(',').some(id=>!availableImages.has(id))) {
        issues.push(rowIssue(source[key],product.sku,columns[key],'Có mã ảnh không tồn tại trong Thư viện ảnh.'));
      }
    }
    if (occupiedCategorySlugs.has(categoriesByKey.get(product.categoryKey)?.slug)&&
      categoriesByKey.get(product.categoryKey)?.action==='create') {
      issues.push(rowIssue(product.rows[0],product.sku,columns.categoryCode,
        'Đường dẫn của danh mục đã được sử dụng. Chọn danh mục hiện có hoặc sửa mã hoặc tên.'));
    }
  }
  const counts=rows=>Object.fromEntries(['create','update','unchanged'].map(action=>[action,rows.filter(row=>row.action===action).length]));
  if (updateOnly) {
    for (const {row,values} of file.rows) if (values.openingQuantity||values.warehouseCode||values.branchCode) {
      issues.push(rowIssue(row,values.sku,columns.openingQuantity,'Dùng mẫu nhập mới để ghi tồn đầu kỳ. File cập nhật chi tiết không ghi nhận tồn.'));
    }
  }
  const openings=updateOnly?[]:await planOpeningStock(db,file,products,issues);
  const summary={source:file.rows.length,products:counts(products),categories:counts(categories.map(([,row])=>row)),
    packs:counts(products.flatMap(product=>product.packs)),openingLines:openings.length};
  const relatedCategories=choices.filter(category=>categoriesByKey.has(category.id));
  const digest=fingerprint({file,mapping,contents,skus,relatedCategories,categories,products,openings,issues,mismatches});
  return {products,categories,openings,summary,issues,choices,mismatches,needsCategory,digest,mapping,updateOnly};
}

export async function importCatalog(db,actor,file,mapping,digest,acceptMismatches,publish=true) {
  if (actor.roleCode!=='ADMIN') throw forbidden();
  return db.$transaction(async tx=>{
    const plan=await previewCatalog(tx,actor,file,mapping);
    if (plan.digest!==digest) throw new HttpError(409,'Dữ liệu liên quan đã đổi. Hãy cập nhật bản xem trước.');
    if (plan.issues.length) throw new HttpError(400,'Sửa hết lỗi trước khi nhập.');
    if (plan.mismatches.length&&!acceptMismatches) throw new HttpError(400,'Xác nhận dùng tên danh mục hiện có trước khi nhập.');
    const publishDefault=publish&&!plan.updateOnly;
    const status=publishDefault?'PUBLISHED':'DRAFT';
    const categoryPlans=new Map(plan.categories);
    const publishedProducts=plan.products.filter(product=>product.values.status
      ?product.values.status==='PUBLISHED'&&(!plan.updateOnly||product.content?.status!=='PUBLISHED'||
        product.content?.categoryId!==(categoryPlans.get(product.categoryKey)?.id??null))
      :publishDefault);
    const publishedCategories=new Set(publishedProducts.map(product=>product.categoryKey));
    const summary={...plan.summary,published:publishedProducts.length};
    const categoryIds=new Map();
    for (const [key,category] of plan.categories) {
      const {id,code,name,slug,action}=category;
      let categoryId=id;
      const categoryStatus=publishedCategories.has(key)?'PUBLISHED':'DRAFT';
      if (action==='create') categoryId=(await tx.category.create({data:{kind:productKind,code,name,slug,status:categoryStatus}})).id;
      else if (action==='update'||categoryStatus==='PUBLISHED'&&category.status!=='PUBLISHED') {
        await tx.category.update({where:{id},data:{code,...(categoryStatus==='PUBLISHED'?{status:categoryStatus}:{})}});
      }
      categoryIds.set(key,categoryId);
    }
    const inventoryIds=new Map();
    for (const product of plan.products) {
      const {inventory:sku,content,name,baseUnit,values,categoryKey,skuChanges,contentChanges,packs,changingBase,gallery,baseCost}=product;
      const categoryId=categoryIds.get(categoryKey)??null;
      const contentRow=content??await tx.content.create({data:{kind:productKind,code:product.sku,
        title:name,slug:product.targetSlug,summary:'',body:'',categoryId,orderUnit:baseUnit,status,...contentChanges,
        ...(gallery?{gallery:{connect:gallery.map(id=>({id}))}}:{})}});
      if (content&&(categoryId!==content.categoryId||Object.keys(contentChanges).length||gallery||
          publishDefault&&!values.status&&content.status!==status)) {
        await tx.content.update({where:{id:content.id},data:{categoryId,
          ...(publishDefault&&!values.status?{status}:{}),...contentChanges,...(gallery?{gallery:{set:gallery.map(id=>({id}))}}:{})}});
      }
      if (product.websiteOnly) continue;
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
      if (baseCost!==undefined&&(changingBase||baseCost!==sku?.standardCost?.baseCost.toString())) {
        await tx.skuStandardCost.upsert({where:{skuId:inventoryId},
          create:{skuId:inventoryId,baseCost},update:{baseCost}});
      }
      inventoryIds.set(product.sku,inventoryId);
    }
    await recordOpeningStock(tx,actor,plan.openings,inventoryIds);
    await audit(tx,actor,'NPP_CATALOG_IMPORT',digest,{format:file.format,summary});
    return summary;
  },{isolationLevel:'Serializable',timeout:60_000,maxWait:10_000});
}
