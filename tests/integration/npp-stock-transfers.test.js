import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { account,field,login,testApp } from '../helpers/test-app.js';
import { saveOperationsSetup } from '../../shared/services/operations.service.js';

test('chuyển kho tách tồn, giới hạn quyền và đối chiếu số thực nhận',async t=>{
  const {db,agent}=await testApp(t);
  const admin=await account(db);
  const setup=(action,body)=>saveOperationsSetup(db,admin,action,body);
  const warehouses=[];
  const keepers=[];
  for (const code of ['A','B','C']) {
    const branch=await setup('branch',{code:'CN-'+code,name:'Chi nhánh '+code});
    const warehouse=await setup('warehouse',{code:'K-'+code,name:'Kho '+code,branchId:branch.id});
    const actor=await account(db,'SALE',admin);
    await setup('access',{role:'WAREHOUSE',userId:actor.id,branchId:branch.id,warehouseId:warehouse.id});
    const browser=agent();
    const token=await login(browser,actor);
    warehouses.push(warehouse.id);
    keepers.push({get:url=>browser.get(url),post:(url,body)=>browser.post(url).type('form').send({_csrf:token,...body})});
  }
  const [a,b,c]=keepers;
  const [sourceId,destinationId,unrelatedId]=warehouses;
  const first=await setup('sku',{code:'GAO',name:'Gạo thơm',baseUnit:'KG'});
  const second=await setup('sku',{code:'MUOI',name:'Muối biển',baseUnit:'KG'});
  await db.stockBalance.createMany({data:[
    {warehouseId:sourceId,skuId:first.id,onHand:60,held:5,quarantined:2},
    {warehouseId:sourceId,skuId:second.id,onHand:5},
    {warehouseId:destinationId,skuId:first.id,onHand:10},
    {warehouseId:unrelatedId,skuId:first.id,onHand:120}
  ]});
  async function balances(skuId) {
    const values=await db.stockBalance.findMany({where:{skuId}});
    return warehouses.map(id=>values.find(value=>value.warehouseId===id)?.onHand.toString()??null);
  }
  const root='/quan-tri/van-hanh/kho/chuyen-kho';
  const page=await a.get(root+'/moi').expect(200,/data-sku-picker/).expect(/Lưu phiếu đang soạn/);
  const products=(await a.get(root+'/mat-hang?warehouseId='+sourceId+'&q=GAO').expect(200)).body;
  assert.deepEqual(products.map(row=>[row.code,row.available]),[['GAO','53']]);
  await b.get(root+'/mat-hang?warehouseId='+sourceId).expect(403);
  const draft={sourceId,destinationId,requestKey:field(page,'requestKey'),reference:'CK-001',
    lines:JSON.stringify([{skuId:first.id,quantity:'50'}])};
  await a.post(root+'/moi',{...draft,destinationId:sourceId.toUpperCase()}).expect(400,/phải khác nhau/);
  const [created,replayed]=await Promise.all([a.post(root+'/moi',draft).expect(303),a.post(root+'/moi',draft).expect(303)]);
  const location=created.headers.location;
  assert.equal(replayed.headers.location,location);
  assert.equal(await db.stockTransfer.count(),1);
  assert.deepEqual(await balances(first.id),['60','10','120']);
  await a.get(location).expect(200,/Xác nhận gửi/);
  await b.get(location).expect(200).expect(({text})=>assert.doesNotMatch(text,/Xác nhận gửi/));
  await c.get(location).expect(404);
  await b.post(location+'/gui',{revision:'0'}).expect(403);
  await a.post(location+'/gui',{revision:'0'}).expect(303);
  assert.deepEqual(await balances(first.id),['10','10','120']);
  await a.post(location+'/huy',{revision:'1'}).expect(409);
  const qty='qty_'+first.id;
  const receipt={revision:'1',[qty]:'47'};
  await a.post(location+'/nhan',receipt).expect(403);
  await b.get(location).expect(200,/Xác nhận nhận hàng/);
  await b.post(location+'/nhan',{revision:'1'}).expect(400,/từng dòng/);
  await b.post(location+'/nhan',receipt).expect(400,/Nhập lý do chênh lệch/);
  const doubleReceipt=await Promise.all([
    b.post(location+'/nhan',{...receipt,note:'Thiếu 3 kg'}),
    b.post(location+'/nhan',{...receipt,note:'Thiếu 3 kg'})
  ]);
  assert.deepEqual(doubleReceipt.map(row=>row.status).sort(),[303,409]);
  assert.deepEqual(await balances(first.id),['10','57','120']);
  await a.get(root+'?status=DISCREPANCY').expect(200,/1 phiếu lệch cần đối chiếu/).expect(/CK-001/);
  await b.get('/quan-tri').expect(200,/phiếu chuyển kho/);
  await c.get(root).expect(200).expect(({text})=>assert.doesNotMatch(text,/CK-001/));
  await a.get(location).expect(200,/Thiếu 3/).expect(/Mở phiếu kiểm kho gửi/);
  const adminBrowser=agent();
  await login(adminBrowser,admin);
  await adminBrowser.get(location).expect(200,/Hoàn tất đối chiếu/);
  const reconciliation={revision:'2',[qty]:'3',note:'Đã kiểm thấy 3 kg tại kho gửi'};
  await b.post(location+'/doi-chieu',reconciliation).expect(403);
  await a.post(location+'/doi-chieu',{...reconciliation,[qty]:'4'}).expect(400,/vượt lượng thiếu/);
  await a.post(location+'/doi-chieu',reconciliation).expect(303);
  await a.post(location+'/doi-chieu',reconciliation).expect(409);
  assert.deepEqual(await balances(first.id),['13','57','120']);
  await a.get(root+'?status=DISCREPANCY').expect(200,/Không có phiếu/);
  await a.get('/quan-tri/van-hanh/kho/so-bien-dong?type=TRANSFER_RETURN').expect(200,/Xem phiếu chuyển kho/);
  await a.get(location).expect(200,/Đã đối chiếu/);
  const source=await db.stockBalance.findUniqueOrThrow({where:{warehouseId_skuId:{warehouseId:sourceId,skuId:first.id}}});
  assert.deepEqual([source.held.toString(),source.quarantined.toString()],['5','2']);
  const transferId=location.split('/').at(-1);
  const movements=await db.stockMovement.findMany({where:{transferId}});
  assert.deepEqual(Object.fromEntries(movements.map(row=>[row.type,[row.warehouseId,row.quantity.toString()]])),
    {TRANSFER_OUT:[sourceId,'50'],TRANSFER_IN:[destinationId,'47'],TRANSFER_RETURN:[sourceId,'3']});

  const newDraft=(reference,lines)=>a.post(root+'/moi',{...draft,reference,requestKey:randomUUID(),lines:JSON.stringify(lines)});
  const insufficient=(await newDraft('CK-002',[{skuId:first.id,quantity:'6'},{skuId:second.id,quantity:'9'}]).expect(303)).headers.location;
  await a.post(insufficient+'/gui',{revision:'0'}).expect(409,/không đủ tồn/);
  assert.deepEqual(await balances(first.id),['13','57','120']);
  assert.deepEqual(await balances(second.id),['5',null,null]);
  await a.post(insufficient+'/huy',{revision:'0'}).expect(303);
  await a.get(insufficient).expect(200,/Đã hủy/);

  const full=(await newDraft('CK-003',[{skuId:second.id,quantity:'2,5'}]).expect(303)).headers.location;
  await a.post(full+'/gui',{revision:'0'}).expect(303);
  await b.post(full+'/nhan',{revision:'1',['qty_'+second.id]:'2,5'}).expect(303);
  await b.get(full).expect(200,/Đã nhận đủ/);
  assert.deepEqual(await balances(second.id),['2.5','2.5',null]);
  await b.get(root+'/mat-hang?warehouseId='+destinationId+'&q=MUOI').expect(200).expect(({body})=>assert.equal(body[0].available,'2.5'));

  const excess=(await newDraft('CK-004',[{skuId:second.id,quantity:'1'},{skuId:first.id,quantity:'1'}]).expect(303)).headers.location;
  await a.post(excess+'/gui',{revision:'0'}).expect(303);
  await b.post(excess+'/nhan',{revision:'1',['qty_'+second.id]:'2',[qty]:'0',note:'Lệch hai mặt hàng'}).expect(303);
  assert.deepEqual(await balances(second.id),['1.5','3.5',null]);
  assert.deepEqual(await balances(first.id),['12','57','120']);
  await b.get(excess).expect(200,/Thừa 1/).expect(/Thiếu 1/);
  await a.post(excess+'/doi-chieu',{revision:'2',[qty]:'0',note:'Xác nhận mất 1 kg, kiểm kê riêng phần thừa'}).expect(303);
  assert.deepEqual(await balances(first.id),['12','57','120']);
});
