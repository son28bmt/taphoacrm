import { hashPassword, matchPassword } from '../utils/password.js';
import { HttpError } from '../utils/http-error.js';
import { audit } from './audit.service.js';

export async function checkLogin(db,email,password) {
  const user=await db.user.findUnique({where:{email}});
  const valid=await matchPassword(password,user?.passwordHash);
  if (!user?.active || !valid) throw new HttpError(401,'Email hoặc mật khẩu không đúng.');
  await audit(db,user,'LOGIN',user.id);
  return user;
}

export async function changePassword(db,actor,current,password) {
  const user=await db.user.findUnique({where:{id:actor.id}});
  if (!user?.active || !await matchPassword(current,user?.passwordHash)) throw new HttpError(400,'Mật khẩu hiện tại không đúng.');
  const passwordHash=await hashPassword(password);
  await db.$transaction(async tx => {
    const changed=await tx.user.updateMany({where:{id:actor.id,authVersion:user.authVersion,active:true},data:{
      passwordHash,authVersion:{increment:1}
    }});
    if (!changed.count) throw new HttpError(409,'Tài khoản vừa thay đổi. Hãy đăng nhập lại.');
    await audit(tx,actor,'CHANGE_PASSWORD',actor.id);
  });
}
