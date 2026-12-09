import { randomBytes, timingSafeEqual } from 'node:crypto';
import { HttpError } from '../utils/http-error.js';

export function sessionCsrf(req) {
  req.session.csrf ||= randomBytes(32).toString('hex');
  return req.session.csrf;
}

export function issueCsrf(req,res,next) {
  if (req.method==='GET') {
    res.locals.csrf = () => sessionCsrf(req);
  }
  next();
}

export function verifyOrigin(req,res,next) {
  if (['GET','HEAD','OPTIONS'].includes(req.method)) return next();
  const origin = req.get('origin');
  const referer = req.get('referer');
  let from = origin;
  if (!from && referer) {
    try { from = new URL(referer).origin; } catch { from = null; }
  }
  if (from && from!==req.app.locals.config.APP_ORIGIN.origin || req.get('sec-fetch-site')==='cross-site') {
    throw new HttpError(403,'Nguồn gửi biểu mẫu không hợp lệ.');
  }
  return next();
}

export function verifyCsrf(req,res,next) {
  const candidate = req.get('x-csrf-token') || req.body?._csrf;
  const stored = req.session.csrf;
  if (typeof candidate!=='string' || !/^[a-f0-9]{64}$/.test(candidate) || !stored ||
      !timingSafeEqual(Buffer.from(candidate,'hex'),Buffer.from(stored,'hex'))) {
    throw new HttpError(403,'Phiên biểu mẫu hết hạn. Hãy tải lại trang và thử lại.');
  }
  res.locals.csrf=()=>req.session?.csrf??'';
  return next();
}
