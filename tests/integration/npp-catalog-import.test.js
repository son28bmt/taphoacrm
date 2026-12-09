import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import ExcelJS from 'exceljs';
import { account,field,login,testApp } from '../helpers/test-app.js';
import { readCatalogWorkbook } from '../../shared/services/catalog-workbook.js';
import { importCatalog,previewCatalog } from '../../shared/services/catalog-import.service.js';
import { saveOperationsSetup } from '../../shared/services/operations.service.js';

const headers=['Mã/SKU','Tên sản phẩm','Mã danh mục','Tên danh mục','Đơn vị cơ sở','Đơn vị đóng gói',
  'Số đơn vị cơ sở','Mã vạch/Barcode','Thương hiệu','Nhà cung cấp','URL ảnh'];
const root='/quan-tri/danh-muc/nhap-excel';
const previewToken=response=>response.text.match(/\/loi\/([a-f0-9-]{36})/)?.[1]??field(response,'token');

async function workbook(rows,titles=headers,format) {
  const book=new ExcelJS.Workbook();
  const sheet=book.addWorksheet('Sản phẩm');
  sheet.addRow(titles);
  sheet.addRows(rows);
  if (format) sheet.getCell(format.address).numFmt=format.value;
  return Buffer.from(await book.xlsx.writeBuffer());
}

test('M02 đọc mẫu gốc, ghép cột theo tên và giữ định danh dạng văn bản',async()=>{
  const template=await readFile(new URL('../../apps/admin/assets/Mau-import-san-pham-Quang-Son-1-sheet.xlsx',import.meta.url));
  const original=await readCatalogWorkbook(template);
  assert.deepEqual(original.recognized,headers);
  assert.equal(original.rows.length,0);
  assert.equal(original.issues.length,0);
  const reversed=await workbook([['000101','Nước','DO-UONG','Đồ uống','Chai','','','0003','','',''].reverse()],
    [...headers].reverse().map(title=>' '+title+' '));
  const reordered=await readCatalogWorkbook(reversed);
  assert.equal(reordered.rows[0].values.sku,'000101');
  assert.equal(reordered.rows[0].values.barcode,'0003');
  const typed=await readCatalogWorkbook(await workbook([[101,'Nước','DO-UONG','Đồ uống','Chai',null,null,101],
    [102,'Nước khác','DO-UONG','Đồ uống','Chai']],headers,{address:'A2',value:'000000'}));
  assert.equal(typed.rows[0].values.sku,'000101');
  assert.deepEqual(typed.issues.map(issue=>[issue.row,issue.column]),[[2,'Mã vạch/Barcode'],[3,'Mã/SKU']]);
});

test('M02 xem trước, khóa phiên, nhập nguyên đợt và đối chiếu dữ liệu cũ',async t=>{
  const {db,agent,guest}=await testApp(t);
  const admin=await account(db);
  const [other,sale]=await Promise.all([account(db,'ADMIN',admin),account(db,'SALE',admin)]);
  const [primary,second,restricted]=[agent(),agent(),agent()];
  const [csrf,otherCsrf,saleCsrf]=await Promise.all([login(primary,admin),login(second,other),login(restricted,sale)]);
  const upload=(bytes,session=primary,token=csrf)=>session.post(root+'/xem-truoc')
    .field('_csrf',token).attach('workbook',bytes,'import.xlsx');
  const confirm=(response,session=primary,csrfToken,options={})=>session.post(root+'/xac-nhan').type('form')
    .send({_csrf:csrfToken??field(response,'_csrf'),token:previewToken(response),...options});
  const valid=await workbook([
    ['000101','Nước uống 500 ml','DO-UONG','Đồ uống','Chai','Lốc',6,'0000123','Quang Sơn','Nhà cung cấp A','https://example.test/a.png'],
    ['000102','Nước uống 1 lít','DO-UONG','Đồ uống','Chai'],
    ['000101',null,null,null,null,'Thùng',24]
  ]);
  await restricted.get(root).expect(403);
  await upload(valid,restricted,saleCsrf).expect(403);
  await primary.get(root+'/mau').expect(200).expect('Content-Disposition',/Mau-import-san-pham-Quang-Son-1-sheet/);
  const preview=await upload(valid).expect(200).expect(/Lỗi|Kết quả xem trước/);
  assert.match(preview.text,/1 lốc = 6 chai/);
  assert.match(preview.text,/1 thùng = 24 chai/);
  assert.equal(await db.content.count(),0);
  assert.equal(await db.inventorySku.count(),0);
  assert.equal(await db.category.count(),0);
  await confirm(preview,restricted,saleCsrf).expect(403);
  await confirm(preview,second,otherCsrf).expect(409);
  await confirm(preview).expect(303);
  await primary.get(root).expect(200).expect(/Đã nhập Excel/);
  await confirm(preview).expect(409);
  const stored=()=>db.inventorySku.findUniqueOrThrow({where:{code:'000101'},include:{units:true,content:{include:{category:true}}}});
  const sku=await stored();
  assert.equal(sku.barcode,'0000123');
  assert.equal(sku.brand,'Quang Sơn');
  assert.equal(sku.supplier,'Nhà cung cấp A');
  assert.equal(sku.imageReference,'https://example.test/a.png');
  assert.equal(sku.content.category.code,'DO-UONG');
  assert.equal(sku.content.status,'PUBLISHED');
  assert.equal(sku.content.category.status,'PUBLISHED');
  await guest().get('/san-pham?q=000101').expect(200,/Nước uống 500 ml/);
  const image=/src="https:\/\/example\.test\/a\.png"/;
  await guest().get('/').expect(200,image);
  await guest().get('/san-pham?group='+sku.content.category.slug).expect(200,image);
  await guest().get('/san-pham/'+sku.content.slug).expect(200,image)
    .expect('Content-Security-Policy',/img-src[^;]* https:(?:;|$)/);
  await guest().get('/mat-hang-bao-gia?q=000101').expect(200).expect(response=>{
    assert.equal(response.body[0].code,'000101');
  });
  assert.deepEqual(Object.fromEntries(sku.units.map(row=>[row.unit,String(row.factor)])),{CHAI:'1',LOC:'6',THUNG:'24'});
  const interrupted=await upload(valid).expect(200);
  await confirm(interrupted,primary,'').expect(403,/Phiên biểu mẫu hết hạn/);
  const resumed=await primary.get(root).expect(200).expect(/Kết quả xem trước/);
  await confirm(resumed).expect(303);
  assert.equal(await db.inventorySku.count(),2);
  assert.equal(await db.category.count(),1);
  assert.equal(await db.inventorySkuUnit.count(),4);

  const invalidBase=await upload(await workbook([
    ['000101',null,null,null,'Kg','Lốc',6],
    ['000101',null,null,null,null,'Thùng',24]
  ])).expect(200).expect(/Khai báo quy cách cho đơn vị đang bán trên website/);
  await confirm(invalidBase).expect(400);

  const subset=await workbook([['000101',null,null,null,null,'Lốc',7]]);
  await confirm(await upload(subset).expect(200)).expect(303);
  assert.equal((await stored()).units.find(row=>row.unit==='THUNG').factor.toString(),'24');
  const stale=await upload(valid).expect(200);
  await db.category.update({where:{id:sku.content.categoryId},data:{name:'Đồ uống đã đổi tên'}});
  const refreshed=await confirm(stale).expect(409).expect(/bản xem trước mới/);
  await confirm(refreshed).expect(400);
  await confirm(refreshed,primary,csrf,{acceptMismatches:'1'}).expect(303);
  assert.equal((await stored()).content.category.name,'Đồ uống đã đổi tên');

  const branch=await saveOperationsSetup(db,admin,'branch',{name:'Chi nhánh mẫu',code:'M02'});
  const warehouse=await saveOperationsSetup(db,admin,'warehouse',{name:'Kho kiểm tra',code:'K1',branchId:branch.id});
  await db.stockBalance.create({data:{warehouseId:warehouse.id,skuId:sku.id,onHand:1}});
  const historical=await upload(await workbook([['000101',null,null,null,'Cái','Lốc',8]])).expect(200);
  assert.match(historical.text,/SKU đã có đơn hàng hoặc chứng từ kho/);
  assert.match(historical.text,/Giữ hệ số hiện tại/);
  await confirm(historical).expect(400);
  const broken=await upload(await workbook([
    ['ERR','Hàng lỗi','A','Nhóm A','Chai','Thùng',24],
    ['ERR','Hàng lỗi','B','Nhóm B','Cái','Thùng',24],
    ['ERR',null,null,null,null,'Lốc',0],
    ['ERR',null,null,null,null,'Hộp',-2],
    ['ERR',null,null,null,null,'Bao'],
    ['ERR',null,null,null,null,'Gói',{formula:'1+1',result:2}]
  ])).expect(200);
  assert.match(broken.text,/dòng 2, 3/);
  assert.match(broken.text,/Quy cách bị lặp với dòng 2/);
  assert.match(broken.text,/hệ số lớn hơn 0/);
  assert.match(broken.text,/Nhập giá trị trực tiếp/);
  const report=await primary.get(root+'/loi/'+previewToken(broken)).expect(200).expect('Content-Type',/text\/csv/);
  assert.match(report.text,/"Sản phẩm","3","ERR","Mã danh mục"/);
  assert.match(report.text,/"Sản phẩm","6","ERR","Số đơn vị cơ sở"/);
  assert.match(report.text,/"Sản phẩm","7","ERR","Số đơn vị cơ sở"/);
  await confirm(broken).expect(400);

  for (const [index,image] of [[1,true],[2,false]]) {
    const title=['Mã/SKU','Tên sản phẩm','Mã vạch/Barcode','Giá vốn','Tồn kho','Đơn vị tính','Nhóm hàng','brand','ncc',...(image?['Ảnh sản phẩm']:[])];
    const code='LEGACY-'+index;
    const old=await upload(await workbook([[code,'Sản phẩm cũ','00090',8400,99,'Chai','Nhóm cũ','Nhãn','NCC',
      ...(image?['https://example.test/photo.jpg']:[])]],title)).expect(200);
    assert.match(old.text,image?/File xuất sản phẩm cũ/:/File danh sách sản phẩm trong kho cũ/);
    assert.match(old.text,/Bỏ qua[\s\S]*Giá vốn, Tồn kho/);
    assert.match(old.text,/Gợi ý từ file cũ · Chai/);
    const mapped=await primary.post(root+'/chon').type('form').send({_csrf:field(old,'_csrf'),token:field(old,'token'),
      mapping:JSON.stringify({categories:{'name:Nhóm cũ':{code:'CU'}},units:{[code]:'CHAI'}})}).expect(200);
    await confirm(mapped,primary,undefined,index===2?{publish:'0'}:{}).expect(303);
    const item=await db.inventorySku.findUniqueOrThrow({where:{code},include:{content:true}});
    assert.equal(item.baseUnit,'CHAI');
    assert.equal(item.content.status,index===2?'DRAFT':'PUBLISHED');
    await guest().get('/san-pham/'+item.content.slug).expect(index===2?404:200);
  }
  assert.equal(await db.stockBalance.count(),1);
  assert.equal(await db.inventorySkuUnit.count({where:{sku:{code:{startsWith:'LEGACY-'}}}}),2);

  const collision=createHash('sha256').update(JSON.stringify('product:ROLL-SKU')).digest('hex').slice(0,14);
  const rollbackFile=await workbook([
    ['GOOD-SKU','Hàng tốt','ROLL','Nhóm hoàn tác','Chai'],
    ['ROLL-SKU','Hàng lỗi','ROLL','Nhóm hoàn tác','Chai']
  ]);
  const parsed=await readCatalogWorkbook(rollbackFile);
  const planned=await previewCatalog(db,admin,parsed);
  assert.equal(planned.issues.length,0);
  const failingDb={$transaction:(work,options)=>db.$transaction(tx=>{
    const failingInventory={create:input=>{
      if (input.data.code==='ROLL-SKU') throw new Error('Lỗi ghi ở sản phẩm thứ hai');
      return tx.inventorySku.create(input);
    }};
    return work(new Proxy(tx,{get(target,key){
      if (key==='inventorySku') return {findMany:args=>target.inventorySku.findMany(args),create:failingInventory.create};
      return Reflect.get(target,key);
    }}));
  },options)};
  await assert.rejects(importCatalog(failingDb,admin,parsed,planned.mapping,planned.digest,false),/Lỗi ghi ở sản phẩm thứ hai/);
  assert.equal(await db.category.count({where:{code:'ROLL'}}),0);
  assert.equal(await db.inventorySku.count({where:{code:{in:['GOOD-SKU','ROLL-SKU']}}}),0);
  await db.content.create({data:{kind:'PRODUCT',title:'Dữ liệu có sẵn',summary:'',body:'',slug:'hang-loi-'+collision}});
  await upload(rollbackFile).expect(200).expect(/Đường dẫn của sản phẩm đã được sử dụng/);
  assert.equal(await db.auditLog.count({where:{action:'NPP_CATALOG_IMPORT'}}),6);
});
