import test from 'node:test';
import assert from 'node:assert/strict';
import { account,login,testApp } from '../helpers/test-app.js';
import { calculateSalesAmount } from '../../shared/utils/pricing.js';
import { dateOnly,todayInVietnam } from '../../shared/utils/dates.js';
import { saveOperationsSetup } from '../../shared/services/operations.service.js';

test('NPP duyệt giá theo chi nhánh, nhóm khách và phiên bản đơn',async t=>{
  const {db,agent}=await testApp(t);
  const admin=await account(db);
  const [sales,manager,pricing,remote,finance]=await Promise.all(Array.from({length:5},()=>account(db,'SALE',admin)));
  const setup=(action,body)=>saveOperationsSetup(db,admin,action,body);
  const branch=await setup('branch',{code:'G1',name:'Chi nhánh G1'});
  const other=await setup('branch',{code:'G2',name:'Chi nhánh G2'});
  const warehouse=await setup('warehouse',{code:'K1',name:'Kho 1',branchId:branch.id});
  const team=await setup('team',{code:'D1',name:'Đội 1',branchId:branch.id});
  for (const [user,role,branchId,scope] of [[sales,'SALES',branch.id,{teamId:team.id}],
    [sales,'PRICE_APPROVER',branch.id,{}],[manager,'MANAGER',branch.id,{}],[pricing,'PRICE_APPROVER',branch.id,{}],
    [pricing,'MANAGER',branch.id,{}],[remote,'PRICE_APPROVER',other.id,{}],[finance,'ACCOUNTANT',branch.id,{}]]) {
    await setup('access',{userId:user.id,role,branchId,...scope});
  }
  const customer=await db.customer.create({data:{name:'Đại lý',phone:'0903000008',source:'test',priceGroup:'RESELLER'}});
  const point=await setup('point',{customerId:customer.id,branchId:branch.id,name:'Điểm giao',address:'12 Nguyễn Du',
    contactName:customer.name,phone:customer.phone});
  const product=await db.content.create({data:{kind:'PRODUCT',title:'Hàng có bảng giá',code:'GG01',slug:'gg01',
    summary:'',body:'',orderUnit:'CAI',groupPrices:{STANDARD:120,RESELLER:100}}});
  const sku=await setup('sku',{code:'GG01',name:product.title,contentId:product.id,baseUnit:'CAI',packUnit:'THUNG',packFactor:'10'});
  const noPrice=await setup('sku',{code:'GG02',name:'Hàng chưa có giá',baseUnit:'CAI',packUnit:'THUNG',packFactor:'10'});
  const deliveryOn=todayInVietnam();
  const create=(sellingPrice,discount=0,payment='COD',item=sku,ownerId=sales.id)=>db.salesOrder.create({data:{
    customerId:customer.id,ownerId,branchId:branch.id,teamId:team.id,warehouseId:warehouse.id,deliveryPointId:point.id,
    destination:{name:point.name},deliveryOn:dateOnly(deliveryOn),payment,total:calculateSalesAmount(1,sellingPrice,discount),
    lines:{create:{skuId:item.id,skuCode:item.code,title:item.name,position:0,quantity:1,unit:'THUNG',baseUnit:'CAI',factor:10,
      baseQuantity:10,unitPrice:sellingPrice,discountPercent:discount}}}});
  const [sale,managerSession,reviewer,away,accountant,administrator]=await Promise.all(
    [sales,manager,pricing,remote,finance,admin].map(async user=>{
      const browser=agent();
      return {browser,csrf:await login(browser,user)};
    }));
  const path=order=>'/api/v1/sales-orders/'+order.id;
  const action=(session,order,step,revision,body={})=>session.browser.post(path(order)+'/'+step)
    .set('X-CSRF-Token',session.csrf).send({revision,...body});
  const previous=await create(500);
  await action(sale,previous,'submit',0).expect(204);
  const setupPath='/quan-tri/van-hanh/thiet-lap';
  await administrator.browser.get(setupPath).expect(200).expect(/Ngưỡng chiết khấu/);
  await administrator.browser.post(setupPath+'/discount-policy').type('form').send({
    _csrf:administrator.csrf,id:branch.id,threshold:'10'}).expect(303);
  await action(managerSession,previous,'approve',1).expect(204);
  const atThreshold=await create(1000,10);
  await action(sale,atThreshold,'submit',0).expect(204);
  await action(managerSession,atThreshold,'approve',1).expect(204);
  const below=await create(899);
  await action(sale,below,'submit',0).expect(204);
  await action(managerSession,below,'approve',1).expect(409);
  const decision={reason:'Giá hỗ trợ đại lý'};
  await action(away,below,'price-review/approve',1,decision).expect(404);
  await action(sale,below,'price-review/approve',1,decision).expect(403);
  const queued=await reviewer.browser.get('/api/v1/sales-orders?priceReview=waiting').expect(200);
  assert.deepEqual(queued.body.rows.map(order=>order.id),[below.id]);
  await reviewer.browser.get('/quan-tri/van-hanh/don-ban/'+below.id).expect(200).expect(/Giá thực bán dưới ngưỡng/);
  await setup('discount-policy',{id:branch.id,threshold:'20'});
  await action(managerSession,below,'approve',1).expect(409);
  await action(reviewer,below,'price-review/approve',1,decision).expect(204);
  await action(reviewer,below,'approve',2).expect(403);
  await action(managerSession,below,'approve',2).expect(204);
  const frozen=await reviewer.browser.get(path(below)).expect(200);
  assert.equal(frozen.body.submissions[0].priceReview.threshold,'10');
  assert.equal(frozen.body.submissions[0].priceReview.priceGroup,'RESELLER');
  assert.deepEqual(frozen.body.submissions[0].priceReview.exceptions[0].reference,{amount:'100',unit:'CAI'});
  const line=frozen.body.lines[0].id;
  await action(sale,below,'amend',3,{reason:'Thay đơn giá',deliveryOn,payment:'COD',['price_'+line]:'790'}).expect(204);
  await action(sale,below,'submit',4).expect(204);
  await action(managerSession,below,'approve',5).expect(409);
  await action(reviewer,below,'price-review/return',5,{reason:'Vượt ngưỡng mới'}).expect(204);
  const returned=(await reviewer.browser.get(path(below)).expect(200)).body;
  assert.equal(returned.status,'RETURNED');
  assert.equal(returned.submissions[0].priceReview.approved,false);
  assert.equal(returned.submissions[0].priceReview.threshold,'20');
  assert.equal(returned.submissions[1].priceReview.approved,true);

  await setup('prepaid-policy',{id:branch.id,allowPrepaid:'1'});
  const unpriced=await create(1000,0,'PREPAID',noPrice);
  await action(sale,unpriced,'submit',0).expect(204);
  const receipt={amount:'1000',reference:'TT-GIA'};
  await action(accountant,unpriced,'prepayment',1,receipt).expect(409);
  await action(reviewer,unpriced,'price-review/approve',1,decision).expect(204);
  await action(accountant,unpriced,'prepayment',2,receipt).expect(204);
  await action(managerSession,unpriced,'approve',3).expect(204);

  const adminOrder=await create(1000,0,'PREPAID',noPrice,admin.id);
  const adminOrderPage='/quan-tri/van-hanh/don-ban/'+adminOrder.id;
  await action(administrator,adminOrder,'submit',0).expect(204);
  await action(administrator,adminOrder,'approve',1).expect(409);
  await administrator.browser.get(adminOrderPage).expect(200,/Duyệt giá ngoại lệ/);
  await action(administrator,adminOrder,'price-review/approve',1,decision).expect(204);
  await action(administrator,adminOrder,'approve',2).expect(409,/xác nhận đủ tiền/);
  await administrator.browser.get(adminOrderPage).expect(200,/Xác nhận đủ tiền/);
  await action(administrator,adminOrder,'prepayment',2,{amount:'999',reference:'TT-ADMIN'}).expect(400);
  await action(administrator,adminOrder,'prepayment',2,{amount:'1000',reference:'TT-ADMIN'}).expect(204);
  await administrator.browser.get(adminOrderPage).expect(200).expect(({text})=>{
    assert.match(text,/Đã nhận đủ.*Bước tiếp theo là duyệt đơn/);
    assert.match(text,/>Duyệt đơn<\/button>[\s\S]*<details class="task-panel">\s*<summary>Sửa xác nhận tiền bị ghi nhầm/);
    assert.match(text,/data-confirm="Hủy xác nhận đã nhận tiền/);
  });
  await action(administrator,adminOrder,'approve',3).expect(204);
  const approved=(await administrator.browser.get(path(adminOrder)).expect(200)).body;
  assert.equal(approved.status,'APPROVED');
  assert.equal(approved.submissions[0].decidedBy.name,admin.name);
});
