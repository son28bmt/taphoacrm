import { HttpError } from '../utils/http-error.js';

export function errors(error,req,res,next) {
  if (res.headersSent) return next(error);
  let status = error instanceof HttpError ? error.status : 500;
  let message = error instanceof HttpError ? error.message : 'Có lỗi xử lý. Vui lòng thử lại sau.';
  if (error.code==='P2002') {
    status=409;
    message='Dữ liệu đã được sử dụng. Hãy kiểm tra email, slug hoặc SKU.';
  }
  if (error.code==='P2003' || error.code==='P2034') {
    status=409;
    message='Dữ liệu có thay đổi hoặc đang được tham chiếu. Hãy tải lại rồi thử lại.';
  }
  if (error.type==='entity.too.large' || error.type==='entity.parse.failed') {
    status=error.status;
    message='Dữ liệu gửi lên quá lớn hoặc sai định dạng.';
  }
  if (status===500) console.error('Quang Son CRM error',error.name,error.code||'');
  return req.originalUrl.startsWith('/api/')?res.status(status).json({error:message}):
    res.status(status).render('errors/error',{status,message,pageTitle:'Lỗi '+status});
}
