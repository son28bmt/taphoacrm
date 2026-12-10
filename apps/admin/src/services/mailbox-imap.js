import { ImapFlow } from 'imapflow';
import { HttpError,missing } from '../../../../shared/utils/http-error.js';
import { pageSize } from '../../../../shared/utils/pagination.js';

const maxTextBytes=32768;
export const imapMessageId=/^imap-(\d{1,20})-([1-9]\d{0,9})$/;

async function useImap(config,operation) {
  const client=new ImapFlow({
    host:config.MAILBOX_ORIGIN.hostname,port:993,secure:true,
    // OxMail can stall on the SASL continuation. LOGIN uses the verified TLS connection directly.
    auth:{user:config.MAILBOX_USER,pass:config.MAILBOX_PASSWORD,loginMethod:'LOGIN'},
    logger:false,disableAutoIdle:true,disableCompression:true,disableAutoEnable:true,
    connectionTimeout:6000,greetingTimeout:4000,socketTimeout:12000,
    maxLiteralSize:512*1024,maxLineLength:512*1024,maxResponseSize:1024*1024
  });
  client.on('error',()=>{});
  let step='kết nối hoặc đăng nhập';
  try {
    await client.connect();
    step='mở Inbox';
    const inbox=await client.mailboxOpen('INBOX',{readOnly:true});
    step='đọc thư';
    return await operation(client,inbox);
  } catch(error) {
    if (error instanceof HttpError) throw error;
    if (error.authenticationFailed||error.serverResponseCode==='AUTHENTICATIONFAILED') {
      throw new HttpError(502,'OxMail từ chối đăng nhập IMAP. Kiểm tra email đầy đủ và mật khẩu ứng dụng của chính hộp thư này.');
    }
    if (client.authenticated&&step==='kết nối hoặc đăng nhập') step='khởi tạo phiên sau khi đăng nhập';
    const code=typeof error.code==='string'&&/^[a-zA-Z0-9_-]{1,48}$/.test(error.code)?' ('+error.code+')':'';
    const detail=['ETIMEOUT','CONNECT_TIMEOUT','ETIMEDOUT'].includes(error.code)?'hết thời gian chờ':'kết nối bị gián đoạn';
    throw new HttpError(502,'IMAP chưa '+step+' được, '+detail+code+'.');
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
