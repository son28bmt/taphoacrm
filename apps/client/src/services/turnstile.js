import { HttpError } from '../../../../shared/utils/http-error.js';

export const inquiryAction='send_inquiry';

export async function verifyInquiryChallenge(config,token) {
  if (!config.TURNSTILE_SECRET_KEY) return;
  if (typeof token!=='string'||!token.trim()||token.length>2048) {
    throw new HttpError(400,'Hãy hoàn tất xác nhận bạn không phải người máy trước khi gửi yêu cầu.');
  }
  let result;
  try {
    const response=await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify',{
      method:'POST',
      body:new URLSearchParams({secret:config.TURNSTILE_SECRET_KEY,response:token}),
      redirect:'error',
      signal:AbortSignal.timeout(5000)
    });
    if (!response.ok) throw new Error('Turnstile Siteverify failed');
    result=await response.json();
  } catch {
    throw new HttpError(503,'Chưa thể kiểm tra xác nhận. Vui lòng thử gửi lại sau.');
  }
  if (result?.success!==true||result.action!==inquiryAction||result.hostname!==config.APP_ORIGIN.hostname) {
    throw new HttpError(400,'Xác nhận không hợp lệ hoặc đã hết hạn. Hãy quay lại và xác nhận lại trước khi gửi.');
  }
}
