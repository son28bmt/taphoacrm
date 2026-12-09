import { pageSize, pagination } from '../utils/pagination.js';

export function audit(db,actor,action,target,detail={}) {
  return db.auditLog.create({data:{actorId:actor?.id,action,target,detail}});
}

export async function listAudit(db,query) {
  const page=pagination(query);
  const items=await db.auditLog.findMany({
    orderBy:[{createdAt:'desc'},{id:'desc'}],skip:page.skip,take:page.take,
    include:{actor:{select:{name:true,email:true}}}
  });
  return {items:items.slice(0,pageSize),page:page.page,hasNext:items.length>pageSize};
}
