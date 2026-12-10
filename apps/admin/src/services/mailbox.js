import { HttpError,missing } from '../../../../shared/utils/http-error.js';
import { pageSize } from '../../../../shared/utils/pagination.js';
import { imapMessageId,listImapInbox,readImapMessage } from './mailbox-imap.js';

const core='urn:ietf:params:jmap:core';
const mail='urn:ietf:params:jmap:mail';
const summaryFields=['id','from','subject','receivedAt','keywords','hasAttachment'];
const maxResponseBytes=2*1024*1024;
const discoveryRedirects=new Set([301,302,303,307,308]);
const useImapForConfig=new WeakSet();
class JmapAuthenticationError extends Error {}

async function readJson(response) {
  if (!response.ok||!response.body) {
    await response.body?.cancel();
    if ([401,403].includes(response.status)) throw new JmapAuthenticationError();
    throw new Error('Mailbox response rejected');
  }
  const chunks=[];
  let length=0;
  for await (const chunk of response.body) {
    length+=chunk.byteLength;
    if (length>maxResponseBytes) throw new Error('Mailbox response too large');
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

function sameOriginUrl(value,base) {
  if (typeof value!=='string'||!value) throw new Error('Missing mailbox endpoint');
  const url=new URL(value,base);
  if (url.origin!==base.origin||url.username||url.password) throw new Error('Invalid mailbox origin');
  return url;
}

async function openInbox(config) {
  const base=config.MAILBOX_ORIGIN;
  const headers={authorization:'Basic '+Buffer.from(config.MAILBOX_USER+':'+config.MAILBOX_PASSWORD).toString('base64')};
  const signal=AbortSignal.timeout(10000);
  const request=(url,options={})=>fetch(url,{headers,signal,redirect:'manual',...options});
  let url=new URL('/.well-known/jmap',base);
  let response=await request(url);
  if (discoveryRedirects.has(response.status)) {
    const target=response.headers.get('location');
    await response.body?.cancel();
    url=sameOriginUrl(target,url);
    response=await request(url);
  }
  const session=await readJson(response);
  const apiUrl=sameOriginUrl(session.apiUrl,url);
  const accountId=session.primaryAccounts?.[mail];
  if (!accountId) throw new Error('No primary mail account');

  async function call(methodCalls) {
    const data=await readJson(await request(apiUrl,{
      method:'POST',headers:{...headers,'content-type':'application/json'},
      body:JSON.stringify({using:[core,mail],methodCalls})
    }));
    return methodCalls.map(([method,,tag])=>{
      const reply=data.methodResponses?.find(item=>item[2]===tag);
      if (reply?.[0]!==method) throw new Error('Mailbox method failed');
      return reply[1];
    });
  }
  const [folders]=await call([['Mailbox/get',{accountId,properties:['id','role']},'folders']]);
  const inboxId=folders.list.find(folder=>folder.role==='inbox')?.id;
  if (!inboxId) throw new Error('Inbox not found');
  return {call,accountId,inboxId};
}

async function useInbox(config,operation,onAuthenticationError) {
  try { return await operation(await openInbox(config)); }
  catch(error) {
    if (error instanceof HttpError) throw error;
    if (error instanceof JmapAuthenticationError&&onAuthenticationError) return onAuthenticationError();
    throw new HttpError(502,'Chưa kết nối được hộp thư. Kiểm tra địa chỉ máy chủ, tài khoản và mật khẩu ứng dụng.');
  }
}

export async function listInbox(config,page) {
  if (useImapForConfig.has(config)) return listImapInbox(config,page);
  return useInbox(config,async({call,accountId,inboxId})=>{
    const position=(page-1)*pageSize;
    const [query,results]=await call([
      ['Email/query',{accountId,filter:{inMailbox:inboxId},sort:[{property:'receivedAt',isAscending:false}],
        position,limit:pageSize,calculateTotal:true},'query'],
      ['Email/get',{accountId,'#ids':{resultOf:'query',name:'Email/query',path:'/ids'},properties:summaryFields},'results']
    ]);
    const byId=new Map(results.list.map(item=>[item.id,item]));
    return {messages:query.ids.map(id=>byId.get(id)).filter(Boolean),hasNext:position+query.ids.length<query.total};
  },()=>{
    useImapForConfig.add(config);
    return listImapInbox(config,page);
  });
}

export async function readInboxMessage(config,id) {
  const imapId=id.match(imapMessageId);
  if (imapId) return readImapMessage(config,imapId[1],Number(imapId[2]));
  return useInbox(config,async({call,accountId,inboxId})=>{
    const [result]=await call([['Email/get',{accountId,ids:[id],
      properties:[...summaryFields,'to','mailboxIds','textBody','bodyValues','preview'],
      fetchTextBodyValues:true,maxBodyValueBytes:32768},'message']]);
    const message=result.list[0];
    if (!message||!Object.hasOwn(message.mailboxIds,inboxId)) throw missing();
    const values=(message.textBody||[]).filter(part=>part.type==='text/plain').map(part=>message.bodyValues?.[part.partId]).filter(Boolean);
    return {...message,text:values.map(value=>value.value).join('\n\n').trim(),truncated:values.some(value=>value.isTruncated)};
  });
}
