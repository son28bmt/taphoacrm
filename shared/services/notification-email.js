import { fileURLToPath } from 'node:url';
import ejs from 'ejs';
import { formatVnd } from '../utils/pricing.js';
import { requestKinds } from '../utils/request-status.js';
import { getSettings } from './settings.service.js';
import { quotePdfBuffer } from './quote-pdf.js';
import { quotePdfName,quoteReorderUrl } from './quotes.service.js';

const template=fileURLToPath(new URL('../views/email/notification.ejs',import.meta.url));
const internalCopy={
  INTAKE:{title:'Có yêu cầu mới từ website',intro:'Một yêu cầu mới đã được tiếp nhận. Mở CRM để xem thông tin và liên hệ với khách.'},
  CAREER:{title:'Có hồ sơ ứng tuyển mới',intro:'Website vừa tiếp nhận một hồ sơ ứng tuyển. Bạn có thể xem thông tin ứng viên trong CRM.'},
  ASSIGNMENT:{title:'Bạn được phân công một yêu cầu',intro:'Yêu cầu này đã được giao cho bạn. Mở CRM để kiểm tra nội dung và liên hệ khách hàng.'}
};

async function quoteEmail(db,row,config,site) {
  const finalized=row.kind==='QUOTE_FINALIZED';
  const quote=finalized?(await db.salesOrder.findUniqueOrThrow({where:{id:row.orderId},select:{quote:true}})).quote:row.quote;
  const reorderUrl=quoteReorderUrl(config,quote);
  const title=finalized?'Báo giá đã chốt':'Báo giá Quang Sơn';
  return {
    title,subject:title+' · Phiên bản '+quote.version,greeting:'Chào '+quote.customerName+',',
    intro:finalized?'Báo giá đã được chốt và đơn hàng đang chờ xử lý. Bạn có thể xem báo giá chính thức trong tệp PDF đính kèm.':
      'Cảm ơn bạn đã quan tâm đến sản phẩm của Quang Sơn. Vui lòng xem bảng giá và quy cách trong tệp PDF đính kèm.',
    facts:[
      [finalized?'Mã đơn hàng':'Mã yêu cầu',finalized?'ĐB-'+row.orderId:'YC-'+quote.requestId],
      ['Phiên bản báo giá',quote.version],
      ['Tổng cộng',formatVnd(quote.total)]
    ],
    detail:'Bạn có thể trả lời email này nếu cần trao đổi về báo giá.',
    action:{label:'Tạo yêu cầu mới từ báo giá',url:reorderUrl},
    attachments:[{filename:quotePdfName(quote),content:await quotePdfBuffer(quote,site.name,reorderUrl),contentType:'application/pdf'}]
  };
}

async function emailContent(db,row,config,site) {
  if (row.kind==='QUOTE_SENT'||row.kind==='QUOTE_FINALIZED') return quoteEmail(db,row,config,site);
  if (row.kind==='QUOTE_RECEIVED') {
    return {
      subject:'Quang Sơn đã nhận yêu cầu báo giá',title:'Đã nhận yêu cầu báo giá',
      greeting:row.request?.contactName?'Chào '+row.request.contactName+',':'Chào bạn,',
      intro:'Cảm ơn bạn đã gửi yêu cầu. Quang Sơn sẽ kiểm tra danh sách mặt hàng và liên hệ để tư vấn, gửi báo giá.',
      facts:[['Mã yêu cầu','YC-'+row.requestId]],
      detail:'Nếu cần bổ sung thông tin giao hàng hoặc thay đổi số lượng, bạn có thể trả lời email này.'
    };
  }
  if (row.kind==='ORDER_APPROVED'||row.kind==='ORDER_SHIPPED') {
    const shipped=row.kind==='ORDER_SHIPPED';
    const title=shipped?'Đơn hàng đang được giao':'Đơn hàng đã được duyệt';
    return {
      title,subject:title+' · Quang Sơn',greeting:'Chào bạn,',
      intro:shipped?'Quang Sơn đã bàn giao hàng cho tài xế. Đơn hàng có thể được giao thành nhiều lượt.':
        'Quang Sơn đã duyệt đơn và đang chuẩn bị hàng. Bạn sẽ nhận thêm thông báo khi hàng được bàn giao cho tài xế.',
      facts:[['Mã đơn hàng','ĐB-'+row.orderId],['Trạng thái',shipped?'Đang giao':'Đã duyệt']],
      detail:shipped?'Nếu cần trao đổi về việc nhận hàng, bạn có thể trả lời email này.':null
    };
  }
  const copy=internalCopy[row.kind];
  return {...copy,subject:copy.title+' · Quang Sơn CRM',internal:true,
    facts:[['Mã yêu cầu','YC-'+row.requestId],['Loại yêu cầu',requestKinds[row.request?.kind]||'Yêu cầu khách hàng']],
    action:{label:'Mở yêu cầu trong CRM',url:config.ADMIN_ORIGIN.origin+'/quan-tri/yeu-cau/'+row.requestId}
  };
}

export async function buildNotificationEmail(db,row,config) {
  const site=await getSettings(db);
  const content=await emailContent(db,row,config,site);
  const brand=site.name;
  const footer=content.internal?'Thông báo nghiệp vụ từ Quang Sơn CRM.':
    [site.legalName||brand,site.phone&&'Điện thoại '+site.phone].filter(Boolean).join(' · ');
  const {subject,title,greeting,intro,facts,detail,action,attachments}=content;
  const text=[title,greeting,intro,facts.map(([label,value])=>label+': '+value).join('\n'),detail,footer,
    action&&action.label+': '+action.url].filter(Boolean).join('\n\n');
  const html=await ejs.renderFile(template,{subject,title,greeting,intro,facts,detail,action,brand,footer});
  return {subject,text,html,fromName:brand,...(attachments?{attachments}:{})};
}
