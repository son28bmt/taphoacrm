import { Router } from 'express';
import { apiRoutes } from './api.routes.js';
import { authRoutes } from './auth.routes.js';
import { cmsRoutes } from './cms.routes.js';
import { crmRoutes } from './crm.routes.js';
import { dashboardRoutes } from './dashboard.routes.js';
import { exportRoutes } from './export.routes.js';
import { operationsRoutes } from './operations.routes.js';
import { fieldSalesRoutes } from './field-sales.routes.js';
import { mailboxRoutes } from './mailbox.routes.js';
import { image } from '../controllers/media.controller.js';
import { authenticate } from '../../../../shared/middleware/authenticate.js';
import { adminOnly } from '../../../../shared/middleware/authorize.js';
import { workGroups,workQueue } from '../../../../shared/services/work-queue.service.js';
import { links } from '../../../../shared/utils/pagination.js';

export const routes=Router();
routes.get('/',(req,res)=>res.redirect(302,'/quan-tri'));
routes.get('/robots.txt',(req,res)=>res.type('text/plain').send('User-agent: *\nDisallow: /\n'));
routes.get('/media/:id',authenticate,adminOnly,image);
routes.get('/quan-tri/viec-can-xu-ly',authenticate,async(req,res)=>{
  const path='/quan-tri/viec-can-xu-ly';
  const data=await workQueue(req.app.locals.db,req.actor,req.query);
  return res.render('admin/work-queue',{pageTitle:'Việc cần xử lý',data,workGroups,path,
    pager:links(path,req.query,data.page,data.hasNext)});
});
routes.use('/api/v1',apiRoutes);
routes.use('/quan-tri',authRoutes,exportRoutes,dashboardRoutes,crmRoutes,cmsRoutes,fieldSalesRoutes,operationsRoutes,mailboxRoutes);
