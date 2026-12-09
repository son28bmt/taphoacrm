import test from 'node:test';
import assert from 'node:assert/strict';
import { account,login,testApp } from '../helpers/test-app.js';
import { saveOperationsSetup } from '../../shared/services/operations.service.js';
import { dateOnly,todayInVietnam } from '../../shared/utils/dates.js';

test('NPP xác nhận tiền trả trước theo phiên bản đơn và tách quyền kế toán khỏi người duyệt',async t=>{
  const {db,agent}=await testApp(t);
  const admin=await account(db);
  const [sales,finance,manager,outside]=await Promise.all(Array.from({length:4},()=>account(db,'SALE',admin)));
  const setup=(action,body)=>saveOperationsSetup(db,admin,action,body);
  const branch=await setup('branch',{code:'CN1',name:'Chi nhánh 1'});
  const other=await setup('branch',{code:'CN2',name:'Chi nhánh 2'});
  const warehouse=await setup('warehouse',{code:'K1',name:'Kho 1',branchId:branch.id});
  const team=await setup('team',{code:'D1',name:'Đội 1',branchId:branch.id});
  await setup('access',{role:'SALES',userId:sales.id,branchId:branch.id,teamId:team.id});
  await setup('access',{role:'ACCOUNTANT',userId:sales.id,branchId:branch.id});
  await setup('access',{role:'ACCOUNTANT',userId:finance.id,branchId:branch.id});
  await setup('access',{role:'WAREHOUSE',userId:finance.id,branchId:branch.id,warehouseId:warehouse.id});
  await setup('access',{role:'MANAGER',userId:finance.id,branchId:branch.id});
  await setup('access',{role:'MANAGER',userId:manager.id,branchId:branch.id});
  await setup('access',{role:'ACCOUNTANT',userId:manager.id,branchId:branch.id});
  await setup('access',{role:'ACCOUNTANT',userId:outside.id,branchId:other.id});
  const customer=await db.customer.create({data:{name:'Khách kiểm thử',phone:'0903000001',source:'test'}});
  const point=await setup('point',{customerId:customer.id,branchId:branch.id,name:'Điểm giao',address:'12 Nguyễn Du',
    contactName:customer.name,phone:customer.phone});
  const sku=await setup('sku',{code:'TT-SKU',name:'Hàng trả trước',baseUnit:'CAI'});
  await db.stockBalance.create({data:{warehouseId:warehouse.id,skuId:sku.id,onHand:10}});
  const deliveryOn=todayInVietnam();
  const create=(payment='PREPAID',prepaidDeclared=null)=>db.salesOrder.create({data:{customerId:customer.id,ownerId:sales.id,branchId:branch.id,
    teamId:team.id,warehouseId:warehouse.id,deliveryPointId:point.id,destination:{name:point.name},
    deliveryOn:dateOnly(deliveryOn),payment,prepaidDeclared,total:'150000001',
    lines:{create:{skuId:sku.id,skuCode:sku.code,title:sku.name,position:0,quantity:1,unit:'CAI',baseUnit:'CAI',
      factor:1,baseQuantity:1,unitPrice:'150000001'}}}});
  const [salesSession,financeSession,managerSession,outsideSession,adminSession]=await Promise.all(
    [sales,finance,manager,outside,admin].map(async user=>{
      const browser=agent();
      return {browser,csrf:await login(browser,user)};
    }));
  const path=id=>'/api/v1/sales-orders/'+id;
  const post=(session,order,action,revision,body={})=>session.browser.post(path(order.id)+'/'+action)
    .set('X-CSRF-Token',session.csrf).send({revision,...body});
  const first=await create('PREPAID','50000001');
  await post(salesSession,first,'submit',0).expect(400);
  await adminSession.browser.get('/quan-tri/van-hanh/thiet-lap').expect(200).expect(/Nhận đơn trả trước/);
  await adminSession.browser.post('/quan-tri/van-hanh/thiet-lap/prepaid-policy').type('form')
    .send({_csrf:adminSession.csrf,id:branch.id,allowPrepaid:'1'}).expect(303);
  await post(salesSession,first,'submit',0).expect(204);
  const countFor=async ({browser})=>(await browser.get('/api/v1/work-counts').expect(200)).body.orders;
  assert.equal(await countFor(salesSession),0);
  assert.equal(await countFor(financeSession),1);
  const html='/quan-tri/van-hanh/don-ban/'+first.id;
  await financeSession.browser.get(html).expect(200).expect(/Xác nhận đủ tiền/).expect(/100\.000\.000 đ/);
  assert.equal((await db.salesOrderSubmission.findFirstOrThrow({where:{orderId:first.id}})).snapshot.prepaidDeclared,'50000001');
  await managerSession.browser.get(html).expect(200).expect(/Chờ kế toán xác nhận/);
  await post(managerSession,first,'approve',1).expect(409);
  const receipt={amount:'150000001',reference:'BANK-123'};
  await post(outsideSession,first,'prepayment',1,receipt).expect(404);
  await post(salesSession,first,'prepayment',1,receipt).expect(403);
  await post(financeSession,first,'prepayment',1,{...receipt,amount:'150000000'}).expect(400);
  await post(financeSession,first,'prepayment',1,{...receipt,amount:'50000001'}).expect(400);
  await post(financeSession,first,'prepayment',1,receipt).expect(204);
  assert.equal(await countFor(financeSession),0);
  assert.equal(await countFor(managerSession),1);
  await post(financeSession,first,'prepayment',1,receipt).expect(204);
  await post(financeSession,first,'approve',2).expect(403);
  await post(managerSession,first,'return',2,{reason:'Sửa đơn thử'}).expect(409);
  await post(managerSession,first,'approve',2).expect(204);
  await post(managerSession,first,'cancel',3,{reason:'Hủy đơn thử'}).expect(409);
  await post(salesSession,first,'amend',3,{reason:'Sửa đơn thử',deliveryOn,payment:'COD'}).expect(409);
  await post(financeSession,first,'prepayment/reverse',3,{reason:'Đã hoàn tiền'}).expect(409);
  await managerSession.browser.get(html).expect(200).expect(/BANK-123/);
  const second=await create();
  await post(salesSession,second,'submit',0).expect(204);
  await post(financeSession,second,'prepayment',1,receipt).expect(409);
  await post(financeSession,second,'prepayment',1,{...receipt,reference:'BANK-124'}).expect(204);
  await post(financeSession,second,'prepayment/reverse',2,{reason:'Đã hoàn tiền'}).expect(204);
  await post(managerSession,second,'approve',3).expect(409);
  await post(managerSession,second,'return',3,{reason:'Sửa rồi gửi lại'}).expect(204);
  await post(salesSession,second,'submit',4).expect(204);
  await post(managerSession,second,'approve',5).expect(409);
  const versions=await db.salesOrderSubmission.findMany({where:{orderId:second.id},orderBy:{version:'asc'},include:{prepayment:true}});
  assert.equal(versions[0].prepayment.reversalNote,'Đã hoàn tiền');
  assert.equal(versions[1].prepayment,null);
  assert.equal(await db.salesOrderPrepayment.count(),2);
  await post(salesSession,await create('CREDIT'),'submit',0).expect(400);
  await post(salesSession,first,'refund/request',3,{reason:'Khách xin hủy'}).expect(403);
  const stockPath='/api/v1/stock/orders/'+first.id+'/hold';
  const hold=()=>financeSession.browser.post(stockPath).set('X-CSRF-Token',financeSession.csrf).send({});
  await hold().expect(204);
  const balance=()=>db.stockBalance.findUniqueOrThrow({where:{warehouseId_skuId:{warehouseId:warehouse.id,skuId:sku.id}}});
  assert.equal((await balance()).held.toString(),'1');
  await post(managerSession,first,'refund/request',4,{reason:'Khách xin hủy'}).expect(204);
  assert.equal((await db.salesOrder.findUniqueOrThrow({where:{id:first.id}})).status,'REFUND_PENDING');
  assert.equal((await balance()).held.toString(),'0');
  await hold().expect(409);
  await post(managerSession,first,'refund/confirm',5,{amount:receipt.amount,reference:'RF-123'}).expect(403);
  await post(managerSession,first,'refund/withdraw',5,{reason:'Khách tiếp tục mua'}).expect(403);
  await post(financeSession,first,'refund/withdraw',5,{reason:'Khách tiếp tục mua'}).expect(204);
  assert.equal((await db.salesOrder.findUniqueOrThrow({where:{id:first.id}})).status,'APPROVED');
  await post(managerSession,first,'refund/request',6,{reason:'Khách xin hủy lần cuối'}).expect(204);
  await financeSession.browser.get(html).expect(200).expect(/Xác nhận hoàn tiền và hủy đơn/);
  await post(financeSession,first,'refund/confirm',7,{amount:'1',reference:'RF-123'}).expect(400);
  const refund={amount:receipt.amount,reference:'RF-123'};
  await post(financeSession,first,'refund/confirm',7,refund).expect(204);
  await post(financeSession,first,'refund/confirm',7,refund).expect(204);
  const refunded=await db.salesOrder.findUniqueOrThrow({where:{id:first.id},include:{submissions:{include:{prepayment:true}}}});
  assert.equal(refunded.status,'CANCELLED');
  assert.equal(refunded.submissions[0].status,'APPROVED');
  assert.equal(refunded.submissions[0].prepayment.refundReference,'RF-123');
  assert.equal(refunded.submissions[0].prepayment.refundRequestedById,manager.id);
});
