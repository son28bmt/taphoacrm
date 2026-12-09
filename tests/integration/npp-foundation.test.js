import test from 'node:test';
import assert from 'node:assert/strict';
import { account,login,testApp } from '../helpers/test-app.js';

test('NPP tạo dữ liệu chuẩn và kiểm tra phạm vi quyền vận hành',async t=>{
  const {db,agent}=await testApp(t);
  const admin=await account(db);
  const sale=await account(db,'SALE',admin);
  const root=agent();
  const visitor=agent();
  const [csrf,saleCsrf]=await Promise.all([login(root,admin),login(visitor,sale)]);
  const path='/quan-tri/van-hanh/thiet-lap';
  const submit=(action,body)=>root.post(path+'/'+action).type('form').send({_csrf:csrf,...body});
  await root.get(path).expect(200);
  await visitor.get(path).expect(403);
  await visitor.post(path+'/branch').type('form').send({_csrf:saleCsrf,code:'NO',name:'Không có quyền'}).expect(403);
  await submit('branch',{code:'dn',name:'Chi nhánh Đà Nẵng'}).expect(303);
  await submit('branch',{code:'dn',name:'Trùng mã'}).expect(409);
  await submit('branch',{code:'hn',name:'Chi nhánh Hà Nội'}).expect(303);
  const branch=await db.branch.findUniqueOrThrow({where:{code:'DN'}});
  const other=await db.branch.findUniqueOrThrow({where:{code:'HN'}});
  await submit('warehouse',{branchId:branch.id,code:'K1',name:'Kho thí điểm'}).expect(303);
  await submit('team',{branchId:branch.id,code:'S1',name:'Đội Sale 1'}).expect(303);
  const team=await db.salesTeam.findFirstOrThrow();
  await submit('access',{userId:sale.id,branchId:other.id,teamId:team.id,role:'SALES'}).expect(400);
  await submit('access',{userId:sale.id,branchId:branch.id,role:'SALES'}).expect(400);
  await submit('access',{userId:sale.id,branchId:branch.id,teamId:team.id,role:'SALES'}).expect(303);
  await root.get(path+'?tab=quyen').expect(200).expect(/Thu hồi/).expect(({text})=>assert.doesNotMatch(text,/name="setup-sku"/));
  await submit('access',{userId:sale.id,branchId:branch.id,teamId:team.id,role:'SALES'}).expect(409);
  const grant=await db.operationsAccess.findFirstOrThrow();
  await submit('revoke',{id:grant.id}).expect(303);
  assert.equal(await db.operationsAccess.count(),0);
  assert.deepEqual((await db.auditLog.findMany({where:{target:grant.id},orderBy:{createdAt:'asc'},select:{action:true}})).map(row=>row.action),['NPP_ACCESS','NPP_REVOKE']);

  const customer=await db.customer.create({data:{name:'Khách thử',phone:'0903123456',source:'test'}});
  await submit('point',{customerId:customer.id,branchId:branch.id,name:'Cửa hàng',address:'12 Nguyễn Du',
    contactName:'Người nhận',phone:'+84 903 123 456',window:'08:00–11:00'}).expect(303);
  assert.equal((await db.customerDeliveryPoint.findFirstOrThrow()).phone,'0903123456');
  await root.get(path+'?customerId='+customer.id).expect(200,/12 Nguyễn Du/);

  const product=await db.content.create({data:{kind:'PRODUCT',code:'QS-TEST',title:'Gạo thử',slug:'gao-thu',summary:'',body:''}});
  await root.get(path+'/san-pham?q=QS-TEST').expect(200,[{id:product.id,code:product.code,title:product.title}]);
  await visitor.get(path+'/san-pham?q=QS-TEST').expect(403);
  const sku={code:'qs-test',name:'Gạo thử',contentId:product.id,baseUnit:'KG',packUnit:'BAO',packFactor:'12.500'};
  await submit('sku',{...sku,code:'QS-OTHER'}).expect(400);
  await submit('sku',{...sku,packFactor:'0'}).expect(400);
  await submit('sku',sku).expect(303);
  const saved=await db.inventorySku.findFirstOrThrow({include:{units:true}});
  assert.equal(saved.contentId,product.id);
  assert.equal(saved.units.find(row=>row.unit==='KG').factor.toString(),'1');
  assert.equal(saved.units.find(row=>row.unit==='BAO').factor.toString(),'12.5');
  await submit('sku-unit',{id:saved.id,unit:'KG',factor:'2'}).expect(400);
  await submit('sku-unit',{id:saved.id,unit:'THUNG',factor:'25'}).expect(303);
  await root.get(path+'?q=QS-TEST').expect(200,/QS-TEST/);
  await root.get(path+'/san-pham?q=QS-TEST').expect(200,[]);
  await db.inventorySku.createMany({data:Array.from({length:12},(_,index)=>({code:'PAGE-'+String(index+1).padStart(2,'0'),
    name:'Hàng phân trang',baseUnit:'CAI'}))});
  await root.get(path+'?tab=sku&q=PAGE').expect(200).expect(({text})=>{
    assert.equal((text.match(/name="setup-sku"/g)??[]).length,10);
    assert.match(text,/Trang sau/);
    assert.doesNotMatch(text,/PAGE-11/);
  });
  await root.get(path+'?tab=sku&q=PAGE&page=2').expect(200).expect(/PAGE-11/).expect(/Trang trước/);
});
