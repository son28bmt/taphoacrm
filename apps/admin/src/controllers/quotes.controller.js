import { createQuote,getQuote } from '../../../../shared/services/quotes.service.js';
import { getSettings } from '../../../../shared/services/settings.service.js';
import { writeQuotePdf } from '../../../../shared/services/quote-pdf.js';

const quoteBase=id=>'/quan-tri/yeu-cau/'+id+'/bao-gia';
const reorderLink=(config,quote)=>config.CLIENT_ORIGIN.origin+'/lien-he?bao-gia='+quote.reorderToken;

export async function saveQuote(req,res) {
  const quote=await createQuote(req.app.locals.db,req.actor,req.params.id,req.body);
  if (req.body.continueToOrder==='1') return res.redirect(303,'/quan-tri/van-hanh/don-ban/tu-yeu-cau/'+quote.requestId);
  return res.redirect(303,quoteBase(quote.requestId)+'/'+quote.version);
}

export async function showQuote(req,res) {
  const {db,config}=req.app.locals;
  const quote=await getQuote(db,req.actor,req.params.id,req.params.version);
  return res.render('admin/crm/quote-version',{pageTitle:'Báo giá phiên bản '+quote.version,quote,
    reorderUrl:reorderLink(config,quote),pdfPath:quoteBase(quote.requestId)+'/'+quote.version+'/pdf'});
}

export async function downloadQuote(req,res) {
  const {db,config}=req.app.locals;
  const quote=await getQuote(db,req.actor,req.params.id,req.params.version);
  const site=await getSettings(db);
  res.attachment('bao-gia-'+quote.requestId+'-v'+quote.version+'.pdf');
  writeQuotePdf(res,quote,site.name,reorderLink(config,quote));
}
