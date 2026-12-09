import { randomUUID } from 'node:crypto';
import { HttpError,missing } from '../utils/http-error.js';
import { parse,uuid } from '../utils/validation.js';
import { pagination,pageSize } from '../utils/pagination.js';
import { publicContentWhere } from './content.service.js';
import { getSettings } from './settings.service.js';
import { audit } from './audit.service.js';
import { activeMediaStore,deleteMediaObject,putMediaObject,readMediaObject } from './media-storage.service.js';

const meta={id:true,name:true,mime:true,createdAt:true,storeId:true};

export function imageContentType(bytes) {
  if (bytes.length<16) return null;
  if (bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]))) return 'image/png';
  if (bytes[0]===255 && bytes[1]===216 && bytes[2]===255) return 'image/jpeg';
  if (bytes.toString('ascii',0,4)==='RIFF' && bytes.toString('ascii',8,12)==='WEBP') return 'image/webp';
  return null;
}

export async function listMedia(db,query) {
  const page=pagination(query);
  const items=await db.media.findMany({select:meta,orderBy:[{createdAt:'desc'},{id:'desc'}],skip:page.skip,take:page.take});
  return {items:items.slice(0,pageSize),page:page.page,hasNext:items.length>pageSize};
}
export function mediaChoices(db) {
  return db.media.findMany({select:{id:true,name:true},orderBy:[{name:'asc'},{id:'asc'}]});
}

export async function saveMedia(db,actor,file,config) {
  const mime=file && imageContentType(file.buffer);
  if (!mime) throw new HttpError(400,'Chỉ hỗ trợ ảnh JPG, PNG hoặc WebP hợp lệ.');
  const name=file.originalname.replace(/[\u0000-\u001f\u007f]/g,'').trim().slice(0,180);
  const store=await activeMediaStore(db);
  const id=randomUUID();
  const objectKey=store?'quang-son/media/'+id:null;
  if (store) await putMediaObject(config,store,objectKey,file.buffer);
  try {
    return await db.$transaction(async tx => {
      const row=await tx.media.create({data:{id,name:name||'Ảnh',mime,size:file.buffer.length,bytes:store?null:file.buffer,
        objectKey,storeId:store?.id??null},select:meta});
      await audit(tx,actor,'UPLOAD_MEDIA',row.id,{storage:store?'s3':'mysql'});
      return row;
    });
  } catch(error) {
    // If commit was ambiguous, only remove the object after confirming there is no media row.
    if (store&&(await db.media.count({where:{id}}).catch(()=>null))===0) await cleanupObject(config,store,objectKey);
    throw error;
  }
}

export async function getMedia(db,rawId,admin,config) {
  const id=parse(uuid,rawId);
  const logo=admin?null:(await getSettings(db)).logoId;
  const where={id};
  if (!admin && id!==logo) {
    where.OR=[{covers:{some:publicContentWhere}},{galleries:{some:publicContentWhere}}];
  }
  const row=await db.media.findFirst({where,select:{mime:true,bytes:true,size:true,objectKey:true,store:true}});
  if (!row) throw missing();
  return {mime:row.mime,bytes:row.store?await readMediaObject(config,row.store,row.objectKey,row.size):row.bytes};
}

async function cleanupObject(config,store,objectKey) {
  try { await deleteMediaObject(config,store,objectKey); }
  catch { console.error('Media object cleanup failed',objectKey); }
}

export async function deleteMedia(db,actor,rawId,config) {
  const id=parse(uuid,rawId);
  const row=await db.$transaction(async tx => {
    const row=await tx.media.findUnique({where:{id},select:{objectKey:true,store:true,_count:{select:{covers:true,galleries:true}}}});
    if (!row) throw missing();
    if (row._count.covers || row._count.galleries || (await getSettings(tx)).logoId===id) {
      throw new HttpError(409,'Ảnh đang được sử dụng.');
    }
    await tx.media.delete({where:{id}});
    await audit(tx,actor,'DELETE_MEDIA',id);
    return row;
  },{isolationLevel:'Serializable'});
  if (row.store) await cleanupObject(config,row.store,row.objectKey);
}
