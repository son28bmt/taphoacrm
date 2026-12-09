import 'dotenv/config';
import { spawn } from 'node:child_process';
import { createWriteStream } from 'node:fs';
import { mkdir, link, rm, access } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { dirname, resolve } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { once } from 'node:events';

async function main() {
  const database=new URL(process.env.DATABASE_URL);
  if (database.protocol!=='mysql:') throw new Error('DATABASE_URL phải trỏ đến MySQL.');
  if (!database.hostname || database.pathname.length<2) throw new Error('DATABASE_URL thiếu máy chủ hoặc tên database.');
  const output=resolve(process.argv[2]||'backups/quang-son-crm-'+new Date().toISOString().replaceAll(':','-')+'.sql');
  await mkdir(dirname(output),{recursive:true});
  const exists=await access(output).then(()=>true,()=>false);
  if (exists) throw new Error('Tệp đích đã tồn tại.');
  const file=output+'.'+randomUUID()+'.partial';
  const env={...process.env,MYSQL_PWD:decodeURIComponent(database.password)};
  delete env.DATABASE_URL;
  const args=['--single-transaction','--quick','--no-tablespaces','--set-gtid-purged=OFF','--hex-blob',
    '--default-character-set=utf8mb4','--protocol=TCP','--host='+database.hostname.replace(/^\[|\]$/g,''),
    '--port='+(database.port||'3306'),'--user='+decodeURIComponent(database.username),
    '--',decodeURIComponent(database.pathname.slice(1))];
  const child=spawn('mysqldump',args,{env,stdio:['ignore','pipe','inherit']});
  try {
    const [[code]]=await Promise.all([once(child,'exit'),pipeline(child.stdout,createWriteStream(file,{flags:'wx',mode:0o600}))]);
    if (code!==0) throw new Error('mysqldump trả về lỗi.');
    await link(file,output);
    await rm(file);
    console.log(output);
  } catch(error) {
    child.kill();
    await rm(file,{force:true});
    throw error;
  }
}

main().catch(error => {
  console.error(error.code==='ENOENT'?'Cần cài mysqldump và thêm vào PATH.':error.message);
  process.exitCode=1;
});
