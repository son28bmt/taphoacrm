import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { account,login,testApp } from '../helpers/test-app.js';
import { saveOperationsSetup } from '../../shared/services/operations.service.js';
import { dateOnly,todayInVietnam } from '../../shared/utils/dates.js';

test('NPP giữ hạn mức đồng thời, chốt giao thiếu và hoàn khoản trả trước còn lại',async t=>{
  const {db,agent}=await testApp(t);
  const admin=await account(db);
  const [sales,manager,finance,driver]=await Promise.all(Array.from({length:4},()=>account(db,'SALE',admin)));
  const setup=(action,body)=>saveOperationsSetup(db,admin,action,body);
  const branch=await setup('branch',{code:'CN1',name:'Chi nhánh 1'});
  const warehouse=await setup('warehouse',{code:'K1',name:'Kho 1',branchId:branch.id});
  const team=await setup('team',{code:'D1',name:'Đội 1',branchId:branch.id});
  const vehicle=await setup('vehicle',{branchId:branch.id,plate:'43C-12345',name:'Xe kiểm thử'});
  for (const [user,role,scope] of [[sales,'SALES',{teamId:team.id}],[manager,'MANAGER',{}],
    [finance,'ACCOUNTANT',{}],[finance,'WAREHOUSE',{warehouseId:warehouse.id}],[finance,'DISPATCHER',{warehouseId:warehouse.id}],
    [driver,'DRIVER',{}]]) {
    await setup('access',{userId:user.id,role,branchId:branch.id,...scope});
  }
  const customer=await db.customer.create({data:{name:'Khách công nợ',phone:'0903000004',source:'test'}});
  const point=await setup('point',{customerId:customer.id,branchId:branch.id,name:'Điểm giao',address:'12 Nguyễn Du',
    contactName:customer.name,phone:customer.phone});
  const sku=await setup('sku',{code:'CN-SKU',name:'Hàng kiểm thử',baseUnit:'CAI'});
  await db.stockBalance.create({data:{warehouseId:warehouse.id,skuId:sku.id,onHand:20}});
  const deliveryOn=dateOnly(todayInVietnam());
  const create=(payment='CREDIT')=>db.salesOrder.create({data:{customerId:customer.id,ownerId:sales.id,branchId:branch.id,teamId:team.id,
    warehouseId:warehouse.id,deliveryPointId:point.id,destination:{name:point.name},deliveryOn,payment,total:60,
    lines:{create:{skuId:sku.id,skuCode:sku.code,title:sku.name,position:0,quantity:10,unit:'CAI',baseUnit:'CAI',factor:1,
      baseQuantity:10,unitPrice:6}}},include:{lines:true}});
  const [sale,approver,accountant,courier,administrator]=await Promise.all([sales,manager,finance,driver,admin].map(async user=>{
    const browser=agent();
    const token=await login(browser,user);
    return {browser,post:(path,body)=>browser.post(path).set('X-CSRF-Token',token).send(body),token};
  }));
  const url=order=>'/api/v1/sales-orders/'+order.id;
  const action=(session,order,name,revision,body={})=>session.post(url(order)+'/'+name,{revision,...body});
  const first=await create();
  const second=await create();
  await action(sale,first,'submit',0).expect(400);
  const setupPath='/quan-tri/van-hanh/thiet-lap';
  await administrator.browser.get(setupPath+'?customerId='+customer.id).expect(200).expect(/Hạn mức công nợ của/);
  await administrator.browser.post(setupPath+'/credit-limit').type('form').send({_csrf:administrator.token,
    customerId:customer.id,branchId:branch.id,limitAmount:'100'}).expect(303);
  const creditAccount=await db.creditAccount.findFirstOrThrow({where:{customerId:customer.id}});
  const openingPath='/quan-tri/van-hanh/cong-no-dau-ky/'+creditAccount.id;
  const opening={asOf:todayInVietnam(),amount:'45',reference:'CHOT-001'};
  const writeOpening=(session,path,body)=>session.browser.post(openingPath+'/'+path).type('form').send({_csrf:session.token,...body});
  await sale.browser.get(openingPath).expect(403);
  await administrator.browser.get(openingPath).expect(200);
  await accountant.browser.get(openingPath).expect(200,/Ghi số dư đầu kỳ/);
  const duplicates=await Promise.all([1,2].map(()=>writeOpening(administrator,'ghi-so-du',opening)));
  assert.deepEqual(duplicates.map(response=>response.status),[303,303]);
  await writeOpening(accountant,'ghi-so-du',{...opening,amount:'46'}).expect(409);
  await accountant.browser.get('/quan-tri/van-hanh/bao-cao').expect(200,/Khách công nợ[\s\S]*45 đ/);
  await action(sale,first,'submit',0).expect(204);
  await action(sale,second,'submit',0).expect(204);
  await action(approver,first,'approve',1).expect(409,/vượt hạn mức/i);
  await writeOpening(accountant,'thu-no',{amount:'46',reference:'PT-001'}).expect(400);
  const openingReceipt={amount:'45',reference:'PT-001'};
  await writeOpening(accountant,'thu-no',openingReceipt).expect(303);
  await writeOpening(accountant,'thu-no',openingReceipt).expect(303);
  assert.equal(await db.creditOpeningReceipt.count(),1);
  await accountant.browser.get(openingPath).expect(200,/PT-001/);
  const approvals=await Promise.all([first,second].map(order=>action(approver,order,'approve',1)));
  assert.deepEqual(approvals.map(response=>response.status).sort(),[204,409]);
  const [approved,waiting]=approvals[0].status===204?[first,second]:[second,first];
  await action(accountant,approved,'credit/receipt',2,{amount:'1',reference:'CN-001'}).expect(400);
  await action(accountant,approved,'credit/reconcile',2).expect(409);
  await action(sale,approved,'credit/receipt',2,{amount:'1',reference:'CN-001'}).expect(403);
  const trip=await db.deliveryTrip.create({data:{warehouseId:warehouse.id,vehicleId:vehicle.id,driverId:driver.id,
    day:deliveryOn,shift:'AM',routeName:'Giao công nợ',status:'HANDED_OFF'}});
  const lineId=approved.lines[0].id;
  await db.salesOrderLine.update({where:{id:lineId},data:{issuedQuantity:10}});
  const stop=await db.deliveryStop.create({data:{orderId:approved.id,tripId:trip.id,position:1,
    lines:{create:{orderLineId:lineId,quantity:10,issued:10}}}});
  const report='/api/v1/delivery-trips/'+trip.id+'/stops/'+stop.id+'/confirmation';
  const confirmation={requestKey:randomUUID(),reason:'Khách nhận 7',declaredCod:'0',['qty_'+lineId]:'7'};
  await courier.post(report,{...confirmation,declaredCod:'42'}).expect(400);
  const delivery=await courier.post(report,confirmation).expect(201);
  const summary=()=>accountant.browser.get(url(approved)).expect(200).then(response=>response.body);
  assert.equal((await summary()).credit.receivable,'42');
  await action(accountant,approved,'credit/reconcile',2).expect(409);
  await action(accountant,approved,'credit/receipt',2,{amount:'43',reference:'CN-001'}).expect(400);
  await accountant.browser.get('/quan-tri/van-hanh/don-ban/'+approved.id).expect(200).expect(/Ghi nhận thu công nợ/);
  const receipt={amount:'20',reference:'CN-001'};
  await action(accountant,approved,'credit/receipt',2,receipt).expect(204);
  await action(accountant,approved,'credit/receipt',2,receipt).expect(204);
  assert.equal(await db.creditReceipt.count(),1);
  await accountant.post('/api/v1/stock/returns/'+delivery.body.id,{requestKey:randomUUID(),reference:'Nhận hàng hoàn',
    ['sellable_'+lineId]:'3'}).expect(201);
  await action(accountant,approved,'credit/reconcile',3).expect(204);
  const after=(await summary()).credit;
  assert.equal(after.commitment.finalAmount,'42');
  assert.equal(after.commitment.balance,'22');
  assert.equal(after.available,'78');
  const financialReport=await accountant.browser.get('/quan-tri/van-hanh/bao-cao').expect(200);
  assert.match(financialReport.text,/Công nợ hiện tại theo khách/);
  assert.match(financialReport.text,/Khách công nợ[\s\S]*22 đ/);
  await action(approver,waiting,'approve',1).expect(204);
  await action(approver,waiting,'cancel',2,{reason:'Khách xin hủy đơn'}).expect(204);
  assert.equal((await summary()).credit.available,'78');
  await action(accountant,approved,'credit/receipt',4,{amount:'22',reference:'CN-002'}).expect(204);
  assert.equal((await summary()).credit.available,'100');

  const nextDay=dateOnly(new Date(+deliveryOn+86_400_000).toISOString().slice(0,10));
  const makeTrip=(day,shift,status)=>db.deliveryTrip.create({data:{warehouseId:warehouse.id,vehicleId:vehicle.id,driverId:driver.id,
    day,shift,routeName:'Giao không đủ đơn',status}});
  const issue=async(order,trip,quantity)=>{
    const orderLineId=order.lines[0].id;
    await db.salesOrderLine.update({where:{id:orderLineId},data:{issuedQuantity:quantity}});
    return db.deliveryStop.create({data:{orderId:order.id,tripId:trip.id,position:1,
      lines:{create:{orderLineId,quantity,issued:quantity}}}});
  };
  const confirm=(order,stop,count)=>courier.post('/api/v1/delivery-trips/'+stop.tripId+'/stops/'+stop.id+'/confirmation',
    {requestKey:randomUUID(),reason:'Khách nhận một phần',declaredCod:'0',['qty_'+order.lines[0].id]:String(count)}).expect(201);
  const receive=(order,id,count)=>accountant.post('/api/v1/stock/returns/'+id,{requestKey:randomUUID(),reference:'Nhận hàng hoàn',
    ['sellable_'+order.lines[0].id]:String(count)}).expect(201);
  const partial=await create();
  await action(sale,partial,'submit',0).expect(204);
  await action(approver,partial,'approve',1).expect(204);
  const departed=await makeTrip(deliveryOn,'PM','HANDED_OFF');
  const deliveredStop=await issue(partial,departed,8);
  const pending=await makeTrip(nextDay,'AM','READY');
  const pendingStop=await db.deliveryStop.create({data:{orderId:partial.id,tripId:pending.id,position:1,
    lines:{create:{orderLineId:partial.lines[0].id,quantity:2}}}});
  await db.salesOrderLine.update({where:{id:partial.lines[0].id},data:{heldQuantity:2,pickedQuantity:2,allocatedQuantity:2}});
  await db.stockBalance.update({where:{warehouseId_skuId:{warehouseId:warehouse.id,skuId:sku.id}},data:{held:2}});
  const closeReason={reason:'Khách dừng nhận phần chưa xuất'};
  await action(approver,partial,'credit/close',2,closeReason).expect(409);
  const partialDelivery=await confirm(partial,deliveredStop,6);
  await action(approver,partial,'credit/close',2,closeReason).expect(409);
  await receive(partial,partialDelivery.body.id,2);
  await action(accountant,partial,'credit/reconcile',2).expect(409);
  await action(accountant,partial,'credit/close',2,closeReason).expect(403);
  await approver.browser.get('/quan-tri/van-hanh/don-ban/'+partial.id).expect(200).expect(/Dừng giao phần còn lại/);
  await action(approver,partial,'credit/close',2,closeReason).expect(204);
  await action(approver,partial,'credit/close',2,closeReason).expect(204);
  assert.equal((await db.salesOrder.findUniqueOrThrow({where:{id:partial.id}})).status,'CLOSED');
  assert.equal(await db.deliveryStop.count({where:{id:deliveredStop.id}}),1);
  assert.equal(await db.deliveryStop.count({where:{id:pendingStop.id}}),0);
  assert.equal((await db.deliveryTrip.findUniqueOrThrow({where:{id:pending.id}})).status,'DRAFT');
  assert.equal((await db.stockBalance.findUniqueOrThrow({where:{warehouseId_skuId:{warehouseId:warehouse.id,skuId:sku.id}}})).held.toString(),'0');
  await accountant.post('/api/v1/stock/orders/'+partial.id+'/hold',{}).expect(409);
  await action(accountant,partial,'credit/reconcile',3).expect(204);
  const partialSummary=(await accountant.browser.get(url(partial)).expect(200)).body.credit;
  assert.equal(partialSummary.commitment.finalAmount,'36');
  assert.equal(partialSummary.available,'64');
  await action(accountant,partial,'credit/receipt',4,{amount:'36',reference:'CN-003'}).expect(204);

  await setup('prepaid-policy',{id:branch.id,allowPrepaid:'1'});
  const prepaid=await create('PREPAID');
  await action(sale,prepaid,'submit',0).expect(204);
  await action(accountant,prepaid,'prepayment',1,{amount:'60',reference:'TT-01'}).expect(204);
  await action(approver,prepaid,'approve',2).expect(204);
  const prepaidStop=await issue(prepaid,await makeTrip(nextDay,'PM','HANDED_OFF'),8);
  await action(approver,prepaid,'refund/request',3,closeReason).expect(409);
  const prepaidDelivery=await confirm(prepaid,prepaidStop,6);
  await action(approver,prepaid,'refund/request',3,closeReason).expect(409);
  await receive(prepaid,prepaidDelivery.body.id,2);
  await action(approver,prepaid,'refund/request',3,closeReason).expect(204);
  await action(accountant,prepaid,'refund/confirm',4,{amount:'60',reference:'HT-01'}).expect(400);
  await accountant.browser.get('/quan-tri/van-hanh/don-ban/'+prepaid.id).expect(200).expect(/Xác nhận hoàn tiền và chốt giao hàng/);
  await action(accountant,prepaid,'refund/confirm',4,{amount:'24',reference:'HT-01'}).expect(204);
  await action(accountant,prepaid,'refund/confirm',4,{amount:'24',reference:'HT-01'}).expect(204);
  const paidOrder=(await accountant.browser.get(url(prepaid)).expect(200)).body;
  assert.equal(paidOrder.status,'CLOSED');
  assert.equal(paidOrder.submissions[0].prepayment.refundAmount,'24');
  assert.equal(paidOrder.submissions[0].prepayment.amount,'60');
  assert.equal(await db.deliveryConfirmation.count({where:{stopId:prepaidStop.id}}),1);

  const retryDay=new Date(+nextDay+86_400_000);
  const retryPath='/api/v1/delivery-trips/'+trip.id+'/stops/'+stop.id+'/retry';
  const confirmedOrder=await db.salesOrder.findUniqueOrThrow({where:{id:approved.id}});
  const retryInput={revision:confirmedOrder.revision,day:retryDay.toISOString().slice(0,10),shift:'AM',reason:'Khách hẹn nhận ba món còn lại'};
  await courier.post(retryPath,retryInput).expect(403);
  await setup('credit-limit',{customerId:customer.id,branchId:branch.id,limitAmount:'10'});
  await accountant.post(retryPath,retryInput).expect(409,/Hạn mức hiện tại không đủ/);
  await setup('credit-limit',{customerId:customer.id,branchId:branch.id,limitAmount:'100'});
  await accountant.post(retryPath,retryInput).expect(204);
  await accountant.post(retryPath,retryInput).expect(409);
  const renewed=(await summary()).credit;
  assert.equal(renewed.commitment.balance,'18');
  assert.equal(renewed.commitment.finalAmount,null);
  const stockPath='/api/v1/stock/orders/'+approved.id;
  const stock=()=>accountant.browser.get(stockPath).expect(200).then(response=>response.body);
  await accountant.post(stockPath+'/hold',{}).expect(204);
  await accountant.post(stockPath+'/pick',{revision:(await stock()).revision,['qty_'+lineId]:'3'}).expect(204);
  await accountant.post(stockPath+'/issue',{requestKey:randomUUID(),revision:(await stock()).revision,
    reference:'Xuất thiếu liên kết',['qty_'+lineId]:'1'}).expect(409);
  const retryTrip=await makeTrip(retryDay,'AM','DRAFT');
  const retryApi='/api/v1/delivery-trips/'+retryTrip.id;
  const suggested=(await accountant.browser.get(retryApi).expect(200)).body.candidates;
  assert.equal(suggested.find(item=>item.id===approved.id).retry.id,delivery.body.id);
  await accountant.post(retryApi+'/stop',{revision:0,orderId:approved.id,['qty_'+lineId]:'1'}).expect(409);
  await accountant.post(retryApi+'/stop',{revision:0,orderId:approved.id,retryOfId:delivery.body.id,['qty_'+lineId]:'3'}).expect(204);
  const retryPlan=(await accountant.browser.get(retryApi).expect(200)).body.trip;
  const retryStop=retryPlan.stops[0];
  assert.equal(retryStop.retryOf.stop.trip.id,trip.id);
  await accountant.post(retryApi+'/ready',{revision:retryPlan.revision}).expect(204);
  await accountant.post(stockPath+'/issue',{requestKey:randomUUID(),revision:(await stock()).revision,stopId:retryStop.id,
    reference:'Xuất đủ ba món giao lại',['qty_'+lineId]:'3'}).expect(201);
  const ready=(await accountant.browser.get(retryApi).expect(200)).body.trip;
  await accountant.post(retryApi+'/handoff',{revision:ready.revision}).expect(204);
  await confirm(approved,retryStop,3);
  const arrived=await summary();
  assert.equal(arrived.credit.delivered,'60');
  assert.equal(arrived.credit.receivable,'18');
  await action(accountant,approved,'credit/reconcile',arrived.revision).expect(204);
  assert.equal((await summary()).credit.commitment.finalAmount,'60');
});
