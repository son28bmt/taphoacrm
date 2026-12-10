import test from 'node:test';
import assert from 'node:assert/strict';
import { account,field,inquiry,login,testApp,until } from '../helpers/test-app.js';
import { deliverPendingNotifications } from '../../shared/services/notifications.service.js';

test('gửi đồng thời, khách chung điện thoại, lỗi email và gửi lại',async t=>{
  let fail=true;
  const messages=[];
  const {db,agent,clientAgent}=await testApp(t,async message=>{
    messages.push(message);
    if (message.to==='different@example.test') return {accepted:[message.to]};
    const id=message.text.split('/').at(-1);
    assert.ok(await db.request.findUnique({where:{id}}));
    if (fail) throw new Error('SMTP mô phỏng lỗi');
    return {accepted:[message.to]};
  });
  const root=agent();
  const csrf=await login(root,await account(db));
  await root.post('/quan-tri/cau-hinh').type('form').send({
    _csrf:csrf,name:'Website kiểm thử',legalName:'Công ty Phân phối An Phú',notifyEmail:'intake@example.test',menu:'PRODUCT'
  }).expect(303);
  const client=clientAgent();
  const input=await inquiry(client,{phone:'+84 (912) 345 678',email:''});
  await client.post('/gui-yeu-cau').type('form').send({...input,website:'spam'}).expect(400);
  await client.post('/gui-yeu-cau').type('form').send({...input,consent:'0'}).expect(400);
  await client.post('/gui-yeu-cau').type('form').send({...input,phone:'abc123'}).expect(400);
  const send=data=>client.post('/gui-yeu-cau').type('form').send(data);
  const replies=await Promise.all([send(input),send(input)]);
  for (const answer of replies) assert.equal(answer.status,201,answer.text);
  assert.equal(await db.request.count(),1);
  assert.equal(await db.customer.count(),1);
  await send({...input,message:'Nội dung khác với mã hiện tại.'}).expect(409);
  const row=await db.request.findFirstOrThrow();
  const notice=await until(()=>db.notificationLog.findFirst({where:{requestId:row.id}}),record=>record?.status==='FAILED');
  assert.match(notice.error,/SMTP/);
  fail=false;
  await root.post('/quan-tri/yeu-cau/'+row.id+'/thong-bao/'+notice.id+'/gui-lai').type('form').send({_csrf:csrf}).expect(303);
  const done=await db.notificationLog.findUnique({where:{id:notice.id},include:{attemptsLog:true}});
  assert.equal(done.status,'SENT');
  assert.equal(done.attemptsLog.length,2);
  assert.equal(messages[0].messageId,messages[1].messageId);
  assert.match(messages[0].text,/http:\/\/localhost:3001\/quan-tri\/yeu-cau\//);
  assert.equal(messages[0].fromName,'Công ty Phân phối An Phú');
  assert.match(messages[0].subject,/Công ty Phân phối An Phú/);
  const second=await inquiry(client,{name:'Tên khai báo <img src=x>',email:'different@example.test'});
  await send(second).expect(201);
  await send(second).expect(201);
  await until(()=>db.notificationLog.findMany({where:{kind:'INTAKE'}}),rows=>rows.length===2&&rows.every(job=>job.status==='SENT'));
  await until(()=>db.notificationLog.findFirst({where:{kind:'QUOTE_RECEIVED'}}),job=>job?.status==='SENT');
  const receipts=messages.filter(message=>message.to===second.email);
  assert.equal(receipts.length,1);
  assert.equal(receipts[0].subject,'Công ty Phân phối An Phú đã nhận yêu cầu báo giá');
  assert.match(receipts[0].html,/Công ty Phân phối An Phú/);
  assert.doesNotMatch(receipts[0].text,/Quang Sơn|Website kiểm thử/);
  assert.doesNotMatch(receipts[0].subject,/YC-/);
  assert.match(receipts[0].html,/Tên khai báo &lt;img src=x&gt;/);
  assert.doesNotMatch(receipts[0].html,/<img src=x>|quan-tri/);
  assert.doesNotMatch(receipts[0].text,/quan-tri/);
  assert.equal(await db.customer.count(),1);
  assert.equal((await db.customer.findFirstOrThrow()).name,input.name);
  const conflict=await db.request.findFirstOrThrow({where:{conflict:true}});
  await root.post('/quan-tri/khach-hang/'+conflict.customerId).type('form')
    .send({_csrf:csrf,name:input.name,email:input.email,reviewId:conflict.id}).expect(303);
  assert.equal((await db.request.findUniqueOrThrow({where:{id:conflict.id}})).conflict,false);
  await db.notificationLog.update({where:{id:notice.id},data:{status:'FAILED',lastTriedAt:new Date(0)}});
  fail=true;
  const config={ADMIN_ORIGIN:new URL('http://localhost:3001')};
  let attempts=0;
  const failingMailer=async()=>{ attempts++; throw new Error('SMTP test'); };
  await deliverPendingNotifications(db,config,failingMailer);
  assert.equal(attempts,1);
  await db.notificationLog.update({where:{id:notice.id},data:{lastTriedAt:new Date(0)}});
  await deliverPendingNotifications(db,config,failingMailer);
  assert.equal(attempts,1);
  assert.equal((await db.notificationLog.findUnique({where:{id:notice.id}})).attempts,3);
});

test('giới hạn gửi yêu cầu và tuyển dụng có bật hoặc tắt',async t=>{
  const {db,clientAgent}=await testApp(t);
  const visitor=clientAgent();
  const input=await inquiry(visitor,{kind:'CAREER'});
  await visitor.post('/gui-yeu-cau').type('form').send(input).expect(400);
  for (let i=0;i<13;i++) await visitor.post('/gui-yeu-cau').type('form').send(input).expect(400);
  await visitor.post('/gui-yeu-cau').type('form').send(input).expect(429);
  assert.equal(await db.request.count(),0);
});

test('Turnstile gates inquiry submissions and preserves successful retries',async t=>{
  const siteKey='example-site-key';
  const secret='example-secret-key';
  const {db,clientAgent}=await testApp(t,null,{TURNSTILE_SITE_KEY:siteKey,TURNSTILE_SECRET_KEY:secret});
  const verify=t.mock.method(globalThis,'fetch',async (url,{body})=>{
    assert.equal(url,'https://challenges.cloudflare.com/turnstile/v0/siteverify');
    assert.equal(body.get('secret'),secret);
    const token=body.get('response');
    if (token==='unavailable') return new Response(null,{status:503});
    return Response.json({
      success:token!=='expired',
      hostname:token==='other-site'?'example.com':'localhost',
      action:token==='other-action'?'other':'send_inquiry'
    });
  });
  const visitor=clientAgent();
  const page=await visitor.get('/lien-he?type=QUOTE').expect(200);
  assert.match(page.text,/name="consent"[\s\S]*data-turnstile-site-key="example-site-key"[\s\S]*type="submit"/);
  assert.doesNotMatch(page.text,/example-secret-key/);
  const csp=page.headers['content-security-policy'];
  assert.match(csp,/script-src [^;]*https:\/\/challenges\.cloudflare\.com/);
  assert.match(csp,/frame-src [^;]*https:\/\/challenges\.cloudflare\.com/);
  const input=await inquiry(visitor);
  const submit=token=>visitor.post('/gui-yeu-cau').type('form')
    .send({...input,...(token?{'cf-turnstile-response':token}:{})});
  await submit().expect(400);
  assert.equal(verify.mock.callCount(),0);
  for (const token of ['expired','other-site','other-action']) await submit(token).expect(400);
  await submit('unavailable').expect(503);
  assert.equal(await db.request.count(),0);
  await submit('valid').expect(201);
  await submit('valid').expect(201);
  assert.equal(await db.request.count(),1);
  assert.equal(verify.mock.callCount(),5);
  await until(()=>db.notificationLog.findMany(),rows=>rows.length===2&&rows.every(job=>job.status==='FAILED'));
});

test('ứng tuyển qua tin đã xuất bản và định tuyến email HR',async t=>{
  const {db,agent,clientAgent}=await testApp(t,async message=>({accepted:[message.to]}));
  const admin=await account(db);
  const root=agent();
  const csrf=await login(root,admin);
  await root.post('/quan-tri/noi-dung').type('form').send({
    _csrf:csrf,kind:'CAREER',title:'Vị trí kiểm thử',slug:'vi-tri-kiem-thu',status:'PUBLISHED'
  }).expect(303);
  const visitor=clientAgent();
  assert.doesNotMatch((await visitor.get('/tuyen-dung/vi-tri-kiem-thu').expect(200)).text,/Gửi ứng tuyển/);
  await root.post('/quan-tri/cau-hinh').type('form').send({
    _csrf:csrf,name:'Quang Sơn',menu:'CAREER',careersEnabled:'1',hrEmail:'hr@example.test'
  }).expect(303);
  const page=await visitor.get('/tuyen-dung/vi-tri-kiem-thu').expect(200);
  const fields=Object.fromEntries(['_csrf','submissionKey','policy','kind','interestId','source'].map(name=>[name,field(page,name)]));
  const answer=await visitor.post('/gui-yeu-cau').type('form').send({
    ...fields,name:'Ứng viên kiểm thử',phone:'0912345678',message:'Gửi thông tin kiểm thử tuyển dụng.',consent:'1'
  }).expect(201);
  assert.match(answer.text,/Đã tiếp nhận yêu cầu/);
  const ready=await until(()=>db.notificationLog.findFirst({where:{kind:'CAREER'}}),job=>job?.status==='SENT');
  assert.equal(ready.recipient,'hr@example.test');
});
