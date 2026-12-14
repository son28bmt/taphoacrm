import { Router } from 'express';
import { contact,detail,home,listing,privacy,robots,salesTerms,sitemapPage } from '../controllers/website.controller.js';
import { submit } from '../controllers/intake.controller.js';
import { getMedia } from '../../../../shared/services/media.service.js';
import { verifyCsrf } from '../../../../shared/middleware/csrf.js';
import { limitByIp } from '../../../../shared/middleware/rate-limit.js';
import { quoteCatalog,quoteProducts } from '../../../../shared/services/content.service.js';

export const websiteRoutes=Router();
websiteRoutes.get('/',home);
websiteRoutes.get('/lien-he',contact);
websiteRoutes.get('/mat-hang-bao-gia',async(req,res)=>res.json(await quoteProducts(req.app.locals.db,req.query)));
websiteRoutes.get('/mat-hang-bao-gia/danh-sach',async(req,res)=>res.json(await quoteCatalog(req.app.locals.db,req.query)));
websiteRoutes.get('/bao-mat',privacy);
websiteRoutes.get('/dieu-kien-giao-dich',salesTerms);
websiteRoutes.get('/sitemap.xml',sitemapPage);
websiteRoutes.get('/robots.txt',robots);
websiteRoutes.get('/media/:id',async (req,res)=>{
  const row=await getMedia(req.app.locals.db,req.params.id,false,req.app.locals.config);
  return res.set('Cache-Control','private, no-cache').type(row.mime).send(Buffer.from(row.bytes));
});
websiteRoutes.post('/gui-yeu-cau',verifyCsrf,limitByIp('intake',14,600),submit);
websiteRoutes.get('/:section/:slug',detail);
websiteRoutes.get('/:section',listing);
