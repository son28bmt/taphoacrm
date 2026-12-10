import { ImapFlow } from 'imapflow';
import { HttpError,missing } from '../../../../shared/utils/http-error.js';
import { pageSize } from '../../../../shared/utils/pagination.js';

const maxTextBytes=32768;
export const imapMessageId=/^imap-(\d{1,20})-([1-9]\d{0,9})$/;

async function useImap(config,operation) {
  const client=new ImapFlow({
    host:config.MAILBOX_ORIGIN.hostname,port:993,secure:true,
    auth:{user:config.MAILBOX_USER,pass:config.MAILBOX_PASSWORD},
    logger:false,disableAutoIdle:true,connectionTimeout:6000,greetingTimeout:4000,socketTimeout:8000,
    maxLiteralSize:512*1024,maxLineLength:512*1024,maxResponseSize:1024*1024
  });
  client.on('error',()=>{});
  try {
    await client.connect();
    const inbox=await client.mailboxOpen('INBOX',{readOnly:true});
    return await operation(client,inbox);
  } catch(error) {
    if (error instanceof HttpError) throw error;
    if (error.authenticationFailed||error.serverResponseCode==='AUTHENTICATIONFAILED') {
      throw new HttpError(502,'OxMail từ chối đăng nhập IMAP. Kiểm tra email đầy đủ và mật khẩu ứng dụng của chính hộp thư này.');
    }
    throw new HttpError(502,'Chưa đọc được thư qua IMAP. Kiểm tra IMAP đang bật trong OxMail và máy chủ kết nối được cổng 993.');
  } finally {
    client.close();
  }
}

function messageSummary(item,uidValidity) {
  const {from,to,subject}=item.envelope||{};
  return {id:'imap-'+uidValidity+'-'+item.uid,from,to,subject,receivedAt:item.internalDate,
    keywords:{$seen:item.flags?.has('\\Seen')}};
}

export async function listImapInbox(config,page) {
  return useImap(config,async(client,inbox)=>{
    const end=inbox.exists-(page-1)*pageSize;
    if (end<=0) return {messages:[],hasNext:false};
    const start=Math.max(1,end-pageSize+1);
    const messages=[];
    for await (const item of client.fetch(start+':'+end,{uid:true,envelope:true,internalDate:true,flags:true})) {
      messages.push(messageSummary(item,inbox.uidValidity));
    }
    return {messages:messages.reverse(),hasNext:start>1};
  });
}

function inspectBody(part,result) {
  if (!part) return;
  if (part.disposition==='attachment'||part.dispositionParameters?.filename||part.parameters?.name) {
    result.hasAttachment=true;
    return;
  }
  if (part.type==='text/plain'&&!result.textPart) result.textPart=part.part||'1';
  for (const child of part.childNodes||[]) inspectBody(child,result);
}

export async function readImapMessage(config,uidValidity,uid) {
  if (uid>4294967295) throw missing();
  return useImap(config,async(client,inbox)=>{
    if (String(inbox.uidValidity)!==uidValidity) throw missing();
    const item=await client.fetchOne(uid,{uid:true,envelope:true,internalDate:true,flags:true,bodyStructure:true},{uid:true});
    if (!item) throw missing();
    const body={hasAttachment:false,textPart:null};
    inspectBody(item.bodyStructure,body);
    const chunks=[];
    let size=0;
    if (body.textPart) {
      const {content}=await client.download(uid,body.textPart,{uid:true,maxBytes:maxTextBytes});
      if (content) for await (const chunk of content) {
        chunks.push(chunk.subarray(0,maxTextBytes-size));
        size+=chunks.at(-1).length;
        if (size>=maxTextBytes) break;
      }
    }
    return {...messageSummary(item,inbox.uidValidity),hasAttachment:body.hasAttachment,
      text:Buffer.concat(chunks).toString('utf8').trim(),truncated:size>=maxTextBytes};
  });
}
