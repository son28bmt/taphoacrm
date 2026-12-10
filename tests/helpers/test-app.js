import 'dotenv/config';
import { randomBytes,randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
import assert from 'node:assert/strict';
import request from 'supertest';
import { loadConfig } from '../../shared/config/env.js';
import { createPrisma } from '../../shared/config/prisma.js';
import { createClientApp } from '../../apps/client/app.js';
import { createAdminApp } from '../../apps/admin/app.js';
import { firstAdmin,createAccount } from '../../shared/services/users.service.js';
import { privacyVersion,siteDefaults } from '../../shared/services/settings.service.js';

const password='integration-only-'+randomBytes(12).toString('hex');

export async function testApp(t,mailer=null,clientEnv={},adminEnv={}) {
  const base=process.env.TEST_DATABASE_URL;
  if (!base) throw new Error('Cần TEST_DATABASE_URL trỏ đến MySQL kiểm thử.');
  const url=new URL(base);
  const prefix=url.pathname.slice(1);
  if (url.protocol!=='mysql:' || !/^[a-z0-9_]{1,43}$/i.test(prefix)) {
    throw new Error('Tên database kiểm thử MySQL không hợp lệ.');
  }
  const database=prefix+'_'+randomBytes(10).toString('hex');
  const manager=createPrisma(base);
  url.pathname='/'+database;
  const db=createPrisma(url.href);
  t.after(async()=>{
    try {
      await db.$disconnect();
      await manager.$executeRawUnsafe('DROP DATABASE IF EXISTS `'+database+'`');
    } finally { await manager.$disconnect(); }
  });
  const [server]=await manager.$queryRaw`SELECT VERSION() AS version`;
  const collation=/MariaDB/i.test(server.version)?'utf8mb4_uca1400_nopad_as_ci':'utf8mb4_0900_as_ci';
  await manager.$executeRawUnsafe('CREATE DATABASE `'+database+'` CHARACTER SET utf8mb4 COLLATE '+collation);
  execFileSync(process.execPath,['scripts/migrate.js'],{
    env:{...process.env,DATABASE_URL:url.href},stdio:'pipe'
  });
  const env={DATABASE_URL:url.href,CLIENT_SESSION_SECRET:randomBytes(32).toString('hex'),
    ADMIN_SESSION_SECRET:randomBytes(32).toString('hex'),MEDIA_STORAGE_KEY:randomBytes(32).toString('hex')};
  const client=createClientApp({db,config:loadConfig('client',{...env,...clientEnv}),mailer});
  const admin=createAdminApp({db,config:loadConfig('admin',{...env,...adminEnv}),mailer});
  return {db,agent:()=>request.agent(admin),adminGuest:()=>request(admin),
    guest:()=>request(client),clientAgent:()=>request.agent(client)};
}

export async function account(db,role='ADMIN',actor=null) {
  const email=randomUUID()+'@example.test';
  const row=actor?await createAccount(db,actor,{name:role,email,password,roleCode:role}):
    await firstAdmin(db,{name:role,email,password,roleCode:role});
  return {...row,password};
}

export function field(response,name) {
  const match=response.text.match(new RegExp('name="'+name+'" value="([^"]*)"'));
  assert.ok(match,'Thiếu trường '+name+'\n'+response.text.slice(0,400));
  return match[1];
}

export async function login(agent,user) {
  const page=await agent.get('/quan-tri/dang-nhap').expect(200);
  await agent.post('/quan-tri/dang-nhap').type('form')
    .send({_csrf:field(page,'_csrf'),email:user.email,password:user.password}).expect(303);
  return (await agent.get('/api/v1/session').expect(200)).body.csrf;
}

export async function until(query,predicate) {
  for (let i=0;i<80;i++) {
    const value=await query();
    if (predicate(value)) return value;
    await sleep(40);
  }
  throw new Error('Thao tác nền không hoàn tất.');
}

export async function inquiry(agent,values={}) {
  const page=await agent.get('/lien-he').expect(200);
  return {_csrf:field(page,'_csrf'),submissionKey:field(page,'submissionKey'),policy:field(page,'policy'),
    kind:'QUOTE',source:'/lien-he',name:'Liên hệ kiểm thử',phone:'0912345678',email:'testing@example.test',
    message:'Yêu cầu báo giá trong kiểm thử.',consent:'1',website:'',...values};
}
export function serviceInquiry(values={}) {
  return {submissionKey:randomUUID(),policy:privacyVersion(siteDefaults),kind:'QUOTE',source:'/lien-he',
    name:'Liên hệ kiểm thử',phone:'0912345678',message:'Yêu cầu báo giá trong kiểm thử.',
    consent:'1',...values};
}
