import dotenv from 'dotenv';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';

dotenv.config({path:fileURLToPath(new URL('../../.env',import.meta.url))});

const origin=z.string().url().transform(value=>new URL(value)).refine(url=>
  ['http:','https:'].includes(url.protocol) && url.href===url.origin+'/', 'Cần origin HTTP hoặc HTTPS đầy đủ.');
const database=z.string().regex(/^mysql:\/\//);
const schema=z.object({
  DATABASE_URL:database,
  CLIENT_ORIGIN:origin.prefault('http://localhost:3000'),
  ADMIN_ORIGIN:origin.prefault('http://localhost:3001'),
  PORT:z.coerce.number().int().min(1).max(65535),
  HOST:z.string().default('127.0.0.1'),
  SESSION_SECRET:z.string().min(32),
  SESSION_NAMESPACE:z.string().regex(/^[a-z0-9-]{0,24}$/).default(''),
  TRUST_PROXY_HOPS:z.coerce.number().int().min(0).max(10).default(0),
  MEDIA_STORAGE_KEY:z.string().regex(/^[a-fA-F0-9]{64}$/).optional().or(z.literal('')),
  MEDIA_S3_ENDPOINT:z.string().default(''),
  MEDIA_S3_BUCKET:z.string().default(''),
  MEDIA_S3_REGION:z.string().default('auto'),
  SMTP_HOST:z.string().default(''),
  SMTP_PORT:z.coerce.number().int().min(1).max(65535).default(587),
  SMTP_SECURE:z.enum(['true','false']).default('false'),
  SMTP_USER:z.string().default(''),
  SMTP_PASSWORD:z.string().default(''),
  SMTP_FROM:z.string().default(''),
  MAILBOX_ORIGIN:z.union([origin.refine(url=>url.protocol==='https:'),z.literal('')]).default(''),
  MAILBOX_USER:z.string().trim().default(''),
  MAILBOX_PASSWORD:z.string().default(''),
  TURNSTILE_SITE_KEY:z.string().trim().default(''),
  TURNSTILE_SECRET_KEY:z.string().trim().default('')
});

export function databaseUrl(env=process.env) {
  const parsed=database.safeParse(env.DATABASE_URL);
  if (!parsed.success) throw new Error('DATABASE_URL cần trỏ đến MySQL.');
  return parsed.data;
}

export function loadConfig(kind,env=process.env) {
  if (!['client','admin'].includes(kind)) throw new Error('Cần chọn ứng dụng client hoặc admin.');
  const prefix=kind.toUpperCase();
  const result=schema.safeParse({...env,PORT:env.PORT||env[prefix+'_PORT']||(kind==='client'?3000:3001),
    SESSION_SECRET:env.SESSION_SECRET||env[prefix+'_SESSION_SECRET']});
  if (!result.success) {
    const names=result.error.issues.map(issue=>issue.path[0]==='SESSION_SECRET'?prefix+'_SESSION_SECRET':issue.path.join('.'));
    throw new Error('Cấu hình .env thiếu hoặc sai: '+[...new Set(names)].join(', '));
  }
  const config=result.data;
  if (config.CLIENT_ORIGIN.origin===config.ADMIN_ORIGIN.origin) {
    throw new Error('CLIENT_ORIGIN và ADMIN_ORIGIN phải khác nhau.');
  }
  if (env.NODE_ENV==='production' && [config.CLIENT_ORIGIN,config.ADMIN_ORIGIN].some(url=>url.protocol!=='https:')) {
    throw new Error('Thiết lập CLIENT_ORIGIN và ADMIN_ORIGIN bằng URL HTTPS trong production.');
  }
  if (config.SMTP_HOST && !z.string().email().safeParse(config.SMTP_FROM).success) {
    throw new Error('Cấu hình SMTP_FROM phải là địa chỉ email hợp lệ.');
  }
  if (kind==='admin' && (config.MAILBOX_ORIGIN||config.MAILBOX_USER||config.MAILBOX_PASSWORD) &&
      (!config.MAILBOX_ORIGIN||!z.string().email().safeParse(config.MAILBOX_USER).success||!config.MAILBOX_PASSWORD)) {
    throw new Error('Cần cấu hình MAILBOX_ORIGIN, MAILBOX_USER và MAILBOX_PASSWORD để mở hộp thư.');
  }
  if (Boolean(config.TURNSTILE_SITE_KEY)!==Boolean(config.TURNSTILE_SECRET_KEY)) {
    throw new Error('Cần cấu hình cả TURNSTILE_SITE_KEY và TURNSTILE_SECRET_KEY.');
  }
  if (env.NODE_ENV==='production' && /^[123]x0{10}/.test(config.TURNSTILE_SECRET_KEY)) {
    throw new Error('Cần dùng khóa Turnstile chính thức trong production.');
  }
  return {...config,APP_ORIGIN:kind==='client'?config.CLIENT_ORIGIN:config.ADMIN_ORIGIN};
}
