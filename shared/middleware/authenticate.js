import { HttpError } from '../utils/http-error.js';

export const userFields = {id:true,name:true,email:true,roleCode:true,active:true,authVersion:true,
  operationsAccess:{select:{role:true}}};

export async function loadActor(req,res,next) {
  const auth = req.session.auth;
  req.actor = null;
  if (auth) {
    const user = await req.app.locals.db.user.findUnique({where:{id:auth.id},select:userFields});
    if (user?.active && user.authVersion===auth.version) req.actor=user;
    else delete req.session.auth;
  }
  res.locals.actor=req.actor;
  next();
}

export function authenticate(req,res,next) {
  if (req.actor) return next();
  if (req.originalUrl.startsWith('/api/')) throw new HttpError(401,'Vui lòng đăng nhập.');
  return res.redirect(303,'/quan-tri/dang-nhap');
}
