import test from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { ImapFlow } from 'imapflow';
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

test('Admin mailbox reads JMAP and keeps credentials and mail private',async t=>{
  const mailboxUrl='https://mail.example.test';
  const mailbox='baogia@example.test';
  const password='mailbox-test-secret';
  const {db,agent,adminGuest}=await testApp(t,null,{},{
    MAILBOX_ORIGIN:mailboxUrl,MAILBOX_USER:mailbox,MAILBOX_PASSWORD:password,
    SMTP_HOST:'mail.example.test',SMTP_FROM:mailbox
  });
  const title='<script>unsafe()</script>';
  const sample={id:'mail-1',from:[{name:'Khách kiểm thử',email:'buyer@example.test'}],
    subject:title,receivedAt:'2026-12-10T02:00:00Z',keywords:{},hasAttachment:true};
  let foreignRedirect=false;
  let rejectJmap=false;
  const fetchMock=t.mock.method(globalThis,'fetch',async(url,options)=>{
    assert.equal(url.origin,mailboxUrl);
    assert.equal(options.redirect,'manual');
    assert.equal(options.headers.authorization,'Basic '+Buffer.from(mailbox+':'+password).toString('base64'));
    if (url.pathname==='/.well-known/jmap') {
      if (rejectJmap) return new Response(null,{status:401});
      return new Response(null,{status:307,headers:{location:foreignRedirect?'https://other.example.test/session':'/jmap/session'}});
    }
    if (url.pathname==='/jmap/session') {
      return Response.json({apiUrl:'/jmap',primaryAccounts:{'urn:ietf:params:jmap:mail':'account-1'}});
    }
    assert.equal(url.pathname,'/jmap');
    const {methodCalls}=JSON.parse(options.body);
    return Response.json({methodResponses:methodCalls.map(([method,args,tag])=>{
      if (tag==='folders') return [method,{list:[{id:'inbox-1',role:'inbox'}]},tag];
      if (tag==='query') {
        assert.equal(args.filter.inMailbox,'inbox-1');
        assert.equal(args.position,25);
        return [method,{ids:[sample.id],total:26},tag];
      }
      if (tag==='results') return [method,{list:[sample]},tag];
      assert.equal(tag,'message');
      assert.equal(args.fetchTextBodyValues,true);
      return [method,{list:[{...sample,mailboxIds:{[args.ids[0]===sample.id?'inbox-1':'other-folder']:true},
        textBody:[{partId:'1',type:'text/plain'}],bodyValues:{1:{value:'Nội dung <img src=x>',isTruncated:false}}}]},tag];
    })});
  });
  const path='/quan-tri/hop-thu';
  await adminGuest().get(path).expect(303);
  const admin=await account(db);
  const root=agent();
  const sale=agent();
  await login(root,admin);
  await login(sale,await account(db,'SALE',admin));
  await sale.get(path).expect(403);
  await sale.get(path+'/mail-1').expect(403);
  assert.equal(fetchMock.mock.callCount(),0);
  const inbox=await root.get(path+'?page=2').expect(200);
  assert.ok(inbox.text.includes('href="'+path+'/mail-1"'));
  assert.match(inbox.text,/Trang trước/);
  assert.ok(!inbox.text.includes(password));
  assert.ok(!inbox.text.includes(title));
  const message=await root.get(path+'/mail-1').expect(200);
  assert.match(message.text,/Nội dung &lt;img src=x&gt;/);
  assert.match(message.text,/tải tệp đính kèm/);
  await root.get(path+'/other-mail').expect(404);
  foreignRedirect=true;
  const before=fetchMock.mock.callCount();
  await root.get(path).expect(502);
  assert.equal(fetchMock.mock.callCount(),before+1);

  rejectJmap=true;
  let rejectImap=false;
  let timeoutImap=false;
  const imapSample={uid:3,envelope:sample,internalDate:sample.receivedAt,flags:new Set(['\\Seen'])};
  t.mock.method(ImapFlow.prototype,'connect',async function(){
    assert.equal(this.options.host,'mail.example.test');
    assert.equal(this.options.port,993);
    assert.equal(this.options.secure,true);
    assert.equal(this.options.disableCompression,true);
    assert.equal(this.options.disableAutoEnable,true);
    assert.deepEqual(this.options.auth,{user:mailbox,pass:password,loginMethod:'LOGIN'});
    if (rejectImap) throw Object.assign(new Error('Invalid login'),{authenticationFailed:true});
    if (timeoutImap) {
      this.authenticated=true;
      throw Object.assign(new Error('Socket timeout'),{code:'ETIMEOUT'});
    }
  });
  t.mock.method(ImapFlow.prototype,'mailboxOpen',async(name,opts)=>{
    assert.equal(name,'INBOX');
    assert.equal(opts.readOnly,true);
    return {exists:2,uidValidity:1n};
  });
  t.mock.method(ImapFlow.prototype,'fetch',async function*(range){
    assert.equal(range,'1:2');
    yield {...imapSample,uid:2};
    yield imapSample;
  });
  const read=t.mock.method(ImapFlow.prototype,'fetchOne',async(uid,query,opts)=>{
    assert.equal(uid,3);
    assert.equal(opts.uid,true);
    assert.equal(query.bodyStructure,true);
    return {...imapSample,bodyStructure:{type:'multipart/mixed',childNodes:[
      {part:'1',type:'text/plain',disposition:'attachment'},
      {part:'2',type:'text/plain'}
    ]}};
  });
  t.mock.method(ImapFlow.prototype,'download',async(uid,part,opts)=>{
    assert.equal(uid,3);
    assert.equal(part,'2');
    assert.equal(opts.maxBytes,32768);
    return {content:Readable.from([Buffer.from('Thư IMAP <img src=x>')])};
  });
  const close=t.mock.method(ImapFlow.prototype,'close',()=>{});
  const fallback=await root.get(path).expect(200);
  assert.ok(fallback.text.indexOf('/imap-1-3')<fallback.text.indexOf('/imap-1-2'));
  await root.get(path+'/imap-2-3').expect(404);
  assert.equal(read.mock.callCount(),0);
  await root.get(path+'/imap-1-3').expect(200,/Thư IMAP &lt;img src=x&gt;/);
  rejectImap=true;
  const afterFallback=fetchMock.mock.callCount();
  await root.get(path).expect(502,/OxMail từ chối đăng nhập IMAP/);
  assert.equal(fetchMock.mock.callCount(),afterFallback);
  rejectImap=false;
  timeoutImap=true;
  await root.get(path).expect(502,/khởi tạo phiên sau khi đăng nhập.*ETIMEOUT/);
  assert.equal(close.mock.callCount(),5);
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
