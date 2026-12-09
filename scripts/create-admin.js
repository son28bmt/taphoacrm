import { createInterface } from 'node:readline/promises';
import { Writable } from 'node:stream';
import { databaseUrl } from '../shared/config/env.js';
import { createPrisma } from '../shared/config/prisma.js';
import { firstAdmin } from '../shared/services/users.service.js';

async function main() {
  const db=createPrisma(databaseUrl());
  let mute=false;
  const output=new Writable({write(chunk,encoding,done) {
    if (!mute) process.stdout.write(chunk);
    done();
  }});
  const prompt=createInterface({input:process.stdin,output,terminal:Boolean(process.stdin.isTTY)});
  try {
    if (!process.stdin.isTTY) throw new Error('Chạy script trong terminal tương tác.');
    const name=await prompt.question('Họ và tên: ');
    const email=await prompt.question('Email: ');
    process.stdout.write('Mật khẩu tối thiểu 12 ký tự: ');
    mute=true;
    const password=await prompt.question('');
    process.stdout.write('\nNhập lại mật khẩu: ');
    const confirm=await prompt.question('');
    mute=false;
    process.stdout.write('\n');
    if (password!==confirm) throw new Error('Hai mật khẩu không khớp.');
    const admin=await firstAdmin(db,{name,email,password,roleCode:'ADMIN'});
    console.log('Đã tạo Admin '+admin.email);
  } finally {
    prompt.close();
    await db.$disconnect();
  }
}

main().catch(error => {
  console.error(error.status || !error.code ? error.message : 'Không thể tạo Admin. Kiểm tra MySQL và migration.');
  process.exitCode=1;
});
