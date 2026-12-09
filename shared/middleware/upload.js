import multer from 'multer';
import { HttpError } from '../utils/http-error.js';

const multipart = multer({storage:multer.memoryStorage(),limits:{fileSize:2_000_000,files:1,fields:2,parts:3}});
const deliveryMultipart=multer({storage:multer.memoryStorage(),
  limits:{fileSize:2_000_000,files:1,fields:40,parts:42}}).single('evidence');

export function uploadImage(req,res,next) {
  multipart.single('image')(req,res,error => {
    if (error) return next(new HttpError(error.code==='LIMIT_FILE_SIZE'?413:400,'Ảnh tải lên không hợp lệ hoặc quá 2 MB.'));
    return next();
  });
}

export function uploadDeliveryEvidence(req,res,next) {
  deliveryMultipart(req,res,error=>{
    if (error) return next(new HttpError(error.code==='LIMIT_FILE_SIZE'?413:400,'Chọn một ảnh hoặc PDF tối đa 2 MB.'));
    return next();
  });
}
