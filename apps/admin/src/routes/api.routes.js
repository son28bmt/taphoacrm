import { Router } from 'express';
import { authenticate } from '../../../../shared/middleware/authenticate.js';
import { adminOnly } from '../../../../shared/middleware/authorize.js';
import { verifyCsrf } from '../../../../shared/middleware/csrf.js';
import { changeCredit } from '../../../../shared/services/credit.service.js';
import { excel } from '../controllers/export.controller.js';
import { readFilters } from '../../../../shared/utils/request-filters.js';
import { changeRequest,getRequest,listRequests } from '../../../../shared/services/requests.service.js';
import { customerDetail,listCustomers,updateCustomer } from '../../../../shared/services/customers.service.js';
import { dashboard } from '../../../../shared/services/dashboard.service.js';
import { deliverSafely } from '../../../../shared/services/notifications.service.js';
import { contentKind,listContent,saveContent } from '../../../../shared/services/content.service.js';
import { parse } from '../../../../shared/utils/validation.js';
import { amendSalesOrder,cancelSalesOrder,changeOrder,changePrepaidRefund,changePrepayment,createDirectOrder,createOrderFromQuote,directSkuOptions,getSalesOrder,listSalesOrders } from '../../../../shared/services/sales-orders.service.js';
import { adjustStock,changeStockHold,issueStock,pickStock,receiveStock,stockLedger,stockOrderDetail,stockWorkspace } from '../../../../shared/services/stock.service.js';
import { authorizeDeliveryRetry,changeTrip,createTrip,listTrips,rescheduleDelivery,tripDetail } from '../../../../shared/services/trips.service.js';
import { confirmDelivery } from '../../../../shared/services/delivery-confirmation.service.js';
import { uploadDeliveryEvidence,uploadImage } from '../../../../shared/middleware/upload.js';
import { limitByIp } from '../../../../shared/middleware/rate-limit.js';
import { uploadFromEditor } from '../controllers/media.controller.js';
import { getReturn,listReturns,receiveReturn } from '../../../../shared/services/returns.service.js';
import { getSettlement,listSettlements,resolveSettlement,settleTrip } from '../../../../shared/services/settlement.service.js';
import { workCounts } from '../../../../shared/services/work-queue.service.js';

export const apiRoutes=Router();
apiRoutes.use(authenticate);
apiRoutes.post('/media',adminOnly,verifyCsrf,limitByIp('upload',25,600),uploadImage,uploadFromEditor);
apiRoutes.get('/session',(req,res)=>res.json({csrf:res.locals.csrf(),user:{id:req.actor.id,name:req.actor.name,role:req.actor.roleCode}}));
apiRoutes.get('/work-counts',async(req,res)=>res.json(await workCounts(req.app.locals.db,req.actor)));
apiRoutes.get('/requests',async (req,res)=>res.json(await listRequests(req.app.locals.db,req.actor,readFilters(req.query),req.query)));
apiRoutes.get('/requests/export.xlsx',adminOnly,excel);
apiRoutes.get('/requests/:id',async (req,res)=>res.json(await getRequest(req.app.locals.db,req.actor,req.params.id)));
const mutateRequest=action=>async(req,res)=>{
  const id=await changeRequest(req.app.locals.db,req.actor,req.params.id,action,req.body);
  res.once('finish',()=>void deliverSafely(req.app,id));
  return res.status(204).end();
};
apiRoutes.post('/requests/:id/status',verifyCsrf,mutateRequest('status'));
apiRoutes.post('/requests/:id/notes',verifyCsrf,mutateRequest('note'));
apiRoutes.post('/requests/:id/follow-up',verifyCsrf,mutateRequest('followUp'));
apiRoutes.post('/requests/:id/assignment',adminOnly,verifyCsrf,mutateRequest('assign'));
apiRoutes.get('/customers',async (req,res)=>res.json(await listCustomers(req.app.locals.db,req.actor,req.query)));
apiRoutes.get('/customers/:id',async (req,res)=>res.json(await customerDetail(req.app.locals.db,req.actor,req.params.id,req.query)));
apiRoutes.patch('/customers/:id',adminOnly,verifyCsrf,async (req,res)=>{
  await updateCustomer(req.app.locals.db,req.actor,req.params.id,req.body);
  return res.status(204).end();
});
apiRoutes.get('/dashboard',async (req,res)=>res.json(await dashboard(req.app.locals.db,req.actor,req.query)));
apiRoutes.get('/sales-orders',async(req,res)=>res.json(await listSalesOrders(req.app.locals.db,req.actor,req.query)));
apiRoutes.get('/sales-orders/:id',async(req,res)=>res.json(await getSalesOrder(req.app.locals.db,req.actor,req.params.id)));
apiRoutes.get('/customers/:id/sales-skus',async(req,res)=>res.json(await directSkuOptions(req.app.locals.db,req.actor,req.params.id,req.query)));
apiRoutes.post('/customers/:id/direct-sales-order',verifyCsrf,async(req,res)=>{
  const order=await createDirectOrder(req.app.locals.db,req.actor,req.params.id,req.body);
  return res.status(201).json({id:order.id});
});
apiRoutes.post('/sales-orders/:id/amend',verifyCsrf,async(req,res)=>{
  await amendSalesOrder(req.app.locals.db,req.actor,req.params.id,req.body);
  return res.status(204).end();
});
apiRoutes.post('/sales-orders/:id/cancel',verifyCsrf,async(req,res)=>{
  await cancelSalesOrder(req.app.locals.db,req.actor,req.params.id,req.body);
  return res.status(204).end();
});
for (const [path,action] of [['delivery-date','edit'],['submit','submit'],['approve','approve'],['return','return'],['reject','reject'],
  ['price-review/approve','approvePrice'],['price-review/return','returnPrice']]) {
  apiRoutes.post('/sales-orders/:id/'+path,verifyCsrf,async(req,res)=>{
    await changeOrder(req.app.locals.db,req.actor,req.params.id,action,req.body);
    return res.status(204).end();
  });
}
for (const [path,action] of [['prepayment','confirm'],['prepayment/reverse','reverse']]) {
  apiRoutes.post('/sales-orders/:id/'+path,verifyCsrf,async(req,res)=>{
    await changePrepayment(req.app.locals.db,req.actor,req.params.id,action,req.body);
    return res.status(204).end();
  });
}
for (const [path,action] of [['credit/receipt','receipt'],['credit/reconcile','reconcile'],['credit/close','close']]) {
  apiRoutes.post('/sales-orders/:id/'+path,verifyCsrf,async(req,res)=>{
    await changeCredit(req.app.locals.db,req.actor,req.params.id,action,req.body);
    return res.status(204).end();
  });
}
for (const action of ['request','withdraw','confirm']) {
  apiRoutes.post('/sales-orders/:id/refund/'+action,verifyCsrf,async(req,res)=>{
    await changePrepaidRefund(req.app.locals.db,req.actor,req.params.id,action,req.body);
    return res.status(204).end();
  });
}
apiRoutes.post('/requests/:id/sales-order',verifyCsrf,async(req,res)=>{
  const order=await createOrderFromQuote(req.app.locals.db,req.actor,req.params.id,req.body);
  return res.status(201).json({id:order.id});
});
apiRoutes.get('/stock',async(req,res)=>res.json(await stockWorkspace(req.app.locals.db,req.actor,req.query)));
apiRoutes.get('/stock/ledger',async(req,res)=>res.json(await stockLedger(req.app.locals.db,req.actor,req.query)));
apiRoutes.get('/stock/orders/:id',async(req,res)=>res.json(await stockOrderDetail(req.app.locals.db,req.actor,req.params.id,req.query)));
apiRoutes.post('/stock/orders/:id/pick',verifyCsrf,async(req,res)=>{
  await pickStock(req.app.locals.db,req.actor,req.params.id,req.body);
  return res.status(204).end();
});
apiRoutes.post('/stock/orders/:id/issue',verifyCsrf,async(req,res)=>{
  const issue=await issueStock(req.app.locals.db,req.actor,req.params.id,req.body);
  return res.status(201).json({id:issue.id});
});
apiRoutes.post('/stock/receipts',verifyCsrf,async(req,res)=>{
  const row=await receiveStock(req.app.locals.db,req.actor,req.body);
  return res.status(201).json({id:row.id});
});
apiRoutes.post('/stock/adjustments',verifyCsrf,async(req,res)=>{
  const row=await adjustStock(req.app.locals.db,req.actor,req.body);
  return res.status(201).json({id:row.id});
});
for (const [action,hold] of [['hold',true],['release',false]]) {
  apiRoutes.post('/stock/orders/:id/'+action,verifyCsrf,async(req,res)=>{
    await changeStockHold(req.app.locals.db,req.actor,req.params.id,hold,req.body);
    return res.status(204).end();
  });
}
apiRoutes.get('/delivery-trips',async(req,res)=>res.json(await listTrips(req.app.locals.db,req.actor,req.query)));
apiRoutes.get('/delivery-trips/:id',async(req,res)=>res.json(await tripDetail(req.app.locals.db,req.actor,req.params.id,req.query)));
apiRoutes.post('/delivery-trips',verifyCsrf,async(req,res)=>{
  const trip=await createTrip(req.app.locals.db,req.actor,req.body);
  return res.status(201).json({id:trip.id});
});
apiRoutes.post('/delivery-trips/:id/stops/:stopId/confirmation',uploadDeliveryEvidence,verifyCsrf,async(req,res)=>{
  const result=await confirmDelivery(req.app.locals.db,req.actor,req.params.id,req.params.stopId,req.body,req.file);
  return res.status(201).json({id:result.id,outcome:result.outcome});
});
apiRoutes.post('/delivery-trips/:id/stops/:stopId/reschedule',verifyCsrf,async(req,res)=>{
  await rescheduleDelivery(req.app.locals.db,req.actor,req.params.id,req.params.stopId,req.body);
  return res.status(204).end();
});
apiRoutes.post('/delivery-trips/:id/stops/:stopId/retry',verifyCsrf,async(req,res)=>{
  await authorizeDeliveryRetry(req.app.locals.db,req.actor,req.params.id,req.params.stopId,req.body);
  return res.status(204).end();
});
apiRoutes.get('/stock/returns',async(req,res)=>res.json((await listReturns(req.app.locals.db,req.actor,req.query)).rows));
apiRoutes.get('/stock/returns/:id',async(req,res)=>res.json(await getReturn(req.app.locals.db,req.actor,req.params.id)));
apiRoutes.post('/stock/returns/:id',verifyCsrf,async(req,res)=>{
  const receipt=await receiveReturn(req.app.locals.db,req.actor,req.params.id,req.body);
  return res.status(201).json({id:receipt.id});
});
apiRoutes.get('/trip-settlements',async(req,res)=>{
  const {rows,total}=await listSettlements(req.app.locals.db,req.actor,req.query);
  return res.set('X-Total-Count',String(total)).json(rows);
});
apiRoutes.get('/trip-settlements/:id',async(req,res)=>res.json(await getSettlement(req.app.locals.db,req.actor,req.params.id)));
apiRoutes.post('/trip-settlements/:id',verifyCsrf,async(req,res)=>res.status(201).json(await settleTrip(req.app.locals.db,req.actor,req.params.id,req.body)));
apiRoutes.post('/trip-settlements/:id/resolve',verifyCsrf,async(req,res)=>res.json(await resolveSettlement(req.app.locals.db,req.actor,req.params.id,req.body)));
for (const action of ['stop','move','remove','assign','ready','reopen','trim','handoff']) {
  apiRoutes.post('/delivery-trips/:id/'+action,verifyCsrf,async(req,res)=>{
    await changeTrip(req.app.locals.db,req.actor,req.params.id,action,req.body);
    return res.status(204).end();
  });
}
apiRoutes.get('/content',adminOnly,async (req,res)=>{
  return res.json(await listContent(req.app.locals.db,parse(contentKind,req.query.kind||'PRODUCT'),req.query));
});
apiRoutes.post('/content',adminOnly,verifyCsrf,async (req,res)=>{
  return res.status(201).json(await saveContent(req.app.locals.db,req.actor,null,req.body));
});
