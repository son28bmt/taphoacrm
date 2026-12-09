import { createHmac } from 'node:crypto';
import { HttpError } from '../utils/http-error.js';

export async function countAttempt(req,bucket,key,limit,duration) {
  const now=new Date();
  const id=createHmac('sha256',req.app.locals.config.SESSION_SECRET).update(bucket+'|'+key).digest('hex');
  const db=req.app.locals.db;
  const expiresAt=new Date(+now+duration*1000);
  const result=await db.$transaction(async tx => {
    await tx.$executeRaw`
      INSERT INTO \`RateBucket\` (id,hits,expiresAt) VALUES (${id},1,${expiresAt})
      ON DUPLICATE KEY UPDATE
        hits = IF(expiresAt <= ${now},1,hits+1),
        expiresAt = IF(expiresAt <= ${now},${expiresAt},expiresAt)`;
    return tx.rateBucket.findUniqueOrThrow({where:{id}});
  });
  if (result.hits>limit) {
    req.res.set('Retry-After',String(Math.max(1,Math.ceil((+result.expiresAt-+now)/1000))));
    throw new HttpError(429,'Bạn đã thao tác quá nhiều lần. Vui lòng thử lại sau.');
  }
}
export const limitByIp = (bucket,limit,duration) => async (req,res,next) => {
  await countAttempt(req,bucket,req.ip,limit,duration);
  next();
};
