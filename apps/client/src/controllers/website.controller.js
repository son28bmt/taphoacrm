import { randomUUID } from 'node:crypto';
import { businessName,consentPurposes,getSettings,privacyNotice,privacyVersion,publicSections } from '../../../../shared/services/settings.service.js';
import { getCategories } from '../../../../shared/services/categories.service.js';
import { publicContent,publicDetail,publicListing,publicContentWhere } from '../../../../shared/services/content.service.js';
import { detailPath,pageSeo,sitemap } from '../../../../shared/services/seo.service.js';
import { missing } from '../../../../shared/utils/http-error.js';
import { uuid } from '../../../../shared/utils/validation.js';
import { reorderProducts } from '../../../../shared/services/quotes.service.js';

const sectionByPath=new Map(Object.entries(publicSections).map(([kind,[segment]])=>[segment,kind]));
const vndFormat=new Intl.NumberFormat('vi-VN');
const displayPrice=value=>/^\d+$/.test(value)?vndFormat.format(BigInt(value))+' đ':value;

function render(req,res,template,site,props={}) {
  const {pageTitle,record,canonicalPath=req.path,seoPath=canonicalPath}=props;
  const origin=req.app.locals.config.APP_ORIGIN.origin;
  return res.render('website/'+template,{site,publicSections,detailPath,displayPrice,businessName,consentPurposes,
    seo:pageSeo(site,seoPath,pageTitle,record),canonical:origin+canonicalPath,...props});
}
function listingPath(path,{group,q},page) {
  const params=new URLSearchParams();
  if (group) params.set('group',group);
  if (q) params.set('q',q);
  if (page>1) params.set('page',String(page));
  return params.size?path+'?'+params:path;
}
function inquiry(req,site,kind,source,interest=null) {
  return {kind,source,interest,submissionKey:randomUUID(),
    policy:privacyVersion(site,Boolean(req.app.locals.config.TURNSTILE_SITE_KEY))};
}

export async function home(req,res) {
  const {db}=req.app.locals;
  const [site,slides,about,products,projects,news,partners,milestones]=await Promise.all([
    getSettings(db),publicContent(db,'SLIDE',8),publicContent(db,'ABOUT',1),publicContent(db,'PRODUCT',8),
    publicContent(db,'PROJECT',4),publicContent(db,'NEWS',4),publicContent(db,'PARTNER',8),publicContent(db,'MILESTONE',4)
  ]);
  return render(req,res,'home',site,{pageTitle:'',slides,about:about[0],products,projects,news,partners,
    milestones:site.showMilestones?milestones:[]});
}
export async function listing(req,res) {
  const kind=sectionByPath.get(req.params.section);
  if (!kind) throw missing();
  const {db}=req.app.locals;
  const [site,rows,categories]=await Promise.all([
    getSettings(db),publicListing(db,kind,req.query),
    ['PRODUCT','PROJECT'].includes(kind)?getCategories(db,{kind,status:'PUBLISHED'}):[]
  ]);
  if (rows.page>1 && !rows.items.length) throw missing();
  const path='/'+publicSections[kind][0];
  const {page,filter,hasNext}=rows;
  const pager={page,
    prev:page>1?listingPath(path,filter,page-1):null,
    next:hasNext?listingPath(path,filter,page+1):null
  };
  const about=kind==='ABOUT'&&rows.page===1&&rows.items.length===1&&!rows.hasNext?rows.items[0]:null;
  return render(req,res,kind==='PRODUCT'?'catalog':'content-list',site,{
    pageTitle:publicSections[kind][1],kind,categories,rows,about,pager,seoPath:path,
    canonicalPath:listingPath(path,{group:filter.group},filter.q?1:page),noindex:Boolean(filter.q)
  });
}
export async function detail(req,res) {
  const kind=sectionByPath.get(req.params.section);
  if (!kind || !/^[a-z0-9-]{1,160}$/.test(req.params.slug)) throw missing();
  const {db}=req.app.locals;
  const [site,record]=await Promise.all([getSettings(db),publicDetail(db,kind,req.params.slug)]);
  const form=kind==='CAREER'&&site.careersEnabled?inquiry(req,site,'CAREER',req.path,record):null;
  return render(req,res,kind==='PRODUCT'?'product':'content-detail',site,{pageTitle:record.title,record,form,kind});
}
export async function contact(req,res) {
  const {db}=req.app.locals;
  const [site,helpers]=await Promise.all([getSettings(db),publicContent(db,'SUPPORT',50)]);
  const reorder=Object.hasOwn(req.query,'bao-gia')?await reorderProducts(db,req.query['bao-gia'],site.showPrices):null;
  const kind=reorder?'QUOTE':['QUOTE','CONSULT','CONTACT'].includes(req.query.type)?req.query.type:'CONTACT';
  const id=uuid.safeParse(req.query.item);
  const interest=id.success?await db.content.findFirst({
    where:{AND:[publicContentWhere,{id:id.data,kind:{in:['PRODUCT','PROJECT','SERVICE']}}]},
    select:{id:true,title:true,kind:true,slug:true,code:true,orderUnit:true,minOrderQty:true}
  }):null;
  if (req.query.item&&!interest) throw missing();
  const categories=!interest||interest.kind==='PRODUCT'?await getCategories(db,{kind:'PRODUCT',status:'PUBLISHED'}):[];
  return render(req,res,'contact',site,{pageTitle:kind==='QUOTE'?'Yêu cầu báo giá':'Liên hệ',helpers,
    form:{...inquiry(req,site,kind,interest?detailPath(interest.kind,interest.slug):req.path,interest),reorder,categories}});
}
export async function privacy(req,res) {
  const site=await getSettings(req.app.locals.db);
  const notice=privacyNotice(site,Boolean(req.app.locals.config.TURNSTILE_SITE_KEY));
  return render(req,res,'privacy',site,{pageTitle:'Chính sách bảo mật',notice});
}
export async function salesTerms(req,res) {
  const site=await getSettings(req.app.locals.db);
  return render(req,res,'sales-terms',site,{pageTitle:'Điều kiện giao dịch'});
}
export async function sitemapPage(req,res) {
  const {db,config}=req.app.locals;
  return res.type('application/xml').send(await sitemap(db,config.APP_ORIGIN.origin));
}

export function robots(req,res) {
  const origin=req.app.locals.config.APP_ORIGIN.origin;
  return res.type('text/plain').send('User-agent: *\nDisallow: /quan-tri\nDisallow: /api/\nDisallow: /gui-yeu-cau\nSitemap: '+origin+'/sitemap.xml\n');
}
