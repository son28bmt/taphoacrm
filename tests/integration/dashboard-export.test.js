import test from 'node:test';
import assert from 'node:assert/strict';
import ExcelJS from 'exceljs';
import { account,login,serviceInquiry,testApp } from '../helpers/test-app.js';
import { intake } from '../../shared/services/intake.service.js';
import { siteDefaults } from '../../shared/services/settings.service.js';
import { changeRequest } from '../../shared/services/requests.service.js';

function binary(res,done) {
  const buffers=[];
  res.on('data',chunk=>buffers.push(chunk)).on('end',()=>done(null,Buffer.concat(buffers))).on('error',done);
}
test('dashboard lọc theo kỳ và file Excel khớp bộ lọc',async t=>{
  const {db,agent}=await testApp(t);
  const admin=await account(db);
  const sale=await account(db,'SALE',admin);
  const inactive=await account(db,'SALE',admin);
  await db.user.update({where:{id:inactive.id},data:{name:'Nhân viên đã khóa',active:false}});
  const a=await intake(db,siteDefaults,serviceInquiry());
  const b=await intake(db,siteDefaults,serviceInquiry());
  const c=await intake(db,siteDefaults,serviceInquiry({phone:'0901234567'}));
  for (const row of [a,b]) await db.request.update({where:{id:row.id},data:{createdAt:new Date('2026-12-07T17:30:00Z')}});
  await db.request.update({where:{id:c.id},data:{createdAt:new Date('2026-12-08T17:00:00Z')}});
  await changeRequest(db,admin,a.id,'assign',{ownerId:sale.id});
  await changeRequest(db,sale,a.id,'status',{status:'WORKING'});
  await changeRequest(db,sale,a.id,'status',{status:'WON'});
  const root=agent();
  await login(root,admin);
  const period='from=2026-12-08&to=2026-12-08';
  const metrics=(await root.get('/api/v1/dashboard?'+period).expect(200)).body;
  assert.equal(metrics.total,2);
  assert.equal(metrics.customers,1);
  assert.equal(metrics.conversion,0.5);
  assert.ok(metrics.staff.some(person=>person.id===inactive.id&&!person.active&&person.total===0));
  const blank=await root.get('/quan-tri?from=2030-01-01').expect(200);
  assert.match(blank.text,/Không có dữ liệu/);
  assert.match(blank.text,/Nhân viên đã khóa<\/a> \(đã khóa\)/);
  const saleBrowser=agent();
  await login(saleBrowser,sale);
  assert.equal((await saleBrowser.get('/api/v1/dashboard?'+period).expect(200)).body.total,1);
  const answer=await root.get('/quan-tri/yeu-cau/xuat.xlsx?'+period+'&status=WON').buffer(true).parse(binary).expect(200);
  const workbook=new ExcelJS.Workbook();
  await workbook.xlsx.load(answer.body);
  const sheet=workbook.worksheets[0];
  assert.equal(sheet.rowCount,2);
  assert.equal(sheet.getCell('A2').value,'YC-'+a.id);
  assert.equal(sheet.getCell('D2').value,'0912345678');
});
