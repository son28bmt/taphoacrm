import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import ExcelJS from 'exceljs';
import { account,login,serviceInquiry,testApp } from '../helpers/test-app.js';
import { intake } from '../../shared/services/intake.service.js';
import { saveOperationsSetup } from '../../shared/services/operations.service.js';
import { siteDefaults } from '../../shared/services/settings.service.js';
import { dateOnly,todayInVietnam } from '../../shared/utils/dates.js';
import { deliverPendingNotifications } from '../../shared/services/notifications.service.js';

test('danh sách đơn kho lọc theo công việc và phân trang theo kho được cấp',async t=>{
  const {db,agent}=await testApp(t);
  const admin=await account(db);
  const keeper=await account(db,'SALE',admin);
  const setup=(action,body)=>saveOperationsSetup(db,admin,action,body);
  const branch=await setup('branch',{code:'SOAN',name:'Chi nhánh soạn hàng'});
  const warehouse=await setup('warehouse',{code:'K1',name:'Kho soạn',branchId:branch.id});
  const other=await setup('warehouse',{code:'K2',name:'Kho ngoài phạm vi',branchId:branch.id});
  const team=await setup('team',{code:'S1',name:'Đội bán',branchId:branch.id});
  await setup('access',{role:'WAREHOUSE',userId:keeper.id,branchId:branch.id,warehouseId:warehouse.id});
  const sku=await setup('sku',{code:'HANG-1',name:'Hàng cần soạn',baseUnit:'CAI'});
  const buyer=await db.customer.create({data:{name:'Khách chờ soạn',phone:'0903111111',source:'test'}});
  const another=await db.customer.create({data:{name:'Khách kho khác',phone:'0903222222',source:'test'}});
  const base={branchId:branch.id,teamId:team.id,ownerId:admin.id,warehouseId:warehouse.id,customerId:buyer.id,
    deliveryOn:dateOnly(todayInVietnam()),destination:{},payment:'COD',status:'APPROVED',total:10000};
  const line={position:0,skuId:sku.id,skuCode:sku.code,title:sku.name,quantity:1,unit:'CAI',baseUnit:'CAI',factor:1,baseQuantity:1,unitPrice:10000};
  const create=(order={},quantities={})=>db.salesOrder.create({data:{...base,...order,lines:{create:{...line,...quantities}}}});
  await Promise.all(Array.from({length:26},()=>create()));
  const picked=await create({holdStatus:'HELD'},{heldQuantity:1,pickedQuantity:1});
  const done=await create({},{issuedQuantity:1});
  const draft=await create({status:'DRAFT'});
  const separate=await create({warehouseId:other.id,customerId:another.id});

  const browser=agent();
  await login(browser,keeper);
  const path='/quan-tri/van-hanh/kho/can-soan';
  const href=id=>'/quan-tri/van-hanh/kho/don/'+id;
  const rows=response=>Array.from(response.text.matchAll(/ĐB-[0-9a-f-]{36}/g),match=>match[0]);
  const firstPage=await browser.get(path).expect(200,/Chờ giữ hoặc soạn/);
  assert.equal(rows(firstPage).length,25);
  for (const item of [picked,done,draft,separate]) assert.ok(!firstPage.text.includes(href(item.id)));
  assert.equal(rows(await browser.get(path+'?page=2').expect(200)).length,1);
  await browser.get(path+'?stage=picked').expect(200).expect(({text})=>assert.ok(text.includes(href(picked.id))));
  await browser.get(path+'?stage=pick').expect(200,/Không có đơn phù hợp/);
  await browser.get(path).query({stage:'all',q:'ĐB-'+done.id}).expect(200,/Không có đơn phù hợp/);
  await browser.get(path).query({stage:'picked',q:buyer.phone}).expect(200).expect(({text})=>assert.ok(text.includes(href(picked.id))));
  await browser.get(path+'?warehouseId='+other.id).expect(404);
  const manager=agent();
  await login(manager,admin);
  await manager.get(path+'?warehouseId='+other.id).expect(200,/Khách kho khác/).expect(({text})=>assert.ok(text.includes(href(separate.id))));
});

test('lên đơn từ danh sách yêu cầu và bổ sung địa chỉ riêng sau khi lưu nháp',async t=>{
  const messages=[];
  const mailer=async message=>{
    if (message.attachments) messages.push(message);
    return {accepted:[message.to]};
  };
  const {db,agent}=await testApp(t,mailer);
  const admin=await account(db);
  const sale=await account(db,'SALE',admin);
  const setup=(action,body)=>saveOperationsSetup(db,admin,action,body);
  const branch=await setup('branch',{code:'CN-DG',name:'Chi nhánh giao hàng'});
  const warehouse=await setup('warehouse',{code:'K-DG',name:'Kho giao hàng',branchId:branch.id});
  const team=await setup('team',{code:'S-DG',name:'Đội bán hàng',branchId:branch.id});
  await setup('access',{role:'SALES',userId:sale.id,branchId:branch.id,teamId:team.id});
  const products=[];
  for (const [suffix,name] of [['GAO','Gạo đóng bao'],['MUOI','Muối đóng bao']]) {
    const code='DG-'+suffix;
    const product=await db.content.create({data:{title:name,kind:'PRODUCT',status:'PUBLISHED',slug:code.toLowerCase(),
      code,summary:'',body:'',orderUnit:'BAO',minOrderQty:1}});
    const sku=await setup('sku',{code,name,baseUnit:'BAO',contentId:product.id});
    await db.stockBalance.create({data:{warehouseId:warehouse.id,skuId:sku.id,onHand:10}});
    products.push({productId:product.id,skuId:sku.id,quantity:products.length+2,unit:'BAO'});
  }
  const quoted=await intake(db,siteDefaults,serviceInquiry({email:'quote-customer@example.test',
    quoteItems:products.map(({skuId,...line})=>line)}));
  const request=await db.request.update({where:{id:quoted.id},data:{ownerId:sale.id}});
  const browser=agent();
  const token=await login(browser,sale);
  const post=(url,body)=>browser.post(url).type('form').send({_csrf:token,...body});
  const requests='/quan-tri/yeu-cau';
  const orders='/quan-tri/van-hanh/don-ban';
  const composer=orders+'/tu-yeu-cau/'+request.id;
  await browser.get(requests).expect(200,/Lên đơn bán/);
  const quoteForm=requests+'/'+request.id+'?lapDon=1#bao-gia';
  await browser.get(composer).expect(303).expect('Location',quoteForm);
  await browser.get(quoteForm.split('#')[0]).expect(200,/Lưu báo giá và tiếp tục/).expect(/Muối đóng bao/);
  const items=await db.requestItem.findMany({where:{requestId:request.id},orderBy:{position:'asc'}});
  const prices=Object.fromEntries(items.map((line,index)=>['price_'+line.id,index?37000:125000]));
  await post(requests+'/'+request.id+'/bao-gia',{...prices,continueToOrder:'1'}).expect(303).expect('Location',composer);
  const quote=await db.quoteVersion.findFirstOrThrow({where:{requestId:request.id,version:1}});
  await post(requests+'/'+request.id+'/bao-gia',{...prices,['price_'+items[0].id]:140000}).expect(303);
  assert.equal(await db.notificationLog.count({where:{requestId:request.id,kind:'QUOTE_FINALIZED'}}),0);
  await post(requests+'/'+request.id+'/bao-gia/1/gui-email',{}).expect(303);
  assert.equal(messages.length,1);
  const noticeConfig={CLIENT_ORIGIN:new URL('http://localhost:3000'),ADMIN_ORIGIN:new URL('http://localhost:3001')};
  await browser.get(composer).expect(200,/Mặt hàng trong báo giá/).expect(/Bổ sung sau/).expect(/Chốt báo giá và lưu đơn nháp/);
  const fields={teamId:team.id,warehouseId:warehouse.id,quoteId:quote.id,deliveryOn:todayInVietnam(),payment:'COD'};
  await post(composer,{...fields,quoteId:randomUUID()}).expect(400);
  assert.equal(await db.notificationLog.count({where:{requestId:request.id,kind:'QUOTE_FINALIZED'}}),0);
  const created=await post(composer,fields).expect(303);
  const location=created.headers.location;
  const id=location.split('/').at(-1);
  await post(composer,fields).expect(303).expect('Location',location);
  assert.equal(await db.salesOrder.count({where:{sourceId:request.id}}),1);
  assert.equal((await db.request.findUniqueOrThrow({where:{id:request.id}})).status,'WON');
  const draft=await db.salesOrder.findUniqueOrThrow({where:{id},include:{lines:{orderBy:{position:'asc'}}}});
  assert.equal(draft.deliveryPointId,null);
  assert.deepEqual(draft.destination,{});
  assert.equal(draft.total.toString(),'361000');
  assert.deepEqual(draft.lines.map(line=>[line.quantity,line.unitPrice.toString()]),[[2,'125000'],[3,'37000']]);
  const finalEmail=await db.notificationLog.findUniqueOrThrow({where:{orderId_kind:{orderId:id,kind:'QUOTE_FINALIZED'}}});
  assert.equal(finalEmail.status,'PENDING');
  assert.equal(finalEmail.recipient,'quote-customer@example.test');
  await deliverPendingNotifications(db,noticeConfig,mailer);
  await deliverPendingNotifications(db,noticeConfig,mailer);
  assert.equal(messages.length,2);
  assert.match(messages[1].subject,/Báo giá đã chốt.*Phiên bản 1/);
  assert.match(messages[1].text,/361\.000/);
  assert.ok(messages[1].text.includes(id));
  assert.match(messages[1].attachments[0].filename,/-v1\.pdf$/);
  await browser.get(requests).expect(200,/Mở đơn bán/);
  await browser.get(composer).expect(303).expect('Location',location);
  await browser.get(location).expect(200,/Bổ sung điểm giao/).expect(/Đã gửi · quote-customer@example.test/);
  await post(location+'/gui-duyet',{revision:'0'}).expect(400,/Bổ sung địa chỉ giao hàng/);
  await post(location+'/diem-giao',{revision:'0',deliveryPointId:randomUUID()}).expect(400,/không thuộc khách hàng/);
  await post(location+'/diem-giao',{revision:'0',deliveryPointId:'manual',deliveryAddress:'12 Lê Duẩn',
    deliveryContact:'Chị Lan',deliveryPhone:'0903123456'}).expect(303);
  await browser.get(location).expect(200,/12 Lê Duẩn/).expect(/Chị Lan/).expect(/Gửi duyệt/);
  assert.equal(await db.customerDeliveryPoint.count({where:{customerId:request.customerId}}),0);
  await post(location+'/diem-giao',{revision:'0',deliveryPointId:''}).expect(409);
  await post(location+'/gui-duyet',{revision:'1'}).expect(303);
  await post(location+'/diem-giao',{revision:'2',deliveryPointId:''}).expect(409);
  assert.equal((await db.salesOrderSubmission.findFirstOrThrow({where:{orderId:id}})).snapshot.destination.address,'12 Lê Duẩn');
  const direct=orders+'/truc-tiep/'+request.customerId;
  await browser.get(direct).expect(200,/Bổ sung sau/);
  const directFields={teamId:team.id,warehouseId:warehouse.id,deliveryOn:todayInVietnam(),payment:'PREPAID',creationKey:randomUUID(),
    lines:JSON.stringify([{skuId:products[0].skuId,unit:'BAO',quantity:'1',price:'125000'}])};
  await post(direct,{...directFields,deliveryPointId:'manual',deliveryAddress:'x'}).expect(400,/địa chỉ giao hàng/);
  const manual={...directFields,deliveryPointId:'manual',deliveryAddress:'45 Hàm Nghi'};
  await post(direct,{...manual,prepaidDeclared:'-1'}).expect(400,/số nguyên đồng không âm/);
  await post(direct,{...manual,prepaidDeclared:'125001'}).expect(400,/lớn hơn tổng tiền/);
  const directSave=await post(direct,{...manual,prepaidDeclared:'50000'}).expect(303);
  await post(direct,{...manual,prepaidDeclared:'50000'}).expect(303).expect('Location',directSave.headers.location);
  await post(direct,{...manual,prepaidDeclared:'75000'}).expect(409);
  const directId=directSave.headers.location.split('/').at(-1);
  const directOrder=await db.salesOrder.findUniqueOrThrow({where:{id:directId}});
  assert.equal(directOrder.destination.address,'45 Hàm Nghi');
  assert.equal(directOrder.prepaidDeclared.toString(),'50000');
  await browser.get(directSave.headers.location).expect(200,/Còn phải thu theo Sale/).expect(/75\.000 đ/);
  await post(directSave.headers.location+'/sua',{revision:'0',deliveryOn:directFields.deliveryOn,payment:'PREPAID',
    reason:'Khách gửi thêm tiền',prepaidDeclared:'75000'}).expect(303);
  assert.equal((await db.salesOrder.findUniqueOrThrow({where:{id:directId}})).prepaidDeclared.toString(),'75000');
  assert.equal(directOrder.destination.phone,(await db.customer.findUniqueOrThrow({where:{id:request.customerId}})).phone);
  assert.equal(await db.customerDeliveryPoint.count({where:{customerId:request.customerId}}),0);

  const again=await intake(db,siteDefaults,serviceInquiry({message:'Báo giá lần sau'}));
  await db.request.update({where:{id:again.id},data:{ownerId:sale.id}});
  const next=await db.quoteVersion.create({data:{requestId:again.id,version:1,customerName:'Khách thử',sellerName:'Sale',
    priceGroup:'STANDARD',total:quote.total,items:quote.items}});
  const quoteOrder=orders+'/tu-yeu-cau/'+again.id;
  const quoteFields={...fields,quoteId:next.id,payment:'PREPAID'};
  await post(quoteOrder,{...quoteFields,prepaidDeclared:'361001'}).expect(400,/lớn hơn tổng tiền/);
  await post(quoteOrder,{...quoteFields,prepaidDeclared:'200000'}).expect(303);
  assert.equal((await db.salesOrder.findUniqueOrThrow({where:{sourceId:again.id}})).prepaidDeclared.toString(),'200000');
});

test('phiếu nhập nhiều SKU giữ dữ liệu khi lỗi và ghi cả phiếu một lần',async t=>{
  const {db,agent}=await testApp(t);
  const admin=await account(db);
  const staff=await account(db,'SALE',admin);
  const setup=(action,body)=>saveOperationsSetup(db,admin,action,body);
  const branch=await setup('branch',{code:'NHAP',name:'Chi nhánh nhập thử'});
  const warehouse=await setup('warehouse',{code:'K1',name:'Kho nhập thử',branchId:branch.id});
  const other=await setup('warehouse',{code:'K2',name:'Kho khác',branchId:branch.id});
  await setup('access',{role:'WAREHOUSE',userId:staff.id,branchId:branch.id,warehouseId:warehouse.id});
  const first=await setup('sku',{code:'TEST-GAO',name:'Gạo thơm',baseUnit:'KG'});
  const second=await setup('sku',{code:'TEST-MUOI',name:'Muối biển',baseUnit:'BAO'});
  const keeper=agent();
  const token=await login(keeper,staff);
  const path='/quan-tri/van-hanh/kho/nhap';
  const receiptPage=await keeper.get(path).expect(200);
  assert.match(receiptPage.text,/data-sku-open aria-haspopup="dialog"/);
  assert.match(receiptPage.text,/<dialog[^>]+data-sku-picker/);
  assert.match(receiptPage.text,/name="skuId\[\]"/);
  assert.match(receiptPage.text,/name="quantity\[\]"/);
  const results=(await keeper.get(path+'/mat-hang?warehouseId='+warehouse.id+'&q=TEST-GAO').expect(200)).body;
  assert.deepEqual(results.map(item=>[item.id,item.onHand]),[[first.id,'0']]);
  await keeper.get(path+'/mat-hang?warehouseId='+other.id).expect(403);
  const body={_csrf:token,requestKey:randomUUID(),type:'OPENING',warehouseId:warehouse.id,
    skuId:[first.id,second.id],quantity:['2.5','3'],reason:'PN-001'};
  const post=fields=>keeper.post(path).type('form').send(fields);
  const postBrowser=({skuId,quantity,...header})=>{
    const fields=new URLSearchParams(header);
    for (const value of skuId) fields.append('skuId[]',value);
    for (const value of quantity) fields.append('quantity[]',value);
    return post(fields.toString());
  };
  await post({...body,_csrf:'expired'}).expect(403,/Phiên biểu mẫu hết hạn/);
  await postBrowser({...body,reason:'X'}).expect(400).expect(response=>{
    for (const value of ['Gạo thơm','Muối biển','2.5','Số chứng từ hoặc lý do cần từ 3']) assert.ok(response.text.includes(value));
  });
  assert.equal(await db.stockBalance.count(),0);
  const attempts=await Promise.all([postBrowser(body),postBrowser(body)]);
  assert.deepEqual(attempts.map(response=>response.status),[303,303]);
  assert.equal(attempts[0].headers.location,attempts[1].headers.location);
  await keeper.get(attempts[0].headers.location).expect(200,/Đã ghi phiếu/);
  assert.equal(await db.stockReceipt.count(),1);
  assert.equal(await db.stockMovement.count(),2);
  await post({...body,requestKey:randomUUID(),skuId:[first.id,first.id]}).expect(400,/xuất hiện một lần/);
  const third=await setup('sku',{code:'TEST-DAU',name:'Dầu thực vật',baseUnit:'CHAI'});
  await post({...body,requestKey:randomUUID(),skuId:[first.id,third.id]}).expect(409,/TEST-GAO/);
  assert.equal(await db.stockReceipt.count(),1);
  assert.equal(await db.stockBalance.count({where:{skuId:third.id}}),0);
  await post({...body,requestKey:randomUUID(),type:'RECEIPT',warehouseId:other.id}).expect(403);
  const incoming=await post({...body,requestKey:randomUUID(),type:'RECEIPT',quantity:['1,5','1']}).expect(303);
  await keeper.get(incoming.headers.location).expect(200,/2 mặt hàng/);
  const balances=await db.stockBalance.findMany({where:{warehouseId:warehouse.id}});
  assert.deepEqual(balances.map(row=>row.onHand.toString()),['4','4']);
  await keeper.get('/quan-tri/van-hanh/kho/so-bien-dong').expect(200,/Xem phiếu nhập/);
  const legacy={...body,requestKey:randomUUID(),skuId:third.id,quantity:'2',reason:'PN-TRUOC'};
  await post(legacy).expect(303);
  await post(legacy).expect(303);
  assert.equal((await db.stockBalance.findFirstOrThrow({where:{warehouseId:warehouse.id,skuId:third.id}})).onHand.toString(),'2');

  const category=await db.category.create({data:{name:'Gạo',slug:'gao',kind:'PRODUCT'}});
  const product=await db.content.create({data:{title:'Gạo thơm',code:first.code,slug:'gao-thom',kind:'PRODUCT',summary:'',body:'',categoryId:category.id}});
  await db.inventorySku.update({where:{id:first.id},data:{contentId:product.id}});
  const categoryItems=(await keeper.get(path+'/mat-hang?warehouseId='+warehouse.id+'&categoryId='+category.id).expect(200)).body;
  assert.deepEqual(categoryItems.map(sku=>sku.id),[first.id]);
  const main=agent();
  const adminToken=await login(main,admin);
  const receiptAtOther={...legacy,requestKey:randomUUID(),warehouseId:other.id,skuId:first.id,quantity:'21'};
  await main.post('/api/v1/stock/receipts').set('X-CSRF-Token',adminToken).send(receiptAtOther).expect(201);
  const warehouseLookup=path+'/mat-hang?warehouseId='+other.id+'&q=';
  const {body:otherKnown}=await main.get(warehouseLookup+'TEST-GAO').expect(200);
  const {body:otherNew}=await main.get(warehouseLookup+'TEST-MUOI').expect(200);
  assert.deepEqual(otherKnown.map(row=>[row.code,row.onHand,row.inWarehouse]),[['TEST-GAO','21',true]]);
  assert.deepEqual(otherNew.map(row=>[row.code,row.onHand,row.inWarehouse]),[['TEST-MUOI','0',false]]);
  await main.get('/quan-tri/noi-dung/muc/san-pham?branchId='+branch.id+'&stock=available').expect(200,/Khả dụng/).expect(/Gạo thơm/);
  await main.get('/quan-tri/noi-dung/muc/san-pham?warehouseId='+other.id).expect(200).expect(({text})=>{
    assert.match(text,new RegExp('warehouseId='+other.id));
    assert.match(text,/TEST-GAO/);
    assert.doesNotMatch(text,/TEST-MUOI/);
  });
  await main.get('/api/v1/stock?warehouseId='+other.id).expect(200).expect(({body:stock})=>{
    assert.deepEqual(stock.balances.map(row=>[row.sku.code,row.onHand]),[['TEST-GAO','21']]);
    assert.deepEqual(stock.skus.map(sku=>sku.code),['TEST-GAO']);
  });
  const countPath='/quan-tri/van-hanh/kho/kiem-kho';
  const adjustPath='/quan-tri/van-hanh/kho/dieu-chinh';
  const submitSheet=(url,fields)=>keeper.post(url).type('form').send({_csrf:token,warehouseId:warehouse.id,...fields,lines:JSON.stringify(fields.lines)});
  const count={requestKey:randomUUID(),revision:0,intent:'draft',lines:[
    {skuId:first.id,expected:'4',quantity:'5'},{skuId:second.id,expected:'4',quantity:'2'}]};
  const {body:countOptions}=await main.get(countPath+'/mat-hang?warehouseId='+other.id).expect(200);
  assert.deepEqual(countOptions.map(row=>[row.code,row.onHand]),[['TEST-GAO','21']]);
  await main.post(countPath+'/moi').type('form').send({...count,_csrf:adminToken,warehouseId:other.id,lines:JSON.stringify(count.lines)})
    .expect(400,/TEST-MUOI chưa có tại kho/);
  await keeper.get(countPath+'/moi?warehouseId='+other.id).expect(403);
  await keeper.get(countPath+'/moi?skuId='+first.id).expect(200,/Thực đếm/);
  const draft=await submitSheet(countPath+'/moi',count).expect(303);
  const detail=draft.headers.location.split('?')[0];
  await keeper.get(detail).expect(200,/Nháp/);
  assert.equal(await db.stockMovement.count({where:{worksheetId:{not:null}}}),0);
  await submitSheet(detail,{...count,intent:'post',lines:count.lines.map((line,index)=>index?{...line,expected:'99'}:line)}).expect(409,/đã phát sinh biến động/);
  assert.equal(await db.stockMovement.count({where:{worksheetId:{not:null}}}),0);
  for (const response of await Promise.all([submitSheet(detail,{...count,intent:'post'}),submitSheet(detail,{...count,intent:'post'})])) {
    assert.equal(response.status,303,response.text);
  }
  await keeper.get(detail).expect(200,/Đã ghi sổ/);
  assert.equal(await db.stockMovement.count({where:{worksheetId:{not:null}}}),2);
  const adjustment={requestKey:randomUUID(),revision:0,intent:'post',reason:'Điều chỉnh sau kiểm kê',lines:[
    {skuId:first.id,type:'ADJUST_IN',quantity:'3'},{skuId:second.id,type:'ADJUST_OUT',quantity:'3'}]};
  await submitSheet(adjustPath+'/moi',adjustment).expect(409,/vượt tồn/);
  assert.equal(await db.stockMovement.count({where:{worksheetId:{not:null}}}),2);
  await submitSheet(adjustPath+'/moi',{...adjustment,lines:adjustment.lines.map((line,index)=>index?{...line,quantity:'1'}:line)}).expect(303);
  const after=await db.stockBalance.findMany({where:{warehouseId:warehouse.id,skuId:{in:[first.id,second.id]}}});
  assert.deepEqual(Object.fromEntries(after.map(row=>[row.skuId,row.onHand.toString()])),{[first.id]:'8',[second.id]:'1'});
  await keeper.get('/quan-tri/van-hanh/kho/so-bien-dong').expect(200,/Xem phiếu kiểm kho/).expect(/Xem phiếu điều chỉnh/);
  const single=await postBrowser({...body,requestKey:randomUUID(),type:'RECEIPT',skuId:[first.id],quantity:['100']}).expect(303);
  await keeper.get(single.headers.location).expect(200,/Đã ghi phiếu/);
  assert.equal((await db.stockBalance.findUniqueOrThrow({where:{warehouseId_skuId:{warehouseId:warehouse.id,skuId:first.id}}})).onHand.toString(),'108');
  assert.equal((await db.stockBalance.findUniqueOrThrow({where:{warehouseId_skuId:{warehouseId:other.id,skuId:first.id}}})).onHand.toString(),'21');
});

test('NPP tạo đơn nháp một lần, lưu bản chụp và giữ phạm vi Sale',async t=>{
  const {db,agent}=await testApp(t);
  const admin=await account(db);
  const sale=await account(db,'SALE',admin);
  const otherSale=await account(db,'SALE',admin);
  const setup=(action,data)=>saveOperationsSetup(db,admin,action,data);
  const branch=await setup('branch',{code:'DN',name:'Chi nhánh Đà Nẵng'});
  const otherBranch=await setup('branch',{code:'HN',name:'Chi nhánh Hà Nội'});
  const team=await setup('team',{code:'S1',name:'Đội bán hàng',branchId:branch.id});
  const warehouse=await setup('warehouse',{code:'K1',name:'Kho thí điểm',branchId:branch.id});
  const neighbor=await setup('warehouse',{code:'K3',name:'Kho cùng chi nhánh',branchId:branch.id});
  const otherWarehouse=await setup('warehouse',{code:'K2',name:'Kho khác chi nhánh',branchId:otherBranch.id});
  for (const user of [sale,otherSale]) await setup('access',{role:'SALES',userId:user.id,branchId:branch.id,teamId:team.id});
  const received=await intake(db,siteDefaults,serviceInquiry({email:'buyer@example.test'}));
  const request=await db.request.update({where:{id:received.id},data:{status:'WON',ownerId:sale.id}});
  const point=await setup('point',{customerId:request.customerId,branchId:branch.id,name:'Cửa hàng thử',address:'12 Nguyễn Du',
    contactName:'Người nhận thử',phone:'0903123456'});
  const quote=await db.quoteVersion.create({data:{requestId:request.id,version:1,customerName:'Khách thử',sellerName:'Sale',
    priceGroup:'STANDARD',total:325000,items:[
      {sku:'QS-A',title:'Gạo thử',quantity:2,unit:'BAO',unitPrice:125000},
      {sku:'QS-B',title:'Nước thử',quantity:3,unit:'LOC',unitPrice:25000}
    ]}});
  const buyer=agent();
  const stranger=agent();
  const sys=agent();
  const [csrf,otherToken,sysToken]=await Promise.all([login(buyer,sale),login(stranger,otherSale),login(sys,admin)]);
  const api='/api/v1/requests/'+request.id+'/sales-order';
  const form='/quan-tri/van-hanh/don-ban/tu-yeu-cau/'+request.id;
  const data={teamId:team.id,warehouseId:warehouse.id,deliveryPointId:point.id,quoteId:quote.id,deliveryOn:todayInVietnam(),payment:'COD'};
  const create=(fields=data)=>buyer.post(api).set('X-CSRF-Token',csrf).send(fields);
  await stranger.get(form).expect(404);
  await buyer.get(form).expect(200,/Lưu đơn nháp/).expect(/Mặt hàng trong báo giá/).expect(/Gạo thử/);
  await create({...data,warehouseId:otherWarehouse.id}).expect(400);
  await create().expect(400,/chưa có SKU/i);
  await setup('sku',{code:'QS-A',name:'Gạo thử',baseUnit:'KG',packUnit:'BAO',packFactor:'12.5'});
  await setup('sku',{code:'QS-B',name:'Nước thử',baseUnit:'CHAI',packUnit:'LOC',packFactor:'6'});
  const concurrent=await Promise.all([create(),create()]);
  for (const response of concurrent) assert.equal(response.status,201,response.text);
  assert.equal(concurrent[0].body.id,concurrent[1].body.id);
  const orderId=concurrent[0].body.id;
  assert.equal(await db.salesOrder.count(),1);
  await create({...data,payment:'CREDIT'}).expect(409);
  await stranger.post(api).set('X-CSRF-Token',otherToken).send(data).expect(404);
  await sys.get('/api/v1/sales-orders/'+orderId).expect(200);
  await sys.get('/api/v1/stock?warehouseId='+otherWarehouse.id).expect(200);
  await stranger.get('/api/v1/sales-orders/'+orderId).expect(404);
  await db.customerDeliveryPoint.update({where:{id:point.id},data:{address:'Điểm giao mới'}});
  const {body:order}=await buyer.get('/api/v1/sales-orders/'+orderId).expect(200);
  assert.equal(order.destination.address,'12 Nguyễn Du');
  assert.deepEqual(order.lines.map(line=>[line.skuCode,line.baseQuantity,line.unitPrice]),[['QS-A','25','125000'],['QS-B','18','25000']]);
  assert.equal(order.total,'325000');
  await buyer.get('/quan-tri/van-hanh/don-ban/'+orderId).expect(200,/325\.000/);
  assert.equal(await db.auditLog.count({where:{target:orderId,action:'NPP_ORDER_DRAFT'}}),1);

  const manager=await account(db,'SALE',admin);
  await setup('access',{role:'MANAGER',userId:manager.id,branchId:branch.id,teamId:team.id});
  await setup('access',{role:'MANAGER',userId:otherSale.id,branchId:otherBranch.id});
  await setup('access',{role:'MANAGER',userId:sale.id,branchId:branch.id});
  const review=agent();
  const reviewToken=await login(review,manager);
  const mutate=(client,token,action,data)=>client.post('/api/v1/sales-orders/'+orderId+'/'+action).set('X-CSRF-Token',token).send(data);
  await mutate(buyer,csrf,'submit',{revision:0}).expect(204);
  await mutate(buyer,csrf,'approve',{revision:1}).expect(403);
  await mutate(stranger,otherToken,'approve',{revision:1}).expect(404);
  await review.get('/api/v1/sales-orders?status=SUBMITTED').expect(200).expect(response=>{
    assert.equal(response.body.rows[0].id,orderId);
  });
  await mutate(review,reviewToken,'return',{revision:1}).expect(400);
  await mutate(review,reviewToken,'return',{revision:1,reason:'Cần đổi ngày giao'}).expect(204);
  const nextDay=todayInVietnam(new Date(Date.now()+86400000));
  await mutate(buyer,csrf,'delivery-date',{revision:2,deliveryOn:nextDay}).expect(204);
  await mutate(buyer,csrf,'submit',{revision:3}).expect(204);
  await mutate(review,reviewToken,'approve',{revision:1}).expect(409);
  await mutate(review,reviewToken,'approve',{revision:4,reason:'Xác nhận đơn COD'}).expect(204);
  assert.equal((await db.salesOrder.findUniqueOrThrow({where:{id:orderId}})).status,'APPROVED');
  assert.equal((await db.notificationLog.findUniqueOrThrow({where:{orderId_kind:{orderId,kind:'ORDER_APPROVED'}}})).recipient,'buyer@example.test');
  assert.equal(await db.notificationLog.count({where:{orderId,kind:'ORDER_SHIPPED'}}),0);
  const versions=await db.salesOrderSubmission.findMany({where:{orderId},orderBy:{version:'asc'}});
  assert.deepEqual(versions.map(row=>[row.status,row.snapshot.deliveryOn,row.decidedById]),
    [['RETURNED',data.deliveryOn,manager.id],['APPROVED',nextDay,manager.id]]);
  assert.equal(versions[0].snapshot.lines[0].baseQuantity,'25');
  await review.get('/quan-tri/van-hanh/don-ban/'+orderId).expect(200,/Xác nhận đơn COD/);

  const second=await intake(db,siteDefaults,serviceInquiry());
  await db.request.update({where:{id:second.id},data:{status:'WON',ownerId:sale.id}});
  const quote2=await db.quoteVersion.create({data:{requestId:second.id,version:1,customerName:quote.customerName,sellerName:quote.sellerName,
    priceGroup:quote.priceGroup,items:quote.items,total:quote.total}});
  const created2=await buyer.post('/api/v1/requests/'+second.id+'/sales-order').set('X-CSRF-Token',csrf)
    .send({...data,quoteId:quote2.id}).expect(201);
  await buyer.post('/api/v1/sales-orders/'+created2.body.id+'/submit').set('X-CSRF-Token',csrf).send({revision:0}).expect(204);
  await review.post('/api/v1/sales-orders/'+created2.body.id+'/approve').set('X-CSRF-Token',reviewToken).send({revision:1}).expect(204);
  const keeper=await account(db,'SALE',admin);
  await setup('access',{role:'WAREHOUSE',userId:keeper.id,branchId:branch.id,warehouseId:warehouse.id});
  const stock=agent();
  const stockCsrf=await login(stock,keeper);
  const sendReceipt=body=>stock.post('/api/v1/stock/receipts').set('X-CSRF-Token',stockCsrf).send(body);
  const skuA=await db.inventorySku.findUniqueOrThrow({where:{code:'QS-A'}});
  const skuB=await db.inventorySku.findUniqueOrThrow({where:{code:'QS-B'}});
  const initial={requestKey:randomUUID(),type:'OPENING',warehouseId:warehouse.id,skuId:skuA.id,quantity:'25',reason:'Kiểm kê đầu kỳ'};
  await sendReceipt({...initial,warehouseId:otherWarehouse.id}).expect(403);
  const firstReceipt=await sendReceipt(initial).expect(201);
  assert.equal((await sendReceipt(initial).expect(201)).body.id,firstReceipt.body.id);
  await sendReceipt({...initial,quantity:'24'}).expect(409);
  await sendReceipt({...initial,requestKey:randomUUID()}).expect(409);
  await sendReceipt({...initial,requestKey:randomUUID(),type:'RECEIPT',skuId:skuB.id,quantity:'18',reason:'Phiếu nhập kiểm thử'}).expect(201);
  await sys.post('/api/v1/stock/receipts').set('X-CSRF-Token',sysToken)
    .send({...initial,warehouseId:neighbor.id,quantity:'90',requestKey:randomUUID()}).expect(201);
  const putStock=(id,action,body={})=>stock.post('/api/v1/stock/orders/'+id+'/'+action).set('X-CSRF-Token',stockCsrf).send(body);
  await buyer.post('/api/v1/stock/orders/'+orderId+'/hold').set('X-CSRF-Token',csrf).send({}).expect(403);
  const candidates=[orderId,created2.body.id];
  const outcomes=await Promise.all(candidates.map(id=>putStock(id,'hold')));
  assert.deepEqual(outcomes.map(result=>result.status).sort(),[204,409]);
  const winner=candidates[outcomes.findIndex(result=>result.status===204)];
  const remaining=candidates.find(id=>id!==winner);
  const trackingPage='/quan-tri/van-hanh/don-ban/'+remaining;
  await sys.get(trackingPage).expect(200,/Tiến độ thực hiện đơn/).expect(/Giữ hàng, soạn và xuất kho/);
  await buyer.get(trackingPage).expect(200,/Tiến độ thực hiện đơn/).expect(({text})=>assert.doesNotMatch(text,/Giữ hàng, soạn và xuất kho/));
  await putStock(winner,'hold').expect(204);
  assert.equal(await db.stockMovement.count({where:{type:'HOLD'}}),2);
  await putStock(winner,'release',{reason:'Đổi lịch giao'}).expect(204);
  await putStock(remaining,'hold').expect(204);
  const balances=await db.stockBalance.findMany({where:{warehouseId:warehouse.id},include:{sku:true},orderBy:{sku:{code:'asc'}}});
  assert.deepEqual(balances.map(row=>[row.onHand.toString(),row.held.toString()]),[['25','25'],['18','18']]);
  await stock.get('/quan-tri/van-hanh/kho').expect(200,/Số dư theo SKU/);
  await putStock(remaining,'release',{reason:'Soạn giao từng phần'}).expect(204);
  const readStock=()=>stock.get('/api/v1/stock/orders/'+remaining).expect(200);
  let task=(await readStock()).body;
  const item=task.lines.find(line=>line.skuCode==='QS-A');
  const field='qty_'+item.id;
  await putStock(remaining,'hold',{revision:task.revision,[field]:'20',reason:'Giao trước phần khả dụng'}).expect(204);
  task=(await readStock()).body;
  assert.equal(task.holdStatus,'PARTIAL');
  await putStock(remaining,'pick',{revision:task.revision,[field]:'21'}).expect(400);
  await putStock(remaining,'pick',{revision:task.revision,[field]:'20'}).expect(204);
  task=(await readStock()).body;
  const issue={revision:task.revision,requestKey:randomUUID(),reference:'Bàn giao đợt 1',[field]:'20'};
  const issues=await Promise.all([putStock(remaining,'issue',issue),putStock(remaining,'issue',issue)]);
  for (const response of issues) assert.equal(response.status,201,response.text);
  assert.equal(issues[0].body.id,issues[1].body.id);
  await putStock(remaining,'issue',{...issue,[field]:'19'}).expect(409);
  task=(await readStock()).body;
  assert.equal(task.lines.find(line=>line.id===item.id).issuedQuantity,'20');
  const skuBalance=async()=>db.stockBalance.findUnique({where:{warehouseId_skuId:{warehouseId:warehouse.id,skuId:skuA.id}}});
  assert.equal((await skuBalance()).onHand.toString(),'5');
  assert.equal((await skuBalance()).held.toString(),'0');
  await putStock(remaining,'hold').expect(204);
  task=(await readStock()).body;
  assert.equal(task.lines.find(line=>line.id===item.id).heldQuantity,'5');
  await putStock(remaining,'pick',{revision:task.revision,[field]:'5'}).expect(204);
  task=(await readStock()).body;
  await putStock(remaining,'issue',{revision:task.revision,requestKey:randomUUID(),reference:'Bàn giao đợt 2',[field]:'5'}).expect(201);
  assert.equal((await skuBalance()).onHand.toString(),'0');
  assert.equal(await db.stockIssue.count({where:{orderId:remaining}}),2);
  await stock.get('/quan-tri/van-hanh/kho/don/'+remaining).expect(200,/Bàn giao đợt 2/);

  const dispatcher=await account(db,'SALE',admin);
  const driver=await account(db,'SALE',admin);
  const replacement=await account(db,'SALE',admin);
  await setup('access',{role:'DISPATCHER',userId:dispatcher.id,branchId:branch.id,warehouseId:warehouse.id});
  for (const user of [driver,replacement]) await setup('access',{role:'DRIVER',userId:user.id,branchId:branch.id});
  const truck=await setup('vehicle',{branchId:branch.id,plate:'43C-00001',name:'Xe giao hàng'});
  const dispatch=agent();
  const firstDriver=agent();
  const nextDriver=agent();
  const [dispatchToken,oldDriverToken,driverToken]=await Promise.all([login(dispatch,dispatcher),login(firstDriver,driver),login(nextDriver,replacement)]);
  const zone=await setup('zone',{branchId:branch.id,code:'NT',name:'Nội thành'});
  const otherZone=await setup('zone',{branchId:otherBranch.id,code:'NG',name:'Ngoại thành'});
  const route=await setup('route',{zoneId:zone.id,code:'T01',name:'Tuyến nội thành'});
  const otherRoute=await setup('route',{zoneId:otherZone.id,code:'T02',name:'Tuyến ngoại thành'});
  const tripBody={warehouseId:warehouse.id,vehicleId:truck.id,driverId:driver.id,routeId:route.id,day:nextDay,shift:'AM'};
  const createTrip=data=>dispatch.post('/api/v1/delivery-trips').set('X-CSRF-Token',dispatchToken).send(data);
  await createTrip({...tripBody,routeId:otherRoute.id}).expect(400);
  const trip=(await createTrip(tripBody).expect(201)).body;
  await createTrip({...tripBody,driverId:replacement.id}).expect(409);
  const path='/api/v1/delivery-trips/'+trip.id;
  const workCounts=async browser=>(await browser.get('/api/v1/work-counts').expect(200)).body;
  assert.equal((await workCounts(dispatch)).trips,1);
  assert.equal((await workCounts(firstDriver)).trips,0);
  await firstDriver.get('/quan-tri/viec-can-xu-ly?group=trips').expect(200,/Không có việc đang chờ/);
  const printRoot='/quan-tri/van-hanh/chuyen/'+trip.id+'/in/';
  const readTrip=async()=> (await dispatch.get(path).expect(200)).body.trip;
  const actTrip=async(action,body={})=>dispatch.post(path+'/'+action).set('X-CSRF-Token',dispatchToken)
    .send({revision:(await readTrip()).revision,...body});
  await firstDriver.get(path).expect(404);
  await firstDriver.get(printRoot+'diem-giao').expect(404);
  await stock.get(printRoot+'bang-ke').expect(404);
  await dispatch.get(printRoot+'bang-ke').expect(200,/Chuyến nháp/);
  const pending=(await readStock()).body;
  const pendingB=pending.lines.find(line=>line.skuCode==='QS-B');
  assert.ok((await workCounts(stock)).stock>0);
  const queue='/quan-tri/van-hanh/kho/can-soan';
  const stockLink='/quan-tri/van-hanh/kho/don/'+remaining;
  await stock.get(queue).query({stage:'pick',q:remaining}).expect(200).expect(({text})=>assert.ok(text.includes(stockLink)));
  await putStock(remaining,'pick',{revision:pending.revision,['qty_'+pendingB.id]:'18'}).expect(204);
  assert.equal((await workCounts(dispatch)).dispatch,1);
  await dispatch.get('/quan-tri/viec-can-xu-ly?group=dispatch').expect(200,/Có hàng đã soạn/);
  await stock.get(queue).query({stage:'pick',q:remaining}).expect(200,/Không có đơn phù hợp/);
  await stock.get(queue).query({stage:'picked',q:remaining}).expect(200).expect(({text})=>assert.ok(text.includes(stockLink)));
  const tripRoot='/quan-tri/van-hanh/chuyen';
  const chooseTrip=tripRoot+'?orderId='+remaining;
  await sys.get(trackingPage).expect(200,/Xếp chuyến cho đơn này/);
  await buyer.get(chooseTrip).expect(403);
  await dispatch.get(chooseTrip).expect(200,/Chuyến có thể xếp đơn/).expect(/Tuyến nội thành/);
  await dispatch.get(tripRoot+'/'+trip.id+'?orderId='+remaining).expect(200,/Thêm đơn vào chuyến/).expect(/value="18"/);
  const suggested=async(query='')=>(await dispatch.get(path+query).expect(200)).body.candidates.map(item=>item.id);
  assert.ok(!(await suggested()).includes(remaining));
  assert.ok((await suggested('?allZones=1')).includes(remaining));
  await setup('point-zone',{id:point.id,customerId:request.customerId,zoneId:zone.id});
  assert.ok((await suggested()).includes(remaining));
  assert.equal((await readTrip()).routeName,'Tuyến nội thành');
  await dispatch.get('/quan-tri/van-hanh/chuyen/'+trip.id).expect(200,/Đơn đã soạn có thể xếp/);
  await dispatch.post(tripRoot+'/'+trip.id+'/them-diem').type('form')
    .send({_csrf:dispatchToken,revision:(await readTrip()).revision,orderId:remaining,['qty_'+pendingB.id]:'13'})
    .expect(303).expect('Location',/#diem-/);
  assert.equal((await readTrip()).stops.length,1);
  await sendReceipt({...initial,requestKey:randomUUID(),type:'RECEIPT',quantity:'10',reason:'Nhập giao đợt kế'}).expect(201);
  const next=(await stock.get('/api/v1/stock/orders/'+winner).expect(200)).body;
  const nextA=next.lines.find(line=>line.skuCode==='QS-A');
  await putStock(winner,'hold',{revision:next.revision,['qty_'+nextA.id]:'10',reason:'Xuất trước lượng đã nhập'}).expect(204);
  const pickNext=(await stock.get('/api/v1/stock/orders/'+winner).expect(200)).body;
  await putStock(winner,'pick',{revision:pickNext.revision,['qty_'+nextA.id]:'10'}).expect(204);
  const addSecond=await actTrip('stop',{orderId:winner,['qty_'+nextA.id]:'10'});
  assert.equal(addSecond.status,204,addSecond.text);
  const scheduled=await readTrip();
  const firstStop=scheduled.stops.find(stop=>stop.orderId===remaining);
  const secondStop=scheduled.stops.find(stop=>stop.orderId===winner);
  assert.equal((await actTrip('move',{stopId:secondStop.id,position:1})).status,204);
  assert.equal((await readTrip()).stops[0].id,secondStop.id);
  assert.equal((await actTrip('ready')).status,204);
  assert.equal((await workCounts(dispatch)).trips,0);
  await stock.get(queue).query({stage:'issue',q:remaining}).expect(200).expect(({text})=>assert.ok(text.includes(stockLink)));
  await sys.get(trackingPage).expect(200,/Xuất theo chuyến/).expect(/Chờ bàn giao chuyến/);
  await sys.get(tripRoot+'/'+trip.id).expect(200,/Xuất kho cho điểm này/);
  await firstDriver.get(path).expect(200);
  await firstDriver.get(printRoot+'diem-giao').expect(200,/Danh sách điểm giao/);
  await firstDriver.get(printRoot+'bang-ke').expect(403);
  await stock.get(printRoot+'diem-giao').expect(403);
  await stranger.get(printRoot+'bang-ke').expect(403);
  const cargoSheet=await stock.get(printRoot+'bang-ke').expect(200).expect('Cache-Control','no-store');
  assert.match(cargoSheet.text,/QS-B[\s\S]+?<td class="amount">13<\/td>\s*<td class="amount">0<\/td>/);
  assert.doesNotMatch(cargoSheet.text,/0903123456|12 Nguyễn Du/);
  assert.equal((await actTrip('assign',{vehicleId:truck.id,driverId:replacement.id})).status,204);
  await firstDriver.get(path).expect(404);
  await firstDriver.get(printRoot+'diem-giao').expect(404);
  await nextDriver.get(path).expect(200);
  const routeSheet=await nextDriver.get(printRoot+'diem-giao').expect(200,/0903123456/);
  assert.match(routeSheet.text,/<h2>1\.[\s\S]*?QS-A[\s\S]*?<h2>2\.[\s\S]*?QS-B/);
  await stock.get('/quan-tri/van-hanh/kho/don/'+remaining+'?stopId='+firstStop.id)
    .expect(200,/In bảng kê hàng của chuyến/);
  assert.equal((await actTrip('handoff')).status,409);
  const readyForTruck=(await readStock()).body;
  await putStock(remaining,'issue',{revision:readyForTruck.revision,requestKey:randomUUID(),reference:'Xuất ngoài chuyến',
    ['qty_'+pendingB.id]:'7'}).expect(409);
  const load=(id,stopId,lineId,qty,rev)=>putStock(id,'issue',{stopId,revision:rev,requestKey:randomUUID(),
    reference:'Lên xe '+truck.plate,['qty_'+lineId]:qty});
  await load(remaining,firstStop.id,pendingB.id,'12',readyForTruck.revision).expect(201);
  const partialCargo=await stock.get(printRoot+'bang-ke').expect(200);
  assert.match(partialCargo.text,/QS-B[\s\S]+?<td class="amount">13<\/td>\s*<td class="amount">12<\/td>\s*<td class="amount">1<\/td>/);
  const readyNext=(await stock.get('/api/v1/stock/orders/'+winner+'?stopId='+secondStop.id).expect(200)).body;
  assert.equal(readyNext.issueLines[0].available,'10');
  await load(winner,secondStop.id,nextA.id,'10',readyNext.revision).expect(201);
  assert.equal((await actTrip('handoff')).status,409);
  assert.equal((await actTrip('trim',{stopId:firstStop.id,reason:'Một chai chưa bàn giao'})).status,204);
  const trimmed=(await readTrip()).stops.find(stop=>stop.id===firstStop.id);
  assert.equal(trimmed.lines[0].quantity,'12');
  assert.equal((await workCounts(dispatch)).trips,1);
  assert.equal((await readStock()).body.lines.find(line=>line.id===pendingB.id).allocatedQuantity,'0');
  assert.equal((await actTrip('handoff')).status,204);
  assert.equal((await readTrip()).status,'HANDED_OFF');
  assert.equal((await db.notificationLog.findUniqueOrThrow({where:{orderId_kind:{orderId,kind:'ORDER_SHIPPED'}}})).recipient,'buyer@example.test');
  assert.equal((await workCounts(dispatch)).trips,0);
  assert.equal((await workCounts(nextDriver)).trips,1);
  assert.equal((await workCounts(firstDriver)).trips,0);
  const driverWork=await nextDriver.get('/quan-tri/viec-can-xu-ly?group=trips').expect(200,/Cần xác nhận giao/);
  assert.match(driverWork.text,/data-work-count="trips"/);
  assert.match(driverWork.text,/Việc chờ/);
  await buyer.get('/quan-tri/viec-can-xu-ly').expect(200,/Bàn giao gần đây/).expect(/Kho đã ghi phiếu xuất/);
  await stranger.get('/quan-tri/viec-can-xu-ly').expect(200).expect(({text})=>assert.doesNotMatch(text,/Kho đã ghi phiếu xuất/));
  await sys.get(trackingPage).expect(200,/Đang giao/).expect(/Chờ kết quả giao cả chuyến/).expect(/Mở đối soát/);
  await sys.get(tripRoot+'/'+trip.id).expect(200,/Đối soát chuyến/);
  await nextDriver.get('/quan-tri/van-hanh/chuyen/'+trip.id).expect(200,/Đã bàn giao/);
  await nextDriver.get(printRoot+'diem-giao').expect(200,/Đã bàn giao/);
  await dispatch.get('/public/css/trip-print.css').expect(200,/@media print/);
  const confirmPath=path+'/stops/'+firstStop.id+'/confirmation';
  const finance='/quan-tri/van-hanh/tai-chinh';
  const changeCost=(sku,value)=>sys.post(finance+'/gia-von/'+sku.id).type('form').send({_csrf:sysToken,baseCost:value});
  await changeCost(skuB,'8000').expect(303);
  const delivery={requestKey:randomUUID(),declaredCod:'40000',['qty_'+pendingB.id]:'10'};
  await firstDriver.post(confirmPath).set('X-CSRF-Token',oldDriverToken).send(delivery).expect(404);
  const driverReport=body=>nextDriver.post(confirmPath).set('X-CSRF-Token',driverToken).send(body);
  await driverReport(delivery).expect(400);
  await driverReport({...delivery,['qty_'+pendingB.id]:'13',reason:'Vượt hàng trên xe'}).expect(400);
  const reported={...delivery,reason:'Khách nhận thiếu so với dự kiến'};
  const proofBytes=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+iTuoAAAAASUVORK5CYII=','base64');
  const reportWithProof=()=>nextDriver.post(confirmPath).set('X-CSRF-Token',driverToken)
    .field(reported).attach('evidence',proofBytes,'chung-tu.png');
  const confirmations=await Promise.all([reportWithProof(),reportWithProof()]);
  for (const response of confirmations) assert.equal(response.status,201,response.text);
  assert.equal(confirmations[0].body.id,confirmations[1].body.id);
  assert.equal(confirmations[0].body.outcome,'PARTIAL');
  await driverReport({...reported,declaredCod:'50000'}).expect(409);
  const result=await db.deliveryConfirmation.findUniqueOrThrow({where:{stopId:firstStop.id},include:{lines:true}});
  assert.equal(result.lines[0].pendingReturn.toString(),'2');
  assert.equal(result.declaredCod.toString(),'40000');
  const reportDay=todayInVietnam(result.createdAt);
  await db.deliveryConfirmationLine.updateMany({where:{confirmationId:result.id},data:{baseCost:null}});
  await sys.get(finance+'/loi-nhuan').expect(200,/Bổ sung giá vốn cho kỳ này/);
  await sys.post(finance+'/gia-von/'+skuB.id+'/bo-sung').type('form').send({
    _csrf:sysToken,from:reportDay,to:reportDay,branchId:branch.id,baseCost:'8000',note:'Phiếu nhập của chuyến giao'
  }).expect(303);
  assert.equal((await db.deliveryConfirmationLine.findFirstOrThrow({where:{confirmationId:result.id}})).baseCost.toString(),'8000');
  const evidencePath='/quan-tri/van-hanh/chuyen/'+trip.id+'/diem/'+firstStop.id+'/chung-tu';
  await firstDriver.get(evidencePath).expect(404);
  await stock.get(evidencePath).expect(403);
  await dispatch.get(evidencePath).expect(200).expect('Content-Type','image/png').expect(response=>{
    assert.deepEqual(response.body,proofBytes);
  });
  const afterDelivery=await db.stockBalance.findUniqueOrThrow({where:{warehouseId_skuId:{warehouseId:warehouse.id,skuId:skuB.id}}});
  assert.equal(afterDelivery.onHand.toString(),'6');
  await sys.get(finance+'/loi-nhuan').expect(200,/Chưa đủ giá vốn|Lợi nhuận gộp/);
  await changeCost(skuA,'2000').expect(303);
  const complete=await sys.post(path+'/stops/'+secondStop.id+'/confirmation').set('X-CSRF-Token',sysToken)
    .send({requestKey:randomUUID(),declaredCod:'100000',['qty_'+nextA.id]:'10'}).expect(201);
  assert.equal(complete.body.outcome,'DELIVERED');
  assert.equal((await workCounts(nextDriver)).trips,0);
  const partialOrder=await db.salesOrder.findUniqueOrThrow({where:{id:winner}});
  const reschedule=path+'/stops/'+secondStop.id+'/reschedule';
  const appointment={revision:partialOrder.revision,day:nextDay,shift:'PM',reason:'Khách nhận phần còn lại ca chiều'};
  await nextDriver.post(reschedule).set('X-CSRF-Token',driverToken).send(appointment).expect(403);
  await dispatch.post(reschedule).set('X-CSRF-Token',dispatchToken).send(appointment).expect(204);
  const appointmentRow=await db.salesOrder.findUniqueOrThrow({where:{id:winner}});
  assert.equal(appointmentRow.deliveryShift,'PM');
  assert.equal(appointmentRow.deliveryRescheduleReason,appointment.reason);
  await nextDriver.get('/quan-tri/van-hanh/chuyen/'+trip.id).expect(200,/Chờ nhập hoàn 2/);
  await stock.get('/quan-tri/van-hanh/hang-hoan').expect(200,/Tuyến nội thành/);
  const returnPath='/api/v1/stock/returns/'+result.id;
  const returned={requestKey:randomUUID(),reference:'Nhận hàng từ xe',['sellable_'+pendingB.id]:'1',
    ['quarantine_'+pendingB.id]:'1'};
  await nextDriver.post(returnPath).set('X-CSRF-Token',driverToken).send(returned).expect(403);
  await stock.post(returnPath).set('X-CSRF-Token',stockCsrf).send({...returned,['sellable_'+pendingB.id]:'2'}).expect(400);
  const receive=()=>stock.post(returnPath).set('X-CSRF-Token',stockCsrf).send(returned);
  const receipts=await Promise.all([receive(),receive()]);
  for (const response of receipts) assert.equal(response.status,201,response.text);
  assert.equal(receipts[0].body.id,receipts[1].body.id);
  const afterReturn=await db.stockBalance.findUniqueOrThrow({where:{warehouseId_skuId:{warehouseId:warehouse.id,skuId:skuB.id}}});
  assert.equal(afterReturn.onHand.toString(),'8');
  assert.equal(afterReturn.quarantined.toString(),'1');
  assert.equal(afterReturn.onHand.minus(afterReturn.held).minus(afterReturn.quarantined).toString(),'1');
  const neighboringStock=await db.stockBalance.findMany({where:{warehouseId:neighbor.id}});
  assert.deepEqual(neighboringStock.map(row=>[row.skuId,row.onHand.toString(),row.held.toString(),row.quarantined.toString()]),[[skuA.id,'90','0','0']]);
  assert.equal(await db.stockMovement.count({where:{warehouseId:neighbor.id}}),1);
  await stock.get('/quan-tri/van-hanh/hang-hoan/'+result.id).expect(200,/Đã nhận đủ lượng chờ hoàn/);

  const accountant=await account(db,'SALE',admin);
  await setup('access',{role:'ACCOUNTANT',userId:accountant.id,branchId:branch.id});
  const accounting=agent();
  const accountingToken=await login(accounting,accountant);
  await buyer.get(finance+'/doanh-thu').expect(403);
  await accounting.get(finance+'/loi-nhuan?branchId='+otherBranch.id).expect(403);
  await changeCost(skuB,'9000').expect(303);
  await accounting.get(finance+'/doanh-thu').expect(200,/141\.667/);
  await accounting.get(finance+'/loi-nhuan').expect(200,/41\.667/);
  const costBody={_csrf:accountingToken,branchId:branch.id,bookedOn:todayInVietnam(),category:'TRANSPORT',
    amount:'50000',reference:'CP-GIAO-HANG-01'};
  const addExpense=()=>accounting.post(finance+'/chi-phi').type('form').send(costBody);
  await addExpense().expect(303);
  await addExpense().expect(303);
  const expense=await db.operatingExpense.findFirstOrThrow();
  assert.equal(await db.operatingExpense.count(),1);
  await accounting.get(finance+'/lai-lo').expect(200,/-8\.333/);
  await accounting.post(finance+'/chi-phi/'+expense.id+'/huy').type('form')
    .send({_csrf:accountingToken,reason:'Đã hủy chi phí nhập nhầm'}).expect(303);
  await accounting.get(finance+'/lai-lo').expect(200,/41\.667/);
  await accounting.get('/quan-tri/van-hanh/bao-cao?branchId='+otherBranch.id).expect(403);
  await accounting.get('/quan-tri/van-hanh/bao-cao').expect(200,/140\.000/);
  const filteredReport=await accounting.get('/quan-tri/van-hanh/bao-cao?'+new URLSearchParams({
    warehouseId:warehouse.id,saleId:sale.id,driverId:replacement.id,route:'nội thành'
  })).expect(200,/140\.000/);
  assert.match(filteredReport.text,/50% \(1\/2 điểm đã xác nhận\)/);
  await accounting.get('/quan-tri/van-hanh/bao-cao?warehouseId='+otherWarehouse.id).expect(403);
  const settlementPath='/api/v1/trip-settlements/'+trip.id;
  assert.equal((await workCounts(accounting)).settlements,1);
  await accounting.get(trackingPage).expect(200,/Chờ kế toán đối soát/).expect(/40\.000 đ/).expect(/Mở đối soát/);
  await nextDriver.get(settlementPath).expect(403);
  const settle=note=>accounting.post(settlementPath).set('X-CSRF-Token',accountingToken).send({received:'139000',note});
  await settle('').expect(400);
  const reconciled=await settle('Thiếu so với bảng kê thu hộ').expect(201);
  await accounting.get('/quan-tri/viec-can-xu-ly?group=settlements').expect(200,/Cần xử lý chênh lệch/);
  await sys.get(trackingPage).expect(200,/Có chênh lệch/);
  assert.deepEqual([reconciled.body.expected,reconciled.body.declared,reconciled.body.received,reconciled.body.status],
    ['141667','140000','139000','DISPUTED']);
  const same=await settle('Thiếu so với bảng kê thu hộ').expect(201);
  assert.equal(same.body.id,reconciled.body.id);
  const resolution=await accounting.post(settlementPath+'/resolve').set('X-CSRF-Token',accountingToken)
    .send({resolution:'Đã đối chiếu biên bản chênh lệch.'}).expect(200);
  assert.equal(resolution.body.status,'RESOLVED');
  assert.equal((await workCounts(accounting)).settlements,0);
  await sys.get(trackingPage).expect(200,/Đã xử lý chênh lệch/);
  assert.equal(resolution.body.received,'139000');
  await accounting.get('/quan-tri/van-hanh/doi-soat/'+trip.id).expect(200,/139\.000/);
  const exportPath='/quan-tri/van-hanh/doi-soat/'+trip.id+'/xuat-excel';
  await nextDriver.get(exportPath).expect(403);
  const xlsx=await accounting.get(exportPath).buffer(true).parse((stream,done)=>{
    const chunks=[];
    stream.on('data',chunk=>chunks.push(chunk));
    stream.on('end',()=>done(null,Buffer.concat(chunks)));
    stream.on('error',done);
  }).expect(200);
  const extracted=new ExcelJS.Workbook();
  await extracted.xlsx.load(xlsx.body);
  assert.deepEqual([7,8,9,10].map(row=>extracted.worksheets[0].getCell(row,2).value),[141667,140000,139000,-2667]);

  const issuedOrder=await db.salesOrder.findUniqueOrThrow({where:{id:remaining}});
  await review.post('/api/v1/sales-orders/'+remaining+'/cancel').set('X-CSRF-Token',reviewToken)
    .send({revision:issuedOrder.revision,reason:'Khách xin hủy sau khi giao'}).expect(409);
  const forCancel=await intake(db,siteDefaults,serviceInquiry());
  await db.request.update({where:{id:forCancel.id},data:{status:'WON',ownerId:sale.id}});
  const quoteToCancel=await db.quoteVersion.create({data:{requestId:forCancel.id,version:1,customerName:quote.customerName,
    sellerName:quote.sellerName,priceGroup:quote.priceGroup,items:quote.items,total:quote.total}});
  const resultToCancel=await buyer.post('/api/v1/requests/'+forCancel.id+'/sales-order').set('X-CSRF-Token',csrf)
    .send({...data,deliveryOn:nextDay,quoteId:quoteToCancel.id}).expect(201);
  const cancelledId=resultToCancel.body.id;
  const cancelPath='/api/v1/sales-orders/'+cancelledId;
  await buyer.post(cancelPath+'/submit').set('X-CSRF-Token',csrf).send({revision:0}).expect(204);
  await review.post(cancelPath+'/approve').set('X-CSRF-Token',reviewToken).send({revision:1}).expect(204);
  await sendReceipt({...initial,requestKey:randomUUID(),type:'RECEIPT',quantity:'25',reason:'Nhập cho phép thử hủy'}).expect(201);
  await sendReceipt({...initial,requestKey:randomUUID(),type:'RECEIPT',skuId:skuB.id,quantity:'18',reason:'Nhập cho phép thử hủy'}).expect(201);
  const beforeHold=await db.stockBalance.findMany({where:{warehouseId:warehouse.id},orderBy:{skuId:'asc'}});
  await putStock(cancelledId,'hold').expect(204);
  const awaiting=(await stock.get('/api/v1/stock/orders/'+cancelledId).expect(200)).body;
  const lineToCancel=awaiting.lines.find(line=>line.skuCode==='QS-A');
  await putStock(cancelledId,'pick',{revision:awaiting.revision,['qty_'+lineToCancel.id]:'10'}).expect(204);
  const cancelledTrip=(await createTrip({...tripBody,shift:'PM',routeName:'Tuyến hủy đơn'}).expect(201)).body;
  const cancelledTripPath='/api/v1/delivery-trips/'+cancelledTrip.id;
  await dispatch.post(cancelledTripPath+'/stop').set('X-CSRF-Token',dispatchToken)
    .send({revision:0,orderId:cancelledId,['qty_'+lineToCancel.id]:'10'}).expect(204);
  await dispatch.post(cancelledTripPath+'/ready').set('X-CSRF-Token',dispatchToken).send({revision:1}).expect(204);
  const preAmend=await db.salesOrder.findUniqueOrThrow({where:{id:cancelledId}});
  const amendment={revision:preAmend.revision,reason:'Khách đổi số lượng và chiết khấu',payment:'COD',deliveryOn:nextDay,
    ['qty_'+lineToCancel.id]:'1',['price_'+lineToCancel.id]:'120000',['discount_'+lineToCancel.id]:'10'};
  await stranger.post(cancelPath+'/amend').set('X-CSRF-Token',otherToken).send(amendment).expect(404);
  await buyer.post(cancelPath+'/amend').set('X-CSRF-Token',csrf).send({...amendment,['discount_'+lineToCancel.id]:'101'}).expect(400);
  await buyer.post(cancelPath+'/amend').set('X-CSRF-Token',csrf).send(amendment).expect(204);
  await buyer.post(cancelPath+'/amend').set('X-CSRF-Token',csrf).send(amendment).expect(409);
  const amended=await db.salesOrder.findUniqueOrThrow({where:{id:cancelledId},include:{lines:true,deliveryStops:true}});
  assert.equal(amended.status,'DRAFT');
  assert.equal(amended.total.toString(),'183000');
  assert.equal(amended.lines.find(line=>line.id===lineToCancel.id).baseQuantity.toString(),'12.5');
  assert.equal(amended.deliveryStops.length,0);
  assert.ok(amended.lines.every(line=>line.heldQuantity.eq(0)&&line.allocatedQuantity.eq(0)));
  const priorVersion=await db.salesOrderSubmission.findFirstOrThrow({where:{orderId:cancelledId,version:1}});
  assert.equal(priorVersion.status,'APPROVED');
  assert.equal(priorVersion.snapshot.total,'325000');
  await putStock(cancelledId,'hold').expect(409);
  await buyer.post(cancelPath+'/submit').set('X-CSRF-Token',csrf).send({revision:amended.revision}).expect(204);
  await review.post(cancelPath+'/approve').set('X-CSRF-Token',reviewToken).send({revision:amended.revision+1}).expect(204);
  const updatedVersion=await db.salesOrderSubmission.findFirstOrThrow({where:{orderId:cancelledId,version:2}});
  assert.equal(updatedVersion.snapshot.lines[0].discountPercent,'10');
  await putStock(cancelledId,'hold').expect(204);
  const revisedPick=(await stock.get('/api/v1/stock/orders/'+cancelledId).expect(200)).body;
  await putStock(cancelledId,'pick',{revision:revisedPick.revision,['qty_'+lineToCancel.id]:'10'}).expect(204);
  const getRevision=async()=> (await dispatch.get(cancelledTripPath).expect(200)).body.trip.revision;
  await dispatch.post(cancelledTripPath+'/stop').set('X-CSRF-Token',dispatchToken)
    .send({revision:await getRevision(),orderId:cancelledId,['qty_'+lineToCancel.id]:'10'}).expect(204);
  await dispatch.post(cancelledTripPath+'/ready').set('X-CSRF-Token',dispatchToken).send({revision:await getRevision()}).expect(204);
  const toCancel=await db.salesOrder.findUniqueOrThrow({where:{id:cancelledId}});
  await buyer.post(cancelPath+'/cancel').set('X-CSRF-Token',csrf).send({revision:toCancel.revision,reason:'Khách hủy hàng'}).expect(403);
  const cancellation={revision:toCancel.revision,reason:'Khách hủy hàng trước bàn giao'};
  const cancel=()=>review.post(cancelPath+'/cancel').set('X-CSRF-Token',reviewToken).send(cancellation);
  for (const response of await Promise.all([cancel(),cancel()])) assert.equal(response.status,204,response.text);
  const cancelled=await db.salesOrder.findUniqueOrThrow({where:{id:cancelledId},include:{lines:true,deliveryStops:true}});
  assert.equal(cancelled.status,'CANCELLED');
  assert.equal(cancelled.cancelReason,cancellation.reason);
  assert.equal(cancelled.deliveryStops.length,0);
  assert.ok(cancelled.lines.every(line=>line.pickedQuantity.eq(0)&&line.heldQuantity.eq(0)&&line.allocatedQuantity.eq(0)));
  assert.equal((await db.deliveryTrip.findUniqueOrThrow({where:{id:cancelledTrip.id}})).status,'DRAFT');
  const afterCancel=await db.stockBalance.findMany({where:{warehouseId:warehouse.id},orderBy:{skuId:'asc'}});
  assert.deepEqual(afterCancel.map(row=>[row.held.toString(),row.onHand.toString()]),
    beforeHold.map(row=>[row.held.toString(),row.onHand.toString()]));
  assert.equal(await db.stockMovement.count({where:{orderId:cancelledId,type:'RELEASE'}}),4);
  await review.get('/quan-tri/van-hanh/don-ban/'+cancelledId).expect(200,/Khách hủy hàng trước bàn giao/);

  const directProduct=await db.content.create({data:{kind:'PRODUCT',title:'Gạo thử',slug:'gao-noi-bo',summary:'',body:'',
    code:skuA.code,orderUnit:'BAO',minOrderQty:2,groupPrices:{STANDARD:120000,RESELLER:100000}}});
  await db.inventorySku.update({where:{id:skuA.id},data:{contentId:directProduct.id}});
  await db.customer.update({where:{id:request.customerId},data:{priceGroup:'RESELLER'}});
  const customerPath='/api/v1/customers/'+request.customerId;
  await stranger.get(customerPath+'/sales-skus?q=QS-A').expect(404);
  const lookup=await buyer.get(customerPath+'/sales-skus?q=QS-A').expect(200);
  assert.deepEqual(lookup.body.map(item=>[item.code,item.price]),[['QS-A',100000]]);
  assert.deepEqual(lookup.body[0].prices,{BAO:'100000',KG:'8000'});
  assert.deepEqual(lookup.body[0].minimumQuantities,{BAO:2,KG:25});
  await buyer.get(customerPath+'/sales-skus?warehouseId='+otherWarehouse.id).expect(403);
  const {body:neighborOptions}=await buyer.get(customerPath+'/sales-skus?warehouseId='+neighbor.id).expect(200);
  assert.deepEqual(neighborOptions.map(row=>[row.code,row.available]),[['QS-A','90']]);
  const {body:warehouseOptions}=await buyer.get(customerPath+'/sales-skus?warehouseId='+warehouse.id+'&q=QS-B').expect(200);
  const balanceB=await db.stockBalance.findUniqueOrThrow({where:{warehouseId_skuId:{warehouseId:warehouse.id,skuId:skuB.id}}});
  assert.equal(warehouseOptions[0].available,balanceB.onHand.minus(balanceB.held).minus(balanceB.quarantined).toString());
  const orderPage='/quan-tri/van-hanh/don-ban';
  const picker=orderPage+'/truc-tiep';
  await buyer.get(orderPage).expect(200,/Lập đơn bán/);
  await buyer.get(picker+'?q='+request.customerId).expect(200,new RegExp(picker+'/'+request.customerId));
  await stranger.get(picker+'?q='+request.customerId).expect(200,/Không tìm thấy khách phù hợp/);
  await buyer.get('/quan-tri').expect(200).expect(({text})=>{
    assert.match(text,/data-finance-chart="pie"/);
    assert.doesNotMatch(text,/data-finance-chart="bar"/);
  });
  const directPage=await buyer.get('/quan-tri/van-hanh/don-ban/truc-tiep/'+request.customerId).expect(200);
  assert.match(directPage.text,/data-sku-open[^>]+aria-keyshortcuts="F2"/);
  assert.match(directPage.text,/data-order-total/);
  const direct={...data,creationKey:randomUUID(),lines:[
    {skuId:skuA.id,unit:'BAO',quantity:2,price:100000,discountPercent:'10'},
    {skuId:skuB.id,unit:'LOC',quantity:2,price:25000}
  ]};
  const postDirect=payload=>buyer.post(customerPath+'/direct-sales-order').set('X-CSRF-Token',csrf).send(payload);
  await postDirect({...direct,warehouseId:neighbor.id}).expect(400,/QS-B chưa có tại kho xuất/);
  await postDirect({...direct,lines:[{...direct.lines[0],unit:'LOC'}]}).expect(400);
  await postDirect({...direct,lines:[{...direct.lines[0],unit:'KG',quantity:24}]}).expect(400,/tối thiểu 2 bao/);
  await postDirect({...direct,lines:[direct.lines[0],direct.lines[0]]}).expect(400);
  const created=await Promise.all([postDirect(direct),postDirect(direct)]);
  for (const response of created) assert.equal(response.status,201,response.text);
  assert.equal(created[0].body.id,created[1].body.id);
  const directId=created[0].body.id;
  await buyer.post(picker+'/'+request.customerId).type('form').send({...direct,_csrf:csrf,lines:JSON.stringify(direct.lines)})
    .expect(303).expect('Location',orderPage+'/'+directId);
  const savedDirect=await db.salesOrder.findUniqueOrThrow({where:{id:directId},include:{lines:true}});
  assert.equal(savedDirect.sourceId,null);
  assert.equal(savedDirect.quoteId,null);
  assert.equal(savedDirect.customerId,request.customerId);
  assert.equal(savedDirect.total.toString(),'230000');
  await postDirect({...direct,payment:'CREDIT'}).expect(409);
  const directApi='/api/v1/sales-orders/'+directId;
  await buyer.post(directApi+'/amend').set('X-CSRF-Token',csrf)
    .send({revision:0,reason:'Giảm số lượng',deliveryOn:data.deliveryOn,payment:'COD',
      ['qty_'+savedDirect.lines.find(line=>line.skuId===skuA.id).id]:1}).expect(400,/tối thiểu 2 bao/);
  await buyer.get('/quan-tri/van-hanh/don-ban/'+directId).expect(200,/Lập trực tiếp/);
  await buyer.post(directApi+'/submit').set('X-CSRF-Token',csrf).send({revision:0}).expect(204);
  await buyer.post(directApi+'/cancel').set('X-CSRF-Token',csrf)
    .send({revision:1,reason:'Rút đơn đang chờ duyệt'}).expect(204);
  assert.equal((await db.salesOrderSubmission.findFirstOrThrow({where:{orderId:directId}})).status,'CANCELLED');
  const rejected=(await postDirect({...direct,creationKey:randomUUID()}).expect(201)).body.id;
  const rejectPath='/api/v1/sales-orders/'+rejected;
  await buyer.post(rejectPath+'/submit').set('X-CSRF-Token',csrf).send({revision:0}).expect(204);
  await buyer.post(rejectPath+'/reject').set('X-CSRF-Token',csrf).send({revision:1,reason:'Từ chối đơn thử'}).expect(403);
  await review.post(rejectPath+'/reject').set('X-CSRF-Token',reviewToken).send({revision:1}).expect(400);
  await review.post(rejectPath+'/reject').set('X-CSRF-Token',reviewToken).send({revision:1,reason:'Khách chưa đủ điều kiện'}).expect(204);
  const decision=await db.salesOrderSubmission.findFirstOrThrow({where:{orderId:rejected}});
  assert.equal(decision.status,'REJECTED');
  assert.equal(decision.reason,'Khách chưa đủ điều kiện');
  await buyer.post(rejectPath+'/submit').set('X-CSRF-Token',csrf).send({revision:2}).expect(409);
  const adminToken=(await sys.get('/api/v1/session').expect(200)).body.csrf;
  const assignCustomer=(ownerId,zoneId)=>sys.post('/quan-tri/khach-hang/'+request.customerId)
    .set('X-CSRF-Token',adminToken)
    .type('form').send({name:'Khách điều phối',ownerId,zoneId});
  await assignCustomer(otherSale.id,otherZone.id).expect(400);
  await assignCustomer(otherSale.id,zone.id).expect(303);
  await buyer.get(customerPath).expect(404);
  await stranger.get(customerPath).expect(200);
  const inZone=await stranger.get('/api/v1/customers?zoneId='+zone.id).expect(200);
  assert.ok(inZone.body.items.some(row=>row.id===request.customerId));
  const followUp=await intake(db,siteDefaults,serviceInquiry());
  assert.equal((await db.request.findUniqueOrThrow({where:{id:followUp.id}})).ownerId,otherSale.id);
  await sendReceipt({...initial,requestKey:randomUUID(),type:'RECEIPT',quantity:'5',reason:'Hàng cho ca giao lại'}).expect(201);
  const toReplan=(await stock.get('/api/v1/stock/orders/'+winner).expect(200)).body;
  await putStock(winner,'hold',{revision:toReplan.revision,['qty_'+nextA.id]:'5',reason:'Giữ hàng giao lại'}).expect(204);
  const toPick=(await stock.get('/api/v1/stock/orders/'+winner).expect(200)).body;
  await putStock(winner,'pick',{revision:toPick.revision,['qty_'+nextA.id]:'5'}).expect(204);
  const alternateVehicle=await setup('vehicle',{branchId:branch.id,plate:'43C-00002',name:'Xe bổ sung'});
  const morning=(await createTrip({...tripBody,vehicleId:alternateVehicle.id}).expect(201)).body;
  const morningPlan=(await dispatch.get('/api/v1/delivery-trips/'+morning.id).expect(200)).body;
  assert.ok(!morningPlan.candidates.some(order=>order.id===winner));
  const afternoonPlan=(await dispatch.get(cancelledTripPath).expect(200)).body;
  assert.ok(afternoonPlan.candidates.some(order=>order.id===winner));
  await dispatch.post(cancelledTripPath+'/stop').set('X-CSRF-Token',dispatchToken)
    .send({revision:afternoonPlan.trip.revision,orderId:winner,['qty_'+nextA.id]:'5'}).expect(204);

  const externalTruck=await setup('vehicle',{branchId:otherBranch.id,plate:'29C-09123',name:'Xe chi nhánh Hà Nội'});
  const externalTrip=await db.deliveryTrip.create({data:{warehouseId:otherWarehouse.id,vehicleId:externalTruck.id,
    driverId:otherSale.id,day:new Date(nextDay+'T00:00:00Z'),shift:'PM',routeName:'Chuyến nháp chi nhánh Hà Nội'}});
  await sys.get('/quan-tri/van-hanh/doi-soat').expect(200,/Chuyến nháp chi nhánh Hà Nội/);
  await accounting.get('/quan-tri/van-hanh/doi-soat').expect(200).expect(response=>{
    assert.doesNotMatch(response.text,/Chuyến nháp chi nhánh Hà Nội/);
  });
  const filteredTrips=(await sys.get('/api/v1/trip-settlements?'+new URLSearchParams({
    driverId:otherSale.id,branchId:otherBranch.id,status:'DRAFT'
  })).expect(200)).body;
  assert.deepEqual(filteredTrips.map(row=>row.id),[externalTrip.id]);
  await sys.get('/quan-tri/van-hanh/doi-soat/'+externalTrip.id).expect(200,/Chuyến đang chờ bàn giao/);
  await sys.post('/api/v1/trip-settlements/'+externalTrip.id).set('X-CSRF-Token',sysToken).send({received:'0'}).expect(409);
  await accounting.get('/api/v1/trip-settlements/'+externalTrip.id).expect(404);
  await sys.get('/quan-tri/van-hanh/hang-hoan').expect(200,/Đã nhận đủ/);
  await sys.get('/quan-tri/van-hanh/don-ban?ownerId='+sale.id).expect(200,new RegExp(directId));

  const anotherDraft=(await stranger.post(customerPath+'/direct-sales-order').set('X-CSRF-Token',otherToken)
    .send({...direct,creationKey:randomUUID()}).expect(201)).body;
  const anotherApi='/api/v1/sales-orders/'+anotherDraft.id;
  await sys.post(anotherApi+'/amend').set('X-CSRF-Token',sysToken)
    .send({revision:0,reason:'Quản trị cập nhật đơn của nhân viên',deliveryOn:nextDay,payment:'COD'}).expect(204);
  await sys.post(anotherApi+'/submit').set('X-CSRF-Token',sysToken).send({revision:1}).expect(204);
  await sys.post(anotherApi+'/approve').set('X-CSRF-Token',sysToken).send({revision:2}).expect(204);
});
