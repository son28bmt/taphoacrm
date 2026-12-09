import { z } from 'zod';
import { sessionName,resetSession } from '../../../../shared/config/session.js';
import { countAttempt } from '../../../../shared/middleware/rate-limit.js';
import { changePassword,checkLogin } from '../../../../shared/services/auth.service.js';
import { email,parse } from '../../../../shared/utils/validation.js';

const password=z.string().min(1).max(128);
export function loginPage(req,res) {
  if (req.actor) return res.redirect('/quan-tri');
  return res.render('auth/login',{pageTitle:'Đăng nhập',changed:req.query.changed==='1'});
}

export async function login(req,res) {
  const input=parse(z.object({email,password}),req.body);
  await countAttempt(req,'login-account',input.email,8,900);
  const user=await checkLogin(req.app.locals.db,input.email,input.password);
  await resetSession(req);
  req.session.auth={id:user.id,version:user.authVersion};
  return res.redirect(303,'/quan-tri');
}

export async function logout(req,res) {
  await resetSession(req);
  res.clearCookie(sessionName(req.app.locals.config,'admin'),{path:'/'});
  return res.redirect(303,'/quan-tri/dang-nhap');
}

export const passwordPage = (req,res) => res.render('auth/change-password',{pageTitle:'Đổi mật khẩu'});

export async function updatePassword(req,res) {
  await countAttempt(req,'password',req.actor.id,6,900);
  const input=parse(z.object({current:password,password:z.string().min(12).max(128)}),req.body);
  await changePassword(req.app.locals.db,req.actor,input.current,input.password);
  await resetSession(req);
  res.clearCookie(sessionName(req.app.locals.config,'admin'),{path:'/'});
  return res.redirect(303,'/quan-tri/dang-nhap?changed=1');
}
