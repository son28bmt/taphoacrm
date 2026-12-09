import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { account,login,testApp } from '../helpers/test-app.js';
import { saveOperationsSetup } from '../../shared/services/operations.service.js';
import { expireStockHolds } from '../../shared/services/stock.service.js';
import { dateOnly,todayInVietnam } from '../../shared/utils/dates.js';

test('NPP hết hạn giữ chỉ giải phóng phần chưa soạn và chỉ ghi một lần',async t=>{
  const {db,agent}=await testApp(t);
  const admin=await account(db);
  const keeper=await account(db,'SALE',admin);
  const setup=(action,body)=>saveOperationsSetup(db,admin,action,body);
  const branch=await setup('branch',{code:'KT',name:'Chi nhánh kiểm thử'});
  const warehouse=await setup('warehouse',{code:'K1',name:'Kho kiểm thử',branchId:branch.id});
  const team=await setup('team',{code:'SALE',name:'Đội kiểm thử',branchId:branch.id});
  await setup('access',{role:'WAREHOUSE',userId:keeper.id,branchId:branch.id,warehouseId:warehouse.id});
  const customer=await db.customer.create({data:{name:'Khách kiểm thử',phone:'0903000001',source:'test'}});
  const point=await setup('point',{customerId:customer.id,branchId:branch.id,name:'Điểm giao',address:'12 Nguyễn Du',
    contactName:'Khách kiểm thử',phone:customer.phone});
  const sku=await setup('sku',{code:'SKU-1',name:'Hàng kiểm thử',baseUnit:'CAI'});
  await db.stockBalance.create({data:{warehouseId:warehouse.id,skuId:sku.id,onHand:20}});
  const create=()=>db.salesOrder.create({data:{customerId:customer.id,ownerId:admin.id,branchId:branch.id,teamId:team.id,
    warehouseId:warehouse.id,deliveryPointId:point.id,destination:{name:'Điểm giao'},deliveryOn:dateOnly(todayInVietnam()),
    payment:'COD',status:'APPROVED',total:100,lines:{create:{skuId:sku.id,skuCode:sku.code,title:sku.name,position:0,
      quantity:10,unit:'CAI',baseUnit:'CAI',factor:1,baseQuantity:10,unitPrice:10}}},include:{lines:true}});
  const keeperAgent=agent();
  const token=await login(keeperAgent,keeper);
  const first=await create();
  const post=(id,action,body={})=>keeperAgent.post('/api/v1/stock/orders/'+id+'/'+action).set('X-CSRF-Token',token).send(body);
  await post(first.id,'hold').expect(204);
  assert.equal((await db.salesOrder.findUniqueOrThrow({where:{id:first.id}})).holdExpiresAt,null);
  await setup('hold-policy',{id:warehouse.id,holdMinutes:'2'});
  assert.equal((await db.salesOrder.findUniqueOrThrow({where:{id:first.id}})).holdExpiresAt,null);
  const second=await create();
  await post(second.id,'hold').expect(204);
  let row=await db.salesOrder.findUniqueOrThrow({where:{id:second.id}});
  assert.ok(row.holdExpiresAt>new Date());
  await post(second.id,'pick',{revision:row.revision,['qty_'+second.lines[0].id]:'4'}).expect(204);
  assert.equal(await expireStockHolds(db,new Date(+row.holdExpiresAt-1)),0);
  const expired=new Date(+row.holdExpiresAt+1);
  const tasks=await Promise.all([expireStockHolds(db,expired),expireStockHolds(db,expired)]);
  assert.equal(tasks.reduce((sum,count)=>sum+count,0),1);
  row=await db.salesOrder.findUniqueOrThrow({where:{id:second.id},include:{lines:true}});
  assert.equal(row.holdStatus,'PARTIAL');
  assert.equal(row.holdExpiresAt,null);
  assert.equal(row.lines[0].heldQuantity.toString(),'4');
  assert.equal(row.lines[0].pickedQuantity.toString(),'4');
  const balance=await db.stockBalance.findUniqueOrThrow({where:{warehouseId_skuId:{warehouseId:warehouse.id,skuId:sku.id}}});
  assert.equal(balance.held.toString(),'14');
  assert.equal(balance.onHand.toString(),'20');
  const entry=await db.stockMovement.findFirstOrThrow({where:{type:'EXPIRE',orderId:second.id}});
  assert.equal(entry.quantity.toString(),'6');
  assert.equal(entry.actorId,null);
  assert.equal(await db.stockMovement.count({where:{type:'EXPIRE'}}),1);
  const stockPage=await keeperAgent.get('/quan-tri/van-hanh/kho').expect(200);
  assert.match(stockPage.text,/href="\/quan-tri\/van-hanh\/kho\/dieu-chinh\/moi\?warehouseId=/);
  assert.match(stockPage.text,/href="\/quan-tri\/van-hanh\/hang-hoan"/);
  const key={warehouseId_skuId:{warehouseId:warehouse.id,skuId:sku.id}};
  await db.stockBalance.update({where:key,data:{quarantined:3}});
  const movement=(data,opts={})=>keeperAgent.post('/api/v1/stock/adjustments').set('X-CSRF-Token',token)
    .send({warehouseId:warehouse.id,skuId:sku.id,reason:'Đối chiếu kiểm kê',requestKey:randomUUID(),...data,...opts});
  await movement({type:'ADJUST_OUT',quantity:'4'}).expect(409);
  await movement({type:'QUARANTINE_RELEASE',quantity:'4'}).expect(409);
  const requestKey=randomUUID();
  const [saved,replayed]=await Promise.all(Array.from({length:2},()=>movement({type:'ADJUST_IN',quantity:'2',requestKey})));
  assert.equal(saved.status,201,saved.text);
  assert.equal(replayed.status,201,replayed.text);
  assert.equal(saved.body.id,replayed.body.id);
  await movement({type:'ADJUST_IN',quantity:'3',requestKey}).expect(409);
  await movement({type:'QUARANTINE_RELEASE',quantity:'1'}).expect(201);
  await movement({type:'QUARANTINE_DISPOSE',quantity:'2'}).expect(201);
  const concurrent=await Promise.all(Array.from({length:2},()=>movement({type:'ADJUST_OUT',quantity:'4'})));
  assert.deepEqual(concurrent.map(response=>response.status).sort(),[201,409]);
  const corrected=await db.stockBalance.findUniqueOrThrow({where:key});
  assert.equal(corrected.onHand.toString(),'16');
  assert.equal(corrected.held.toString(),'14');
  assert.equal(corrected.quarantined.toString(),'0');
  assert.equal(await db.auditLog.count({where:{action:{in:['NPP_STOCK_ADJUST_IN','NPP_STOCK_ADJUST_OUT',
    'NPP_STOCK_QUARANTINE_RELEASE','NPP_STOCK_QUARANTINE_DISPOSE']}}}),4);
  const date=todayInVietnam();
  const query='?warehouseId='+warehouse.id+'&type=ADJUST_OUT&q=SKU-1&from='+date+'&to='+date;
  const ledger=await keeperAgent.get('/api/v1/stock/ledger'+query).expect(200);
  assert.equal(ledger.body.rows.length,1);
  assert.equal(ledger.body.rows[0].type,'ADJUST_OUT');
  assert.equal(ledger.body.rows[0].actor.name,keeper.name);
  await keeperAgent.get('/quan-tri/van-hanh/kho/so-bien-dong'+query).expect(200,/Điều chỉnh giảm tồn/);
  await keeperAgent.get('/api/v1/stock/ledger?warehouseId='+randomUUID()).expect(404);
});
