import { z } from 'zod';
import { parse,text,uuid } from '../utils/validation.js';
import { HttpError,missing } from '../utils/http-error.js';
import { slugify } from '../utils/slug.js';
import { audit } from './audit.service.js';

export const categoryKinds=['PRODUCT','PROJECT'];
export const publications={DRAFT:'Nháp',PUBLISHED:'Xuất bản',HIDDEN:'Ẩn'};
export const publication=z.enum(['DRAFT','PUBLISHED','HIDDEN']);
export const sortOrder=z.coerce.number().int().min(-99999).max(99999).default(0);
const categoryInput=z.object({name:text(120,2),slug:text(160).optional(),kind:z.enum(categoryKinds),
  status:publication,sortOrder});

export function getCategories(db,filter={}) {
  return db.category.findMany({where:filter,orderBy:[{sortOrder:'asc'},{name:'asc'},{id:'asc'}]});
}

export async function saveCategory(db,actor,rawId,input) {
  const id=rawId?parse(uuid,rawId):null;
  const fields=parse(categoryInput,input);
  const slug=slugify(fields.slug||fields.name);
  if (!slug) throw new HttpError(400,'Slug không hợp lệ.');
  return db.$transaction(async tx => {
    const old=id?await tx.category.findUnique({where:{id},include:{_count:{select:{contents:true}}}}):null;
    if (id&&!old) throw missing();
    if (old && old.kind!==fields.kind && old._count.contents) {
      throw new HttpError(409,'Chuyển các nội dung sang danh mục khác trước khi đổi loại danh mục.');
    }
    const data={...fields,slug};
    const row=id?await tx.category.update({where:{id},data}):await tx.category.create({data});
    await audit(tx,actor,id?'UPDATE_CATEGORY':'CREATE_CATEGORY',row.id);
    return row;
  },{isolationLevel:'Serializable'});
}

export async function deleteCategory(db,actor,rawId) {
  const id=parse(uuid,rawId);
  await db.$transaction(async tx => {
    const row=await tx.category.findUnique({where:{id}});
    if (!row) throw missing();
    await tx.category.delete({where:{id}});
    await audit(tx,actor,'DELETE_CATEGORY',id);
  });
}
