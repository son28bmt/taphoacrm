import nodemailer from 'nodemailer';

export function makeMailer(config) {
  if (!config.SMTP_HOST) return null;
  const transport = nodemailer.createTransport({
    host:config.SMTP_HOST, port:config.SMTP_PORT, secure:config.SMTP_SECURE==='true',
    requireTLS:true, auth:config.SMTP_USER?{user:config.SMTP_USER,pass:config.SMTP_PASSWORD}:undefined,
    connectionTimeout:8000, greetingTimeout:8000, socketTimeout:10000
  });
  return message => transport.sendMail({
    from:message.fromName?{name:message.fromName,address:config.SMTP_FROM}:config.SMTP_FROM,
    to:message.to,subject:message.subject,text:message.text,html:message.html,
    messageId:message.messageId,attachments:message.attachments
  });
}
