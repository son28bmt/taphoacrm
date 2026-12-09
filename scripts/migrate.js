import { execFileSync } from 'node:child_process';
import { cp,mkdtemp,readdir,readFile,rm,writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { databaseUrl } from '../shared/config/env.js';
import { createPrisma } from '../shared/config/prisma.js';

const require=createRequire(import.meta.url);
const prisma=require.resolve('prisma/build/index.js');
const migrations=fileURLToPath(new URL('../prisma/migrations',import.meta.url));
const initial='20261208000000_init';

function migrate(args,dir=migrations) {
  execFileSync(process.execPath,[prisma,'migrate',...args],{
    stdio:'inherit',env:{...process.env,QS_MIGRATIONS_DIR:dir}
  });
}

async function failedInitialCollation(db) {
  const tables=await db.$queryRaw`SELECT TABLE_NAME AS name FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE()`;
  if (tables.length!==1||tables[0].name!=='_prisma_migrations') return false;
  const records=await db.$queryRaw`
    SELECT migration_name AS name, finished_at AS finished, applied_steps_count AS steps, logs
    FROM _prisma_migrations WHERE rolled_back_at IS NULL LIMIT 2`;
  const [failed]=records;
  return records.length===1&&failed.name===initial&&failed.finished===null&&Number(failed.steps)===0&&
    /Unknown collation:\s*['"]utf8mb4_0900_as_ci['"]/i.test(failed.logs??'');
}

async function applyMariaDb(db) {
  await db.$queryRaw`SELECT _utf8mb4'a' COLLATE utf8mb4_uca1400_nopad_as_ci, _utf8mb4'a' COLLATE utf8mb4_nopad_bin`;
  const dir=await mkdtemp(join(tmpdir(),'quang-son-migrations-'));
  try {
    await cp(migrations,dir,{recursive:true});
    for (const entry of await readdir(dir,{withFileTypes:true})) {
      if (!entry.isDirectory()) continue;
      const file=join(dir,entry.name,'migration.sql');
      const sql=await readFile(file,'utf8');
      const compatible=sql.replaceAll('utf8mb4_0900_as_ci','utf8mb4_uca1400_nopad_as_ci')
        .replaceAll('utf8mb4_0900_bin','utf8mb4_nopad_bin');
      if (sql!==compatible) await writeFile(file,compatible);
    }
    if (await failedInitialCollation(db)) {
      console.log('Khôi phục migration khởi tạo lỗi collation trên database chưa có bảng ứng dụng.');
      migrate(['resolve','--rolled-back',initial],dir);
    }
    migrate(['deploy'],dir);
  } finally {
    await rm(dir,{recursive:true,force:true});
  }
}

const db=createPrisma(databaseUrl());
try {
  const [server]=await db.$queryRaw`SELECT VERSION() AS version`;
  if (/MariaDB/i.test(server.version)) await applyMariaDb(db);
  else migrate(['deploy']);
} catch (error) {
  if (typeof error.status!=='number') console.error('Không thể chuẩn bị migration:',error.code||error.name);
  process.exitCode=error.status||1;
} finally {
  await db.$disconnect();
}
