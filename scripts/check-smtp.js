import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { loadConfig } from '../shared/config/env.js';
import { makeMailer } from '../shared/config/mail.js';

async function main() {
  const [app,recipient]=process.argv.slice(2);
  if (!['client','admin'].includes(app)||!z.string().email().safeParse(recipient).success) {
    throw new Error('Dùng npm run mail:check -- <client|admin> <email nhận thử>');
  }
  const config=loadConfig(app);
  const send=makeMailer(config);
  if (!send) throw new Error('Cần cấu hình SMTP_HOST cho dịch vụ '+app+'.');
  const token=randomUUID();
  const result=await send({to:recipient,subject:'Quang Sơn CRM · Thử SMTP '+app,
    text:'Email kiểm tra đường gửi SMTP của Quang Sơn CRM. Mã đối chiếu '+token+'.',
    messageId:'<'+token+'@'+config.APP_ORIGIN.hostname+'>'});
  if (!result.accepted?.length) throw new Error('SMTP chưa chấp nhận người nhận.');
  console.log('SMTP đã nhận thư thử '+app+'. Mã đối chiếu '+token+'.');
}

main().catch(error=>{
  console.error(error.code?'Kiểm tra SMTP thất bại ('+error.code+').':error.message);
  process.exitCode=1;
});
