import { z } from 'zod';
import { HttpError,missing,forbidden } from '../utils/http-error.js';
import { parse,text,uuid } from '../utils/validation.js';
import { requestScope } from '../utils/request-scope.js';
import { requestFilter } from '../utils/request-filters.js';
import { activeStatuses,nextStatuses,statuses } from '../utils/request-status.js';
import { dateOnly } from '../utils/dates.js';
import { pageSize,pagination } from '../utils/pagination.js';
import { audit } from './audit.service.js';

export const requestSelect={
  id:true,kind:true,status:true,customerId:true,ownerId:true,contactName:true,contactEmail:true,message:true,
  interestName:true,interestCode:true,source:true,createdAt:true,conflict:true,consentAt:true,consentPolicy:true,followUpOn:true,lossReason:true,
  customer:{select:{id:true,name:true,phone:true,email:true}},
  owner:{select:{id:true,name:true}}
};
export const requestOrder=[{createdAt:'desc'},{id:'desc'}];

export async function listRequests(db,actor,filters,query,{orderLinks=false}={}) {
  const page=pagination(query);
  const items=await db.request.findMany({
    where:requestFilter(actor,filters),orderBy:requestOrder,
    select:{...requestSelect,...(orderLinks?{salesOrder:{select:{id:true}}}:{})},skip:page.skip,take:page.take
  });
  return {items:items.slice(0,pageSize),page:page.page,hasNext:items.length>pageSize};
}

export async function getRequest(db,actor,id,{orderLinks=false}={}) {
  const admin=actor.roleCode==='ADMIN';
  const item=await db.request.findFirst({where:{id:parse(uuid,id),...requestScope(actor)},
    select:{...requestSelect,
      ...(orderLinks?{salesOrder:{select:{id:true}}}:{}),
      items:{orderBy:{position:'asc'},select:{id:true,sku:true,title:true,quantity:true,unit:true}},
      history:{orderBy:[{createdAt:'desc'},{id:'desc'}],select:{action:true,actorName:true,before:true,after:true,createdAt:true}},
      careNotes:{orderBy:[{createdAt:'desc'},{id:'desc'}],select:{body:true,actorName:true,createdAt:true}},
      ...(admin?{notifications:{orderBy:{createdAt:'desc'},include:{attemptsLog:{orderBy:{number:'desc'}}}}}:{})
    }});
  if (!item) throw missing();
  return item;
}

const statusChange=z.object({status:z.enum(Object.keys(statuses)),lossReason:text(500).optional()});
const assignment=z.object({ownerId:z.union([z.literal(''),uuid]).transform(value=>value||null)});
const note=z.object({body:text(3000,1)});
function recordHistory(tx,id,actor,action,before,after) {
  return tx.requestHistory.create({data:{requestId:id,actorId:actor.id,actorName:actor.name,action,before,after}});
}

export async function changeRequest(db,actor,rawId,action,input) {
  const id=parse(uuid,rawId);
  if (action==='assign' && actor.roleCode!=='ADMIN') throw forbidden();
  return db.$transaction(async tx => {
    const where={id,...requestScope(actor)};
    const current=await tx.request.findFirst({where,select:{id:true,ownerId:true,status:true,revision:true,followUpOn:true,lossReason:true,
      owner:{select:{name:true}}}});
    if (!current) throw missing();
    const update=async data=>{
      const result=await tx.request.updateMany({where:{...where,revision:current.revision},data:{...data,revision:{increment:1}}});
      if (!result.count) throw new HttpError(409,'Yêu cầu vừa thay đổi. Hãy tải lại trang.');
    };
    if (action==='status') {
      const {status,lossReason}=parse(statusChange,input);
      if (!nextStatuses(current.status,actor.roleCode).includes(status)) throw new HttpError(400,'Không thể chuyển sang trạng thái này.');
      if (status==='LOST' && !lossReason) throw new HttpError(400,'Nhập lý do mất khách hoặc hủy yêu cầu.');
      const reason=status==='LOST'?lossReason:null;
      await update({status,lossReason:reason,...(!activeStatuses.includes(status)?{followUpOn:null}:{})});
      await recordHistory(tx,id,actor,'STATUS',{status:current.status,lossReason:current.lossReason},
        {status,lossReason:reason});
      return null;
    }
    if (action==='followUp') {
      if (!activeStatuses.includes(current.status)) throw new HttpError(400,'Chỉ hẹn lại cho yêu cầu đang xử lý.');
      const value=parse(text(10),input.followUpOn);
      const followUpOn=value?dateOnly(value):null;
      if (+followUpOn===+current.followUpOn) return null;
      await update({followUpOn});
      await recordHistory(tx,id,actor,'FOLLOW_UP',{followUpOn:current.followUpOn?.toISOString().slice(0,10)||null},
        {followUpOn:value||null});
      return null;
    }
    if (action==='note') {
      const {body}=parse(note,input);
      await update({});
      const saved=await tx.careNote.create({data:{requestId:id,actorId:actor.id,actorName:actor.name,body},select:{id:true}});
      await recordHistory(tx,id,actor,'CARE_NOTE',{}, {noteId:saved.id});
      return null;
    }
    if (action==='assign') {
      const {ownerId}=parse(assignment,input);
      if (ownerId===current.ownerId) return null;
      const owner=ownerId?await tx.user.findFirst({
        where:{id:ownerId,roleCode:'SALE',active:true},select:{id:true,name:true,email:true}
      }):null;
      if (ownerId && !owner) throw new HttpError(400,'Nhân viên không khả dụng.');
      await update({ownerId});
      await recordHistory(tx,id,actor,'ASSIGN',{ownerId:current.ownerId,name:current.owner?.name||null},
        {ownerId,name:owner?.name||null});
      await audit(tx,actor,'ASSIGN_REQUEST',id,{from:current.ownerId,to:ownerId});
      if (!owner) return null;
      const notification=await tx.notificationLog.create({data:{requestId:id,recipient:owner.email,kind:'ASSIGNMENT'},select:{id:true}});
      return notification.id;
    }
    throw new HttpError(400,'Hành động không hợp lệ.');
  });
}
