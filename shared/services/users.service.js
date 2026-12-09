import { z } from 'zod';
import { email,parse,text,uuid } from '../utils/validation.js';
import { hashPassword } from '../utils/password.js';
import { HttpError,missing } from '../utils/http-error.js';
import { audit } from './audit.service.js';
import { grantOperationsAccess } from './operations.service.js';

export const newUserSchema=z.object({
  name:text(120,2),email,password:z.string().min(12).max(128),roleCode:z.enum(['ADMIN','SALE'])
});
const accountSelect={id:true,name:true,email:true,roleCode:true,active:true,createdAt:true};

export function getUsers(db,where={}) {
  return db.user.findMany({where,select:{...accountSelect,operationsAccess:{
    select:{role:true,branch:{select:{name:true}},team:{select:{name:true}},warehouse:{select:{name:true}}},
    orderBy:[{role:'asc'},{id:'asc'}]
  }},orderBy:[{name:'asc'},{id:'asc'}]});
}
export const firstAdmin = (db,data) => saveAccount(db,null,data,true);
export const createAccount = (db,actor,data,initialAccess) => saveAccount(db,actor,data,false,initialAccess);

async function lockAccounts(tx) {
  // The ADMIN role stays locked until account changes complete, including during bootstrap.
  await tx.$executeRaw`INSERT INTO \`Role\` (code) VALUES ('ADMIN') ON DUPLICATE KEY UPDATE code = code`;
}

async function saveAccount(db,actor,input,first,initialAccess) {
  const {password,...data}=parse(newUserSchema,input);
  const passwordHash=await hashPassword(password);
  return db.$transaction(async tx => {
    await lockAccounts(tx);
    if (first && (data.roleCode!=='ADMIN' || await tx.user.count())) {
      throw new HttpError(409,'Hệ thống đã có tài khoản.');
    }
    await tx.role.upsert({where:{code:data.roleCode},create:{code:data.roleCode},update:{}});
    const user=await tx.user.create({data:{...data,passwordHash},select:accountSelect});
    await audit(tx,actor||user,first?'FIRST_ADMIN':'CREATE_USER',user.id,{role:user.roleCode});
    if (initialAccess) await grantOperationsAccess(tx,actor,{...initialAccess,userId:user.id});
    return user;
  });
}

export async function setAccountActive(db,actor,rawId,active) {
  const id=parse(uuid,rawId);
  if (id===actor.id) throw new HttpError(400,'Không thể khóa tài khoản đang sử dụng.');
  return db.$transaction(async tx => {
    await lockAccounts(tx);
    const user=await tx.user.findUnique({where:{id},select:accountSelect});
    if (!user) throw missing();
    if (user.active===active) return user;
    if (!active && user.roleCode==='ADMIN' && await tx.user.count({where:{roleCode:'ADMIN',active:true}})<2) {
      throw new HttpError(409,'Cần ít nhất một quản trị viên đang hoạt động.');
    }
    const updated=await tx.user.update({where:{id},data:{active,authVersion:{increment:1}},select:accountSelect});
    await audit(tx,actor,active?'ENABLE_USER':'LOCK_USER',id,{before:user.active,after:active});
    return updated;
  });
}
