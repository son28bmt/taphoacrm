import { createCipheriv,createDecipheriv,randomBytes,randomUUID } from 'node:crypto';
import { lookup } from 'node:dns';
import { Agent } from 'node:https';
import { BlockList,isIP } from 'node:net';
import { DeleteObjectCommand,GetObjectCommand,PutObjectCommand,S3Client } from '@aws-sdk/client-s3';
import { z } from 'zod';
import { audit } from './audit.service.js';
import { forbidden,HttpError } from '../utils/http-error.js';
import { parse,text } from '../utils/validation.js';

const settingKey='media-storage';
const publicFields={id:true,endpoint:true,bucket:true,region:true};
const blockedIPv4=new BlockList();
for (const [network,mask] of [['0.0.0.0',8],['10.0.0.0',8],['100.64.0.0',10],['127.0.0.0',8],['169.254.0.0',16],
  ['172.16.0.0',12],['192.0.0.0',24],['192.0.2.0',24],['192.168.0.0',16],['198.18.0.0',15],['198.51.100.0',24],
  ['203.0.113.0',24],['224.0.0.0',3]]) blockedIPv4.addSubnet(network,mask);
const globalIPv6=new BlockList();
globalIPv6.addSubnet('2000::',3,'ipv6');
const blockedIPv6=new BlockList();
for (const [network,mask] of [['2001::',23],['2001:db8::',32],['2002::',16],['3fff::',20]]) blockedIPv6.addSubnet(network,mask,'ipv6');

const httpsAgent=new Agent({keepAlive:true,maxSockets:20,lookup(host,options,callback) {
  lookup(host,{...options,all:true},(error,addresses)=>{
    if (error) return callback(error);
    const publicAddresses=addresses.filter(({address,family})=>family===4?!blockedIPv4.check(address):
      globalIPv6.check(address,'ipv6')&&!blockedIPv6.check(address,'ipv6'));
    if (!publicAddresses.length) return callback(new Error('Endpoint kho ảnh phải dùng địa chỉ mạng công cộng.'));
    const [first]=publicAddresses;
    return options?.all?callback(null,publicAddresses):callback(null,first.address,first.family);
  });
}});

const fields=z.object({endpoint:text(350,1),bucket:text(63,3).regex(/^[a-z0-9][a-z0-9.-]+[a-z0-9]$/),
  region:text(32,2).regex(/^[a-z0-9-]+$/),accessKeyId:text(128).regex(/^[A-Za-z0-9._~-]*$/).default(''),
  secretAccessKey:text(256).default('')});

function environmentKey(config) {
  if (!config?.MEDIA_STORAGE_KEY) throw new HttpError(503,'Máy chủ chưa có khóa MEDIA_STORAGE_KEY để bảo vệ kho ảnh.');
  return Buffer.from(config.MEDIA_STORAGE_KEY,'hex');
}

function seal(key,data,context) {
  const nonce=randomBytes(12);
  const cipher=createCipheriv('aes-256-gcm',key,nonce);
  cipher.setAAD(Buffer.from(context));
  return Buffer.concat([nonce,cipher.update(data),cipher.final(),cipher.getAuthTag()]);
}

function unseal(key,data,context) {
  const decipher=createDecipheriv('aes-256-gcm',key,data.subarray(0,12));
  decipher.setAAD(Buffer.from(context));
  decipher.setAuthTag(data.subarray(-16));
  return Buffer.concat([decipher.update(data.subarray(12,-16)),decipher.final()]);
}

function destination({endpoint,bucket,region}) {
  let url;
  try { url=new URL(endpoint); } catch { throw new HttpError(400,'Nhập URL HTTPS của S3 API.'); }
  if (url.protocol!=='https:'||url.port||url.username||url.password||url.search||url.hash||
      isIP(url.hostname)||!/^[a-z0-9.-]+$/i.test(url.hostname)||!url.hostname.includes('.')||url.origin.length>253||
      !['/','/'+bucket,'/'+bucket+'/'].includes(url.pathname)) {
    throw new HttpError(400,'Dùng endpoint HTTPS của S3 API. Có thể dán URL kết thúc bằng tên bucket đã nhập.');
  }
  return {endpoint:url.origin,bucket,region};
}

function credentialContext({endpoint,bucket,region}) {
  return JSON.stringify(['media-storage-credentials',endpoint,bucket,region]);
}

function clientFor(store,credentials) {
  return new S3Client({endpoint:store.endpoint,region:store.region,credentials,forcePathStyle:true,maxAttempts:2,
    requestChecksumCalculation:'WHEN_REQUIRED',responseChecksumValidation:'WHEN_REQUIRED',
    requestHandler:{httpsAgent,connectionTimeout:4000,requestTimeout:8000,throwOnRequestTimeout:true}});
}

function storedCredentials(config,store) {
  try { return JSON.parse(unseal(environmentKey(config),Buffer.from(store.credentials,'base64url'),credentialContext(store))); }
  catch (error) {
    if (error instanceof HttpError) throw error;
    throw new HttpError(503,'Không mở được khóa truy cập kho ảnh. Kiểm tra MEDIA_STORAGE_KEY.');
  }
}

async function probe(config,store,credentials) {
  const client=clientFor(store,credentials);
  const address={Bucket:store.bucket,Key:'quang-son/check/'+randomUUID()};
  const data=randomBytes(32);
  const key=environmentKey(config);
  const encrypted=seal(key,data,address.Key);
  try {
    await client.send(new PutObjectCommand({...address,Body:encrypted,ContentType:'application/octet-stream'}));
    let received;
    try { received=await readObject(client,address,encrypted.length); }
    finally { await client.send(new DeleteObjectCommand(address)); }
    if (!unseal(key,received,address.Key).equals(data)) throw new Error('Invalid probe response');
  } catch {
    throw new HttpError(502,'Không kiểm tra được thao tác ghi, đọc và xóa tệp thử. Kiểm tra endpoint, bucket và quyền của khóa S3.');
  }
}

async function readObject(client,address,size) {
  const {Body,ContentLength}=await client.send(new GetObjectCommand(address));
  if (!Body||ContentLength!==undefined&&ContentLength!==size) {
    Body?.destroy();
    throw new Error('Invalid object size');
  }
  const chunks=[];
  let length=0;
  for await (const chunk of Body) {
    length+=chunk.length;
    if (length>size) throw new Error('Invalid object size');
    chunks.push(chunk);
  }
  if (length!==size) throw new Error('Incomplete object');
  return Buffer.concat(chunks,length);
}

export async function activeMediaStore(db) {
  const setting=await db.siteSetting.findUnique({where:{key:settingKey}});
  if (!setting) return null;
  const store=await db.mediaObjectStore.findUnique({where:{id:setting.value.storeId}});
  if (!store) throw new HttpError(503,'Không tìm thấy cấu hình kho ảnh đang dùng.');
  return store;
}

export async function mediaStorageSettings(db,config) {
  const store=await activeMediaStore(db);
  if (!store) return {endpoint:config.MEDIA_S3_ENDPOINT,bucket:config.MEDIA_S3_BUCKET,region:config.MEDIA_S3_REGION,active:false};
  const {endpoint,bucket,region}=store;
  return {endpoint,bucket,region,active:true};
}

export async function configureMediaStorage(db,config,actor,body) {
  if (actor.roleCode!=='ADMIN') throw forbidden();
  const mode=parse(z.enum(['save','test','database']),body.mode);
  if (mode==='database') {
    await db.$transaction(async tx=>{
      await tx.siteSetting.deleteMany({where:{key:settingKey}});
      await audit(tx,actor,'MEDIA_STORAGE_DATABASE',settingKey);
    });
    return;
  }
  const key=environmentKey(config);
  const input=parse(fields,body);
  const target=destination(input);
  const existing=await db.mediaObjectStore.findUnique({where:{endpoint_bucket_region:target}});
  const {accessKeyId,secretAccessKey}=input;
  if (Boolean(accessKeyId)!==Boolean(secretAccessKey)||!existing&&!accessKeyId) {
    throw new HttpError(400,'Nhập đủ Access Key ID và Secret Access Key cho bucket này.');
  }
  const credentials=accessKeyId?{accessKeyId,secretAccessKey}:storedCredentials(config,existing);
  await probe(config,target,credentials);
  if (mode==='test') return target;
  const encrypted=seal(key,Buffer.from(JSON.stringify(credentials)),credentialContext(target)).toString('base64url');
  await db.$transaction(async tx=>{
    const store=await tx.mediaObjectStore.upsert({where:{endpoint_bucket_region:target},create:{...target,credentials:encrypted},
      update:{credentials:encrypted},select:publicFields});
    await tx.siteSetting.upsert({where:{key:settingKey},create:{key:settingKey,value:{storeId:store.id}},update:{value:{storeId:store.id}}});
    await audit(tx,actor,'MEDIA_STORAGE_S3',store.id,target);
  });
}

export async function putMediaObject(config,store,objectKey,bytes) {
  const body=seal(environmentKey(config),bytes,objectKey);
  const client=clientFor(store,storedCredentials(config,store));
  try { await client.send(new PutObjectCommand({Bucket:store.bucket,Key:objectKey,Body:body,ContentType:'application/octet-stream'})); }
  catch { throw new HttpError(502,'Không tải được ảnh lên kho S3.'); }
}

export async function readMediaObject(config,store,objectKey,size) {
  const key=environmentKey(config);
  const client=clientFor(store,storedCredentials(config,store));
  try { return unseal(key,await readObject(client,{Bucket:store.bucket,Key:objectKey},size+28),objectKey); }
  catch { throw new HttpError(502,'Không đọc được ảnh từ kho S3.'); }
}

export async function deleteMediaObject(config,store,objectKey) {
  const client=clientFor(store,storedCredentials(config,store));
  await client.send(new DeleteObjectCommand({Bucket:store.bucket,Key:objectKey}));
}
