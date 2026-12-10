import { forbidden,missing } from '../utils/http-error.js';
import { parse,uuid } from '../utils/validation.js';
import { getSettings } from './settings.service.js';
import { formatVnd } from '../utils/pricing.js';
import { quotePdfBuffer } from './quote-pdf.js';
import { quotePdfName,quoteReorderUrl } from './quotes.service.js';

const titles={INTAKE:'Yêu cầu mới',CAREER:'Hồ sơ ứng tuyển',ASSIGNMENT:'Phân công yêu cầu'};
const sendingTimeout=15*60*1000;
const retryDelay=5*60*1000;
const maxAutomaticAttempts=3;

export async function queueOrderNotifications(tx,orderIds,kind) {
  const orders=await tx.salesOrder.findMany({where:{id:{in:orderIds}},
    select:{id:true,source:{select:{contactEmail:true}},customer:{select:{email:true}}}});
  const data=orders.flatMap(({id,source,customer})=>{
    const recipient=source?source.contactEmail:customer.email;
    return recipient?[{orderId:id,kind,recipient}]:[];
  });
  if (data.length) await tx.notificationLog.createMany({data,skipDuplicates:true});
}

async function notificationCopy(db,row,config) {
  if (row.kind==='QUOTE_SENT'||row.kind==='QUOTE_FINALIZED') {
    const finalized=row.kind==='QUOTE_FINALIZED';
    const quote=finalized?(await db.salesOrder.findUniqueOrThrow({where:{id:row.orderId},select:{quote:true}})).quote:row.quote;
    const site=await getSettings(db);
    const reorderUrl=quoteReorderUrl(config,quote);
    const summary=finalized?'Quang Sơn đã chốt báo giá phiên bản '+quote.version+' và lập đơn ĐB-'+row.orderId+
      '. Đơn đang chờ xử lý nội bộ. Báo giá đã chốt nằm trong tệp đính kèm.':
      'Quang Sơn gửi bạn báo giá phiên bản '+quote.version+' trong tệp đính kèm.';
    return {subject:(finalized?'Báo giá đã chốt':'Báo giá Quang Sơn')+' · YC-'+quote.requestId+' · Phiên bản '+quote.version,
      text:'Xin chào '+quote.customerName+',\n\n'+summary+' Tổng cộng '+formatVnd(quote.total)+
        '.\n\nTạo yêu cầu mới từ danh sách này\n'+reorderUrl,
      attachments:[{filename:quotePdfName(quote),content:await quotePdfBuffer(quote,site.name,reorderUrl),contentType:'application/pdf'}]};
  }
  if (row.kind==='QUOTE_RECEIVED') {
    return {subject:'Quang Sơn đã nhận yêu cầu báo giá · YC-'+row.requestId,
      text:'Quang Sơn đã tiếp nhận yêu cầu báo giá YC-'+row.requestId+'. Nhân viên sẽ liên hệ để tư vấn và gửi báo giá.'};
  }
  if (row.kind==='ORDER_APPROVED') {
    return {subject:'Đơn hàng đã được duyệt · ĐB-'+row.orderId,
      text:'Quang Sơn đã duyệt đơn hàng ĐB-'+row.orderId+'. Chúng tôi sẽ chuẩn bị hàng và thông báo khi bàn giao cho tài xế.'};
  }
  if (row.kind==='ORDER_SHIPPED') {
    return {subject:'Đơn hàng đang được giao · ĐB-'+row.orderId,
      text:'Quang Sơn đã bàn giao hàng thuộc đơn ĐB-'+row.orderId+' cho tài xế. Đơn hàng có thể được chia thành nhiều lượt giao.'};
  }
  return {subject:titles[row.kind]+' · YC-'+row.requestId,
    text:'Mở yêu cầu trong CRM: '+config.ADMIN_ORIGIN.origin+'/quan-tri/yeu-cau/'+row.requestId};
}

function automaticCandidates(now) {
  return {attempts:{lt:maxAutomaticAttempts},OR:[
    {status:'PENDING'},
    {status:'FAILED',lastTriedAt:{lte:new Date(+now-retryDelay)}},
    {status:'SENDING',lastTriedAt:{lt:new Date(+now-sendingTimeout)}}
  ]};
}

export async function sendNotification(db,config,mailer,rawId,automatic=false) {
  const id=parse(uuid,rawId);
  const now=new Date();
  const threshold=new Date(+now-sendingTimeout);
  const job=await db.$transaction(async tx => {
    const row=await tx.notificationLog.findUnique({where:{id},
      include:{quote:true,request:{select:{owner:{select:{email:true,active:true}}}}}});
    if (!row) throw missing();
    const changed=await tx.notificationLog.updateMany({
      where:{id,attempts:row.attempts,AND:[automatic?automaticCandidates(now):
        {OR:[{status:{in:['PENDING','FAILED']}},{status:'SENDING',lastTriedAt:{lt:threshold}}]}]},
      data:{status:'SENDING',attempts:{increment:1},lastTriedAt:new Date(),error:null}
    });
    if (!changed.count) return null;
    const number=row.attempts+1;
    if (row.status==='SENDING') {
      await tx.notificationAttempt.updateMany({where:{notificationId:id,number:row.attempts,status:'SENDING'},
        data:{status:'FAILED',completedAt:new Date(),error:'Lần gửi trước hết thời gian xác nhận.'}});
    }
    const site=!row.recipient&&['CAREER','INTAKE'].includes(row.kind)?await getSettings(tx):null;
    const recipient=row.recipient||(row.kind==='CAREER'?site?.hrEmail:row.kind==='INTAKE'?site?.notifyEmail:null) || null;
    const outdated=row.kind==='ASSIGNMENT'&&(!row.request?.owner?.active || row.request.owner.email!==recipient);
    await tx.notificationAttempt.create({data:{notificationId:id,number,recipient,status:'SENDING'}});
    return {row,number,recipient,outdated};
  });
  if (!job) return;
  const {row,number,recipient,outdated}=job;
  let error=null;
  if (outdated) error='Phân công đã thay đổi hoặc tài khoản đã khóa.';
  else if (!mailer || !recipient) error='Chưa cấu hình SMTP hoặc email người nhận.';
  else {
    try {
      const message={
        to:recipient,...await notificationCopy(db,row,config),
        messageId:'<'+id+'@'+config.ADMIN_ORIGIN.hostname+'>'
      };
      const result=await mailer(message);
      if (Array.isArray(result?.accepted) && !result.accepted.length) error='Máy chủ SMTP chưa chấp nhận người nhận.';
    } catch { error='Gửi email qua SMTP thất bại.'; }
  }
  const status=error?'FAILED':'SENT';
  await db.$transaction(async tx=>{
    const updated=await tx.notificationLog.updateMany({where:{id,attempts:number,status:'SENDING'},data:{recipient,status,error}});
    await tx.notificationAttempt.updateMany({where:{notificationId:id,number,status:'SENDING'},
      data:{status,error,completedAt:new Date()}});
    if (updated.count&&status==='SENT'&&row.kind==='QUOTE_SENT') {
      const request=await tx.request.findUniqueOrThrow({where:{id:row.requestId},select:{status:true,revision:true}});
      const moved=await tx.request.updateMany({where:{id:row.requestId,revision:request.revision,status:{in:['NEW','WORKING']}},
        data:{status:'QUOTED',revision:{increment:1}}});
      await tx.requestHistory.create({data:{requestId:row.requestId,actorName:'Hệ thống',action:'QUOTE_EMAIL',
        before:{status:request.status},after:{version:row.quote.version,recipient,...(moved.count?{status:'QUOTED'}:{})}}});
    }
  });
}

export async function deliverPendingNotifications(db,config,mailer) {
  if (!mailer) return;
  const rows=await db.notificationLog.findMany({where:automaticCandidates(new Date()),take:12,
    select:{id:true},orderBy:[{lastTriedAt:'asc'},{createdAt:'asc'},{id:'asc'}]});
  for (const {id} of rows) {
    try { await sendNotification(db,config,mailer,id,true); }
    catch(error) { console.error('Notification retry failed',error.code||error.name); }
  }
}

export async function retryNotification(db,config,mailer,actor,requestId,id) {
  if (actor.roleCode!=='ADMIN') throw forbidden();
  const item=await db.notificationLog.findFirst({
    where:{id:parse(uuid,id),requestId:parse(uuid,requestId)},select:{id:true}
  });
  if (!item) throw missing();
  return sendNotification(db,config,mailer,item.id);
}

export async function deliverSafely(app,id) {
  if (!id) return;
  const {db,config,mailer}=app.locals;
  try { await sendNotification(db,config,mailer,id); }
  catch(error) { console.error('Notification processing failed',error.code||error.name); }
}
