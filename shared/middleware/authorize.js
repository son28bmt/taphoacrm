import { forbidden } from '../utils/http-error.js';

export function adminOnly(req,res,next) {
  if (req.actor?.roleCode!=='ADMIN') throw forbidden();
  return next();
}
