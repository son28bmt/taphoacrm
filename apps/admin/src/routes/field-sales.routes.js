import { Router } from 'express';
import { randomUUID } from 'node:crypto';
import { authenticate } from '../../../../shared/middleware/authenticate.js';
import { verifyCsrf } from '../../../../shared/middleware/csrf.js';
import { links } from '../../../../shared/utils/pagination.js';
import { todayInVietnam,dateOnly } from '../../../../shared/utils/dates.js';
import { completeFieldSale,createHandover,decideHandover,fieldSaleStatuses,handoverChoices,handoverDetail,handoverSkuOptions,handoverStatuses,
  listHandovers,recordFieldSale,reviewFieldSale,settleHandover } from '../../../../shared/services/field-sales.service.js';
import { assignSaleRoute,recordSaleVisit,saleRouteDetail,saleRoutes,visitOutcomes } from '../../../../shared/services/sale-routes.service.js';
import { salesPerformance } from '../../../../shared/services/financial-reports.service.js';

export const fieldSalesRoutes=Router();
const handovers='/van-hanh/sale/giao-hang';
const tours='/van-hanh/sale/tuyen';
const root='/quan-tri'+handovers;
const tourRoot='/quan-tri'+tours;

fieldSalesRoutes.get('/van-hanh/tai-chinh/theo-sale',authenticate,async(req,res)=>{
  const data=await salesPerformance(req.app.locals.db,req.actor,req.query);
  res.render('admin/operations/sales-performance',{pageTitle:data.ownOnly?'Doanh thu của tôi':'Doanh thu và lợi nhuận theo Sale',data});
});

fieldSalesRoutes.get(tours,authenticate,async(req,res)=>{
  const data=await saleRoutes(req.app.locals.db,req.actor);
  res.render('admin/operations/sale-routes',{pageTitle:'Tuyến chào hàng',data,tourRoot});
});
fieldSalesRoutes.post(tours,authenticate,verifyCsrf,async(req,res)=>{
  const row=await assignSaleRoute(req.app.locals.db,req.actor,req.body);
  res.redirect(303,row.active?tourRoot+'/'+row.id+'?saved=1':tourRoot+'?saved=1');
});
fieldSalesRoutes.get(tours+'/:id',authenticate,async(req,res)=>{
  const data=await saleRouteDetail(req.app.locals.db,req.actor,req.params.id,req.query);
  res.render('admin/operations/sale-route-detail',{pageTitle:'Đi tuyến chào hàng',data,tourRoot,visitOutcomes});
});
fieldSalesRoutes.post(tours+'/:id/ghe-khach',authenticate,verifyCsrf,async(req,res)=>{
  await recordSaleVisit(req.app.locals.db,req.actor,req.params.id,req.body);
  res.redirect(303,tourRoot+'/'+req.params.id+'?saved=1#luot-ghe');
});

fieldSalesRoutes.get(handovers,authenticate,async(req,res)=>{
  const data=await listHandovers(req.app.locals.db,req.actor,req.query);
  res.render('admin/operations/field-handovers',{pageTitle:'Bàn giao hàng cho Sale',root,data,handoverStatuses,
    pager:links(root,req.query,data.page,data.hasNext)});
});
fieldSalesRoutes.get(handovers+'/moi',authenticate,async(req,res)=>{
  const data=await handoverChoices(req.app.locals.db,req.actor,req.query.warehouseId);
  const today=todayInVietnam();
  const endsOn=new Date(+dateOnly(today)+9*86400000).toISOString().slice(0,10);
  res.render('admin/operations/field-handover-form',{pageTitle:'Lập phiếu bàn giao Sale',root,data,today,endsOn});
});
fieldSalesRoutes.get(handovers+'/mat-hang',authenticate,async(req,res)=>{
  res.json(await handoverSkuOptions(req.app.locals.db,req.actor,req.query));
});
fieldSalesRoutes.post(handovers+'/moi',authenticate,verifyCsrf,async(req,res)=>{
  const row=await createHandover(req.app.locals.db,req.actor,req.body);
  res.redirect(303,root+'/'+row.id+'?saved=1');
});
fieldSalesRoutes.get(handovers+'/:id',authenticate,async(req,res)=>{
  const data=await handoverDetail(req.app.locals.db,req.actor,req.params.id);
  res.render('admin/operations/field-handover-detail',{pageTitle:'Phiếu bàn giao Sale',root,data,handoverStatuses,
    fieldSaleStatuses,requestKey:randomUUID()});
});
for (const [path,action] of [['duyet','approve'],['tu-choi','reject']]) {
  fieldSalesRoutes.post(handovers+'/:id/'+path,authenticate,verifyCsrf,async(req,res)=>{
    await decideHandover(req.app.locals.db,req.actor,req.params.id,action,req.body);
    res.redirect(303,root+'/'+req.params.id+'?saved=1');
  });
  fieldSalesRoutes.post(handovers+'/:id/don/:saleId/'+path,authenticate,verifyCsrf,async(req,res)=>{
    await reviewFieldSale(req.app.locals.db,req.actor,req.params.id,req.params.saleId,action,req.body);
    res.redirect(303,root+'/'+req.params.id+'?saved=1#don-'+req.params.saleId);
  });
}
fieldSalesRoutes.post(handovers+'/:id/ban',authenticate,verifyCsrf,async(req,res)=>{
  const sale=await recordFieldSale(req.app.locals.db,req.actor,req.params.id,req.body);
  res.redirect(303,root+'/'+req.params.id+'?saved=1#don-'+sale.id);
});
fieldSalesRoutes.post(handovers+'/:id/don/:saleId/hoan-tat',authenticate,verifyCsrf,async(req,res)=>{
  await completeFieldSale(req.app.locals.db,req.actor,req.params.id,req.params.saleId,req.body);
  res.redirect(303,root+'/'+req.params.id+'?saved=1#don-'+req.params.saleId);
});
fieldSalesRoutes.post(handovers+'/:id/doi-soat',authenticate,verifyCsrf,async(req,res)=>{
  await settleHandover(req.app.locals.db,req.actor,req.params.id,req.body);
  res.redirect(303,root+'/'+req.params.id+'?saved=1#doi-soat');
});
