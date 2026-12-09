import test from 'node:test';
import assert from 'node:assert/strict';
import { firstAdmin } from '../../shared/services/users.service.js';
import { account,field,login,testApp } from '../helpers/test-app.js';

test('migrate trống, khởi tạo Admin thủ công, CSRF, phiên, khóa tài khoản',async t=>{
  const {db,agent,adminGuest}=await testApp(t);
  for (const model of ['user','role','customer','content','request','siteSetting']) assert.equal(await db[model].count(),0);
  await adminGuest().get('/api/v1/requests').expect(401);
  await adminGuest().get('/quan-tri').expect(303,'See Other. Redirecting to /quan-tri/dang-nhap');
  const admin=await account(db);
  await assert.rejects(firstAdmin(db,{name:'Admin khác',email:'admin2@example.test',password:admin.password,roleCode:'ADMIN'}),{status:409});
  const profile=await db.user.findUnique({where:{id:admin.id}});
  assert.ok(profile.passwordHash.startsWith('scrypt$'));
  assert.ok(!profile.passwordHash.includes(admin.password));

  const root=agent();
  const initial=await root.get('/quan-tri/dang-nhap').expect(200);
  assert.match(initial.headers['set-cookie'][0],/^qs\.admin\.sid=.*HttpOnly/);
  const token=field(initial,'_csrf');
  await root.post('/quan-tri/dang-nhap').type('form').send({email:admin.email,password:admin.password}).expect(403);
  await root.post('/quan-tri/dang-nhap').set('Origin','https://external.example.test').type('form')
    .send({_csrf:token,email:admin.email,password:admin.password}).expect(403);
  const rootToken=await login(root,admin);
  const sale=await account(db,'SALE',admin);
  const a=agent();
  const saleToken=await login(a,sale);
  await root.get('/quan-tri/tai-khoan').expect(200,/Quyền vận hành ban đầu/).expect(response=>{
    assert.doesNotMatch(response.text,/Mở bản demo|3444/);
  });
  const adminMenu=await root.get('/quan-tri').expect(200);
  const employeeMenu=await a.get('/quan-tri').expect(200);
  const settlementPath='/quan-tri/van-hanh/doi-soat';
  const preview=settlementPath+'/mau';
  await adminGuest().get(preview).expect(303).expect('Location','/quan-tri/dang-nhap');
  await root.get(settlementPath).expect(200).expect(response=>{
    assert.ok(!response.text.includes('href="'+preview+'"'));
  });
  await root.get(preview).expect(400);
  for (const path of ['don-ban','don-ban?priceReview=waiting','kho','kho/so-bien-dong','hang-hoan','chuyen','doi-soat','bao-cao','thiet-lap']) {
    const href='/quan-tri/van-hanh/'+path;
    assert.ok(adminMenu.text.includes('href="'+href+'"'),path);
    assert.ok(!employeeMenu.text.includes('href="'+href+'"'),path);
    await root.get(href).expect(200);
    await a.get(href).expect(403);
  }
  const branch=await db.branch.create({data:{code:'AUTH-DN',name:'Chi nhánh kiểm thử'}});
  const other=await db.branch.create({data:{code:'AUTH-HN',name:'Chi nhánh khác'}});
  const warehouse=await db.warehouse.create({data:{branchId:branch.id,code:'AUTH-K',name:'Kho kiểm thử'}});
  const details={_csrf:rootToken,name:'Nhân viên thử kho',email:'stock-auth@example.test',password:admin.password,
    roleCode:'SALE',operationsRole:'WAREHOUSE',warehouseId:warehouse.id,branchId:branch.id};
  const createUser=fields=>root.post('/quan-tri/tai-khoan').type('form').send(fields);
  await createUser({...details,branchId:other.id}).expect(400);
  assert.equal(await db.user.count({where:{email:details.email}}),0);
  await createUser(details).expect(303);
  await root.get('/quan-tri/tai-khoan').expect(200,/Thủ kho<\/strong> · Chi nhánh kiểm thử · Kho kiểm thử/);
  const keeper=agent();
  await login(keeper,details);
  await keeper.get('/quan-tri/van-hanh/kho').expect(200);
  await keeper.get('/quan-tri/van-hanh/doi-soat').expect(403);
  await root.get('/quan-tri/nhat-ky').expect(200);
  await a.get('/quan-tri/tai-khoan').expect(403);
  await root.post('/quan-tri/tai-khoan/'+sale.id).type('form').send({_csrf:rootToken,active:'0'}).expect(303);
  await a.get('/api/v1/session').expect(401);
  await root.post('/quan-tri/tai-khoan/'+sale.id).type('form').send({_csrf:rootToken,active:'1'}).expect(303);
  await a.get('/api/v1/session').expect(401);
  const nextToken=await login(a,sale);
  assert.notEqual(saleToken,nextToken);
  await a.get('/quan-tri/mat-khau').expect(200);
  await a.post('/quan-tri/mat-khau').type('form').send({
    _csrf:nextToken,current:sale.password,password:'changed-only-in-integration-09'
  }).expect(303);
  await a.get('/api/v1/session').expect(401);
  const final=await login(a,{...sale,password:'changed-only-in-integration-09'});
  await a.post('/quan-tri/dang-xuat').type('form').send({_csrf:final}).expect(303);
  await a.get('/api/v1/session').expect(401);
});

test('ứng dụng, tài nguyên và phiên client/admin tách riêng',async t=>{
  const {db,guest,clientAgent,adminGuest,agent}=await testApp(t);
  const client=clientAgent();
  const publicContact=await client.get('/lien-he').expect(200);
  assert.match(publicContact.headers['set-cookie'][0],/^qs\.client\.sid=/);
  assert.doesNotMatch(publicContact.text,/href="[^"]*\/quan-tri(?:[/?"])/);
  await guest().get('/quan-tri/dang-nhap').expect(404).expect(response=>{
    assert.doesNotMatch(response.text,/href="[^"]*\/quan-tri(?:[/?"])/);
  });
  await guest().get('/api/v1/requests').expect(404);
  await guest().get('/public/css/admin.css').expect(404);
  await adminGuest().get('/san-pham').expect(404);
  await adminGuest().get('/public/css/website.css').expect(404);
  await adminGuest().get('/robots.txt').expect(200,/Disallow: \//);
  const root=agent();
  const csrf=await login(root,await account(db));
  const page=await root.get('/quan-tri').expect(200);
  assert.match(page.text,/http:\/\/localhost:3000\//);
  await root.post('/quan-tri/dang-xuat').set('Origin','http://localhost:3000').type('form').send({_csrf:csrf}).expect(403);
  await adminGuest().get('/api/v1/session').set('Cookie',publicContact.headers['set-cookie'][0].split(';')[0]).expect(401);
  assert.equal(await db.session.count({where:{id:{startsWith:'client:'}}}),1);
  assert.equal(await db.session.count({where:{id:{startsWith:'admin:'}}}),1);
});
