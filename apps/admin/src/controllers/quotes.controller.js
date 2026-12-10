import { createQuote,getQuote,queueQuoteEmail,quotePdfName,quoteReorderUrl } from '../../../../shared/services/quotes.service.js';
import { sendNotification } from '../../../../shared/services/notifications.service.js';
import { businessName,getSettings } from '../../../../shared/services/settings.service.js';
import { writeQuotePdf } from '../../../../shared/services/quote-pdf.js';
import { HttpError } from '../../../../shared/utils/http-error.js';

const quoteBase=id=>'/quan-tri/yeu-cau/'+id+'/bao-gia';

export async function saveQuote(req,res) {
  const quote=await createQuote(req.app.locals.db,req.actor,req.params.id,req.body);
  if (req.body.continueToOrder==='1') return res.redirect(303,'/quan-tri/van-hanh/don-ban/tu-yeu-cau/'+quote.requestId);
  return res.redirect(303,quoteBase(quote.requestId)+'/'+quote.version);
}

export async function showQuote(req,res) {
  const {db,config,mailer}=req.app.locals;
  const quote=await getQuote(db,req.actor,req.params.id,req.params.version);
  const path=quoteBase(quote.requestId)+'/'+quote.version;
  return res.render('admin/crm/quote-version',{pageTitle:'Báo giá phiên bản '+quote.version,quote,
    reorderUrl:quoteReorderUrl(config,quote),pdfPath:path+'/pdf',sendPath:path+'/gui-email',canMail:Boolean(mailer)});
}

export async function sendQuote(req,res) {
  const {db,config,mailer}=req.app.locals;
  if (!mailer) throw new HttpError(503,'Cần cấu hình SMTP trước khi gửi báo giá.');
  const id=await queueQuoteEmail(db,req.actor,req.params.id,req.params.version);
  await sendNotification(db,config,mailer,id);
  return res.redirect(303,quoteBase(req.params.id)+'/'+req.params.version+'#gui-bao-gia');
}

export async function downloadQuote(req,res) {
  const {db,config}=req.app.locals;
  const quote=await getQuote(db,req.actor,req.params.id,req.params.version);
  const site=await getSettings(db);
  res.attachment(quotePdfName(quote));
  writeQuotePdf(res,quote,businessName(site),quoteReorderUrl(config,quote));
}
