import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { account,login,testApp } from '../helpers/test-app.js';
import { saveOperationsSetup } from '../../shared/services/operations.service.js';
import { dateOnly,todayInVietnam } from '../../shared/utils/dates.js';

test('Sale được giao tuyến, bán trong tồn và đối soát tiền hàng với quyền riêng',async t=>{
  const {db,agent}=await testApp(t);
  const admin=await account(db);
  const [manager,accountant,sale,other]=await Promise.all(Array.from({length:4},()=>account(db,'SALE',admin)));
  const setup=(action,body)=>saveOperationsSetup(db,admin,action,body);
  const branch=await setup('branch',{code:'TT',name:'Chi nhánh thị trường'});
  const warehouse=await setup('warehouse',{code:'K1',name:'Kho thị trường',branchId:branch.id});
  const team=await setup('team',{code:'S1',name:'Đội thị trường',branchId:branch.id});
  for (const [person,role,teamId] of [[manager,'MANAGER'],[accountant,'ACCOUNTANT'],[accountant,'PRICE_APPROVER'],
    [sale,'SALES',team.id],[sale,'FIELD_SALES'],[other,'SALES',team.id],[other,'FIELD_SALES']]) {
    await setup('access',{userId:person.id,branchId:branch.id,role,teamId});
  }
  const zone=await setup('zone',{branchId:branch.id,code:'ZN',name:'Khu thị trường'});
  const route=await setup('route',{zoneId:zone.id,code:'T1',name:'Tuyến chào mì'});
  const customer=await db.customer.create({data:{name:'Cửa hàng Linh',phone:'0903112233',source:'test',zoneId:zone.id}});
  const sku=await setup('sku',{code:'MI',name:'Mì thùng',baseUnit:'GOI',packUnit:'THUNG',packFactor:'20'});
  await db.stockBalance.create({data:{warehouseId:warehouse.id,skuId:sku.id,onHand:220,held:20}});
  await db.skuStandardCost.create({data:{skuId:sku.id,baseCost:2000}});
  async function client(user) {
    const browser=agent();
    const token=await login(browser,user);
    return {get:path=>browser.get(path),post:(path,body)=>browser.post(path).type('form').send({_csrf:token,...body})};
  }
  const [owner,finance,seller,stranger]=await Promise.all([manager,accountant,sale,other].map(client));
  const root='/quan-tri/van-hanh/sale';
  const tour=await owner.post(root+'/tuyen',{saleId:sale.id,routeId:route.id}).expect(303);
  const tourPath=tour.headers.location.split('?')[0];
  await seller.get(tourPath).expect(200,/Cửa hàng Linh/);
  await stranger.get(tourPath).expect(404);
  await stranger.get('/quan-tri/van-hanh/don-ban/truc-tiep/'+customer.id).expect(404);
  await seller.get('/quan-tri/van-hanh/don-ban/truc-tiep/'+customer.id).expect(200,/Cửa hàng Linh/);
  await seller.post(tourPath+'/ghe-khach',{customerId:customer.id,outcome:'INTERESTED',note:'Khách muốn nhập mì'}).expect(303);
  await owner.get(tourPath).expect(200,/Khách muốn nhập mì/);
  const handovers=root+'/giao-hang';
  await owner.get(handovers+'/moi').expect(200,/Chọn kho/);
  await owner.get(handovers+'/mat-hang?warehouseId='+warehouse.id+'&q=MI').expect(200).expect(({body})=>{
    assert.equal(body[0].available,'200');
    assert.ok(body[0].units.some(unit=>unit.unit==='THUNG'));
  });
  await stranger.get(handovers+'/mat-hang?warehouseId='+warehouse.id).expect(403);
  const today=todayInVietnam();
  const endsOn=new Date(+dateOnly(today)+9*86400000).toISOString().slice(0,10);
  const draft={warehouseId:warehouse.id,saleId:sale.id,reference:'GIAO-MI-01',endsOn,targetRevenue:'1500000',
    lines:JSON.stringify([{skuId:sku.id,unit:'THUNG',quantity:'10',unitCharge:'100000',floorPrice:'130000'}])};
  const created=await owner.post(handovers+'/moi',draft).expect(303);
  const path=created.headers.location.split('?')[0];
  const id=path.split('/').at(-1);
  await stranger.get(path).expect(404);
  await seller.get(path).expect(200,/Đang giao/);
  const balance=()=>db.stockBalance.findUniqueOrThrow({where:{warehouseId_skuId:{warehouseId:warehouse.id,skuId:sku.id}}});
  assert.equal((await balance()).onHand.toString(),'220');
  await owner.post(path+'/duyet',{revision:'0'}).expect(403);
  await finance.post(path+'/duyet',{revision:'0'}).expect(303);
  await finance.post(path+'/duyet',{revision:'0'}).expect(409);
  assert.deepEqual([(await balance()).onHand.toString(),(await balance()).held.toString()],['20','20']);
  const lot=await db.saleHandoverLine.findFirstOrThrow({where:{handoverId:id}});
  assert.equal(lot.available,10);
  await seller.get(path).expect(200,/Lập đơn bán tại điểm/);
  const buy=(revision,count,price,reference='PT-001',requestKey=randomUUID())=>({revision,requestKey,customerName:customer.name,
    reference,['qty_'+lot.id]:count,['price_'+lot.id]:price,['discount_'+lot.id]:'0'});
  await seller.post(path+'/ban',buy('1','11','150000')).expect(409);
  const order=buy('1','4','150000');
  const sold=await seller.post(path+'/ban',order).expect(303);
  await seller.post(path+'/ban',order).expect(303).expect('Location',sold.headers.location);
  const exceptional=await seller.post(path+'/ban',buy('2','1','90000','')).expect(303);
  const exceptionId=exceptional.headers.location.split('#don-')[1];
  assert.equal((await db.fieldSale.findUniqueOrThrow({where:{id:exceptionId}})).status,'PENDING_PRICE');
  await seller.post(path+'/don/'+exceptionId+'/duyet',{revision:'3',note:'Giá được chấp thuận'}).expect(403);
  await finance.post(path+'/don/'+exceptionId+'/duyet',{revision:'3',note:'Duyệt giá cho khách'}).expect(303);
  assert.equal((await db.fieldSale.findUniqueOrThrow({where:{id:exceptionId}})).status,'APPROVED_PRICE');
  const settlement={received:'550000',reference:'DONG-TIEN-01',['return_'+lot.id]:'4',resolution:'Thiếu một thùng và còn nợ tiền'};
  await finance.post(path+'/doi-soat',{...settlement,revision:'4'}).expect(409);
  await seller.post(path+'/don/'+exceptionId+'/hoan-tat',{revision:'4',reference:'PT-002'}).expect(303);
  await db.saleHandover.update({where:{id},data:{endsOn:new Date(+dateOnly(today)-86400000)}});
  await seller.post(path+'/ban',buy('5','1','150000')).expect(409);
  await finance.get(handovers+'?status=OVERDUE').expect(200,/phiếu quá hạn/);
  await finance.get('/api/v1/work-counts').expect(200).expect(({body})=>assert.equal(body.field,1));
  await finance.post(path+'/doi-soat',{...settlement,revision:'5',resolution:''}).expect(400);
  await finance.post(path+'/doi-soat',{...settlement,revision:'5'}).expect(303);
  const settled=await db.saleHandover.findUniqueOrThrow({where:{id},include:{lines:true}});
  assert.equal(settled.status,'SETTLED');
  assert.deepEqual([settled.expected.toString(),settled.received.toString(),settled.lines[0].returned,settled.lines[0].missing],['600000','550000',4,1]);
  assert.equal((await balance()).onHand.toString(),'100');
  await finance.get(path).expect(200,/50\.000 đ/);
  const report='/quan-tri/van-hanh/tai-chinh/theo-sale';
  await seller.get(report).expect(200,/690\.000 đ/).expect(({text})=>assert.doesNotMatch(text,/Lợi nhuận gộp|490\.000 đ/));
  await seller.get(report).query({saleId:other.id}).expect(403);
  await stranger.get(report).expect(200).expect(({text})=>assert.doesNotMatch(text,/690\.000 đ/));
  await finance.get(report).expect(200,/490\.000 đ/);
  await finance.get('/quan-tri/van-hanh/tai-chinh/doanh-thu').expect(200,/690\.000 đ/);
});
