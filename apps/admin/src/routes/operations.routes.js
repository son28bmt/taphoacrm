import { randomUUID } from 'node:crypto';
import { Router } from 'express';
import { authenticate } from '../../../../shared/middleware/authenticate.js';
import { adminOnly } from '../../../../shared/middleware/authorize.js';
import { verifyCsrf } from '../../../../shared/middleware/csrf.js';
import { operationsRoles,operationsSetup,saveOperationsSetup,setupProductChoices,setupTabs } from '../../../../shared/services/operations.service.js';
import { changeCredit,changeOpeningReceivable,openingReceivable } from '../../../../shared/services/credit.service.js';
import { amendSalesOrder,cancelSalesOrder,changeOrder,changePrepaidRefund,changePrepayment,createDirectOrder,createOrderFromQuote,directOrderForm,getSalesOrder,listSalesOrders,orderForm,orderPayments,orderStatuses,updateOrderDestination } from '../../../../shared/services/sales-orders.service.js';
import { calculateSalesAmount,priceGroups } from '../../../../shared/utils/pricing.js';
import { todayInVietnam } from '../../../../shared/utils/dates.js';
import { links } from '../../../../shared/utils/pagination.js';
import { adjustStock,changeStockHold,issueStock,movementTypes,pickStock,stockLedger,stockOrderDetail,stockOrderQueue,stockQueueStages,stockWorkspace } from '../../../../shared/services/stock.service.js';
import { receiptLookup,receiptPage,submitReceipt,verifyReceiptForm } from '../controllers/stock-receipts.controller.js';
import { authorizeDeliveryRetry,changeTrip,createTrip,listTrips,rescheduleDelivery,tripDetail,tripPrintout,tripShifts,tripStatuses } from '../../../../shared/services/trips.service.js';
import { confirmDelivery,deliveryOutcomes,getDeliveryEvidence } from '../../../../shared/services/delivery-confirmation.service.js';
import { uploadDeliveryEvidence } from '../../../../shared/middleware/upload.js';
import { getReturn,listReturns,receiveReturn } from '../../../../shared/services/returns.service.js';
import { getSettlement,listSettlements,resolveSettlement,settlementStatuses,settleTrip } from '../../../../shared/services/settlement.service.js';
import { operationsReport,settlementWorkbook } from '../../../../shared/services/operations-reports.service.js';
import { addExpense,cancelExpense,financePage,skuCosts,updateHistoricalSkuCost,updateSkuCost } from '../controllers/finance.controller.js';
import { listCustomers } from '../../../../shared/services/customers.service.js';
import { forbidden } from '../../../../shared/utils/http-error.js';
import { worksheets } from '../controllers/stock-worksheets.controller.js';
import { stockTransferDetail,stockTransferForm,stockTransferLookup,stockTransfers,submitStockTransfer,updateStockTransfer } from '../controllers/stock-transfers.controller.js';
import { orderTracking } from '../../../../shared/services/order-tracking.service.js';

export const operationsRoutes=Router();
const setup='/van-hanh/thiet-lap';
const orders='/van-hanh/don-ban';
const orderRoot='/quan-tri'+orders;
const stock='/van-hanh/kho';
const transfers=stock+'/chuyen-kho';
operationsRoutes.get(transfers,authenticate,stockTransfers);
operationsRoutes.get(transfers+'/moi',authenticate,stockTransferForm);
operationsRoutes.get(transfers+'/mat-hang',authenticate,stockTransferLookup);
operationsRoutes.get(transfers+'/:id',authenticate,stockTransferDetail);
operationsRoutes.post(transfers+'/moi',authenticate,verifyCsrf,submitStockTransfer);
operationsRoutes.post(transfers+'/:id/:action',authenticate,verifyCsrf,updateStockTransfer);
for (const [kind,segment] of [['COUNT','kiem-kho'],['ADJUST','dieu-chinh']]) {
  const flow=worksheets(kind,segment);
  const base=stock+'/'+segment;
  operationsRoutes.get(base,authenticate,flow.list);
  operationsRoutes.get(base+'/moi',authenticate,flow.form);
  operationsRoutes.get(base+'/mat-hang',authenticate,flow.lookup);
  operationsRoutes.get(base+'/:id',authenticate,flow.form);
  operationsRoutes.post(base+'/moi',authenticate,verifyCsrf,flow.save);
  operationsRoutes.post(base+'/:id',authenticate,verifyCsrf,flow.save);
}
const trips='/van-hanh/chuyen';
const returns='/van-hanh/hang-hoan';
const settlements='/van-hanh/doi-soat';
const reports='/van-hanh/bao-cao';
const finance='/van-hanh/tai-chinh';
operationsRoutes.get(finance+'/gia-von',authenticate,adminOnly,skuCosts);
operationsRoutes.post(finance+'/gia-von/:id',authenticate,adminOnly,verifyCsrf,updateSkuCost);
operationsRoutes.post(finance+'/gia-von/:id/bo-sung',authenticate,adminOnly,verifyCsrf,updateHistoricalSkuCost);
operationsRoutes.post(finance+'/chi-phi',authenticate,verifyCsrf,addExpense);
operationsRoutes.post(finance+'/chi-phi/:id/huy',authenticate,verifyCsrf,cancelExpense);
operationsRoutes.get(finance+'/:mode',authenticate,financePage);
const opening='/van-hanh/cong-no-dau-ky';
operationsRoutes.get(opening+'/:id',authenticate,async(req,res)=>{
  const account=await openingReceivable(req.app.locals.db,req.actor,req.params.id);
  return res.render('admin/operations/credit-opening',{pageTitle:'Công nợ đầu kỳ',account,today:todayInVietnam()});
});
for (const action of ['ghi-so-du','thu-no']) {
  operationsRoutes.post(opening+'/:id/'+action,authenticate,verifyCsrf,async(req,res)=>{
    await changeOpeningReceivable(req.app.locals.db,req.actor,req.params.id,action==='thu-no',req.body);
    return res.redirect(303,'/quan-tri'+opening+'/'+req.params.id);
  });
}
operationsRoutes.get(setup,authenticate,adminOnly,async(req,res)=>{
  const data=await operationsSetup(req.app.locals.db,req.actor,req.query);
  const filters={tab:data.tab,q:data.q,customerId:data.customer?.id};
  return res.render('admin/operations/setup',{pageTitle:'Thiết lập vận hành',data,operationsRoles,setupTabs,
    pager:links('/quan-tri'+setup,filters,data.page,data.hasNext)});
});
operationsRoutes.get(setup+'/san-pham',authenticate,adminOnly,async(req,res)=>
  res.json(await setupProductChoices(req.app.locals.db,req.actor,req.query)));
operationsRoutes.post(setup+'/:action',authenticate,adminOnly,verifyCsrf,async(req,res)=>{
  const {action}=req.params;
  const saved=await saveOperationsSetup(req.app.locals.db,req.actor,action,req.body);
  const query=new URLSearchParams({saved:'1'});
  const tab={access:'quyen',revoke:'quyen',sku:'sku','sku-unit':'sku',zone:'giao-hang',route:'giao-hang',
    point:'khach-hang','point-zone':'khach-hang','credit-limit':'khach-hang'}[action]||'chi-nhanh';
  query.set('tab',tab);
  if (tab==='khach-hang') query.set('customerId',req.body.customerId);
  if (action==='sku') {
    query.set('q',saved.code);
    query.set('focusSku',saved.id);
  }
  if (action==='sku-unit') query.set('focusSku',saved.skuId);
  if (['sku-unit','revoke'].includes(action)) {
    if (typeof req.body.q==='string') query.set('q',req.body.q.slice(0,80));
    if (typeof req.body.page==='string') query.set('page',req.body.page);
  }
  const anchor=tab==='khach-hang'?(action==='credit-limit'?'#han-muc':'#diem-giao'):'';
  return res.redirect(303,'/quan-tri'+setup+'?'+query+anchor);
});
operationsRoutes.get(orders,authenticate,async(req,res)=>{
  const {db}=req.app.locals;
  const admin=req.actor.roleCode==='ADMIN';
  const [data,staff,branches]=await Promise.all([
    listSalesOrders(db,req.actor,req.query),
    admin?db.user.findMany({select:{id:true,name:true,active:true},orderBy:[{name:'asc'},{id:'asc'}]}):[],
    admin?db.branch.findMany({select:{id:true,name:true},orderBy:{name:'asc'}}):[]
  ]);
  return res.render('admin/operations/order-list',{pageTitle:data.priceQueue?'Đơn chờ duyệt giá':'Đơn bán',items:data.rows,
    orderStatuses,status:data.status,priceQueue:data.priceQueue,staff,branches,query:req.query,
    root:'/quan-tri'+orders,pager:links('/quan-tri'+orders,req.query,data.page,data.hasNext)});
});
operationsRoutes.get(orders+'/tu-yeu-cau/:id',authenticate,async(req,res)=>{
  const data=await orderForm(req.app.locals.db,req.actor,req.params.id);
  if (data.source.salesOrder) return res.redirect(303,'/quan-tri'+orders+'/'+data.source.salesOrder.id);
  if (!data.source.quotes.length) return res.redirect(303,'/quan-tri/yeu-cau/'+data.source.id+'?lapDon=1#bao-gia');
  return res.render('admin/operations/order-form',{pageTitle:'Tạo đơn từ báo giá',data,orderPayments});
});
operationsRoutes.get(orders+'/truc-tiep',authenticate,async(req,res)=>{
  const admin=req.actor.roleCode==='ADMIN';
  if (!admin&&!req.actor.operationsAccess?.some(entry=>entry.role==='SALES')) throw forbidden();
  const data=await listCustomers(req.app.locals.db,req.actor,req.query);
  return res.render('admin/operations/order-buyer',{pageTitle:'Lập đơn bán',...data,root:orderRoot,
    pager:links(orderRoot+'/truc-tiep',req.query,data.page,data.hasNext)});
});
operationsRoutes.get(orders+'/truc-tiep/:id',authenticate,async(req,res)=>{
  const data=await directOrderForm(req.app.locals.db,req.actor,req.params.id);
  return res.render('admin/operations/direct-order',{pageTitle:'Lập đơn trực tiếp',data,orderPayments,creationKey:randomUUID(),
    navPath:orderRoot+'/truc-tiep'});
});
operationsRoutes.post(orders+'/truc-tiep/:id',authenticate,verifyCsrf,async(req,res)=>{
  const order=await createDirectOrder(req.app.locals.db,req.actor,req.params.id,req.body);
  return res.redirect(303,'/quan-tri'+orders+'/'+order.id);
});
operationsRoutes.post(orders+'/tu-yeu-cau/:id',authenticate,verifyCsrf,async(req,res)=>{
  const order=await createOrderFromQuote(req.app.locals.db,req.actor,req.params.id,req.body);
  return res.redirect(303,'/quan-tri'+orders+'/'+order.id);
});
operationsRoutes.get(orders+'/:id',authenticate,async(req,res)=>{
  const {db}=req.app.locals;
  const order=await getSalesOrder(db,req.actor,req.params.id);
  const tracking=['APPROVED','REFUND_PENDING','CLOSED'].includes(order.status)?await orderTracking(db,req.actor,order):null;
  return res.render('admin/operations/order-detail',{pageTitle:'Đơn bán',order,orderPayments,orderStatuses,
    tracking,tripStatuses,tripShifts,deliveryOutcomes,settlementStatuses,calculateSalesAmount,priceGroups,today:todayInVietnam()});
});
operationsRoutes.post(orders+'/:id/sua',authenticate,verifyCsrf,async(req,res)=>{
  await amendSalesOrder(req.app.locals.db,req.actor,req.params.id,req.body);
  return res.redirect(303,'/quan-tri'+orders+'/'+req.params.id+'?saved=1');
});
operationsRoutes.post(orders+'/:id/diem-giao',authenticate,verifyCsrf,async(req,res)=>{
  await updateOrderDestination(req.app.locals.db,req.actor,req.params.id,req.body);
  return res.redirect(303,orderRoot+'/'+req.params.id+'?saved=1#diem-giao');
});
operationsRoutes.post(orders+'/:id/huy',authenticate,verifyCsrf,async(req,res)=>{
  await cancelSalesOrder(req.app.locals.db,req.actor,req.params.id,req.body);
  return res.redirect(303,'/quan-tri'+orders+'/'+req.params.id+'?saved=1');
});
for (const [path,action] of [['ngay-giao','edit'],['gui-duyet','submit'],['duyet','approve'],['tra-sua','return'],['tu-choi','reject'],
  ['duyet-gia','approvePrice'],['tra-sua-gia','returnPrice']]) {
  operationsRoutes.post(orders+'/:id/'+path,authenticate,verifyCsrf,async(req,res)=>{
    await changeOrder(req.app.locals.db,req.actor,req.params.id,action,req.body);
    return res.redirect(303,'/quan-tri'+orders+'/'+req.params.id+'?saved=1');
  });
}
for (const [path,action] of [['xac-nhan-tien','confirm'],['dao-xac-nhan-tien','reverse']]) {
  operationsRoutes.post(orders+'/:id/'+path,authenticate,verifyCsrf,async(req,res)=>{
    await changePrepayment(req.app.locals.db,req.actor,req.params.id,action,req.body);
    return res.redirect(303,'/quan-tri'+orders+'/'+req.params.id+'?saved=1');
  });
}
for (const [path,action] of [['thu-cong-no','receipt'],['chot-cong-no','reconcile'],['dung-giao-phan-con-lai','close']]) {
  operationsRoutes.post(orders+'/:id/'+path,authenticate,verifyCsrf,async(req,res)=>{
    await changeCredit(req.app.locals.db,req.actor,req.params.id,action,req.body);
    return res.redirect(303,'/quan-tri'+orders+'/'+req.params.id+'?saved=1#cong-no');
  });
}
for (const [path,action] of [['yeu-cau-hoan-tien','request'],['rut-yeu-cau-hoan-tien','withdraw'],['xac-nhan-hoan-tien','confirm']]) {
  operationsRoutes.post(orders+'/:id/'+path,authenticate,verifyCsrf,async(req,res)=>{
    await changePrepaidRefund(req.app.locals.db,req.actor,req.params.id,action,req.body);
    return res.redirect(303,'/quan-tri'+orders+'/'+req.params.id+'?saved=1#hoan-tien');
  });
}
operationsRoutes.get(stock,authenticate,async(req,res)=>{
  const data=await stockWorkspace(req.app.locals.db,req.actor,req.query,{includeOrders:false});
  return res.render('admin/operations/stock',{pageTitle:'Tồn kho',data,movementTypes});
});
operationsRoutes.get(stock+'/can-soan',authenticate,async(req,res)=>{
  const data=await stockOrderQueue(req.app.locals.db,req.actor,req.query);
  const queuePath='/quan-tri'+stock+'/can-soan';
  return res.render('admin/operations/stock-order-queue',{pageTitle:'Đơn cần soạn',data,queuePath,stockQueueStages,tripShifts,
    pager:links(queuePath,req.query,data.page,data.hasNext)});
});
operationsRoutes.get(stock+'/so-bien-dong',authenticate,async(req,res)=>{
  const data=await stockLedger(req.app.locals.db,req.actor,req.query);
  return res.render('admin/operations/stock-ledger',{pageTitle:'Sổ biến động kho',data,movementTypes,
    pager:links('/quan-tri'+stock+'/so-bien-dong',req.query,data.page,data.hasNext)});
});
operationsRoutes.get(stock+'/nhap',authenticate,receiptPage);
operationsRoutes.get(stock+'/nhap/mat-hang',authenticate,receiptLookup);
operationsRoutes.post(stock+'/nhap',authenticate,verifyReceiptForm,submitReceipt);
operationsRoutes.post(stock+'/dieu-chinh',authenticate,verifyCsrf,async(req,res)=>{
  const movement=await adjustStock(req.app.locals.db,req.actor,req.body);
  return res.redirect(303,'/quan-tri'+stock+'?warehouseId='+movement.warehouseId+'&saved=1#bien-dong');
});
operationsRoutes.get(stock+'/don/:id',authenticate,async(req,res)=>{
  const order=await stockOrderDetail(req.app.locals.db,req.actor,req.params.id,req.query);
  return res.render('admin/operations/stock-order',{pageTitle:'Soạn và xuất hàng',order,requestKey:randomUUID(),
    navPath:'/quan-tri'+stock+'/can-soan'});
});
operationsRoutes.post(stock+'/don/:id/soan',authenticate,verifyCsrf,async(req,res)=>{
  await pickStock(req.app.locals.db,req.actor,req.params.id,req.body);
  return res.redirect(303,'/quan-tri'+stock+'/don/'+req.params.id+'?saved=1');
});
operationsRoutes.post(stock+'/don/:id/xuat',authenticate,verifyCsrf,async(req,res)=>{
  const issue=await issueStock(req.app.locals.db,req.actor,req.params.id,req.body);
  return res.redirect(303,'/quan-tri'+stock+'/don/'+req.params.id+'?saved=1#phieu-'+issue.id);
});
for (const [path,hold] of [['giu',true],['giai-phong',false]]) {
  operationsRoutes.post(stock+'/don/:id/'+path,authenticate,verifyCsrf,async(req,res)=>{
    const order=await changeStockHold(req.app.locals.db,req.actor,req.params.id,hold,req.body);
    return res.redirect(303,'/quan-tri'+stock+'/don/'+order.id+'?saved=1');
  });
}
operationsRoutes.get(trips,authenticate,async(req,res)=>{
  const data=await listTrips(req.app.locals.db,req.actor,req.query);
  return res.render('admin/operations/trips',{pageTitle:'Chuyến giao',data,tripShifts,tripStatuses,
    pager:links('/quan-tri'+trips,req.query,data.page,data.hasNext)});
});
operationsRoutes.post(trips,authenticate,verifyCsrf,async(req,res)=>{
  const trip=await createTrip(req.app.locals.db,req.actor,req.body);
  return res.redirect(303,'/quan-tri'+trips+'/'+trip.id+(req.body.orderId?'?orderId='+req.body.orderId+'#xep-don':''));
});
operationsRoutes.get(trips+'/:id',authenticate,async(req,res)=>{
  const data=await tripDetail(req.app.locals.db,req.actor,req.params.id,req.query);
  const keys=Object.fromEntries(data.trip.stops.map(stop=>[stop.id,randomUUID()]));
  return res.render('admin/operations/trip-detail',{pageTitle:data.trip.routeName,data,tripShifts,tripStatuses,deliveryOutcomes,keys,
    today:todayInVietnam()});
});
for (const [path,kind,pageTitle] of [['bang-ke','cargo','Bảng kê hàng theo xe'],['diem-giao','stops','Danh sách điểm giao']]) {
  operationsRoutes.get(trips+'/:id/in/'+path,authenticate,async(req,res)=>{
    const data=await tripPrintout(req.app.locals.db,req.actor,req.params.id,kind);
    return res.render('admin/operations/trip-print',{pageTitle,data,kind,tripShifts,tripStatuses,deliveryOutcomes,orderPayments});
  });
}
operationsRoutes.post(trips+'/:id/diem/:stopId/xac-nhan',authenticate,uploadDeliveryEvidence,verifyCsrf,async(req,res)=>{
  await confirmDelivery(req.app.locals.db,req.actor,req.params.id,req.params.stopId,req.body,req.file);
  return res.redirect(303,'/quan-tri'+trips+'/'+req.params.id+'?saved=1#diem-'+req.params.stopId);
});
operationsRoutes.post(trips+'/:id/diem/:stopId/hen-lai',authenticate,verifyCsrf,async(req,res)=>{
  await rescheduleDelivery(req.app.locals.db,req.actor,req.params.id,req.params.stopId,req.body);
  return res.redirect(303,'/quan-tri'+trips+'/'+req.params.id+'?saved=1#diem-'+req.params.stopId);
});
operationsRoutes.post(trips+'/:id/diem/:stopId/tai-xuat',authenticate,verifyCsrf,async(req,res)=>{
  await authorizeDeliveryRetry(req.app.locals.db,req.actor,req.params.id,req.params.stopId,req.body);
  return res.redirect(303,'/quan-tri'+trips+'/'+req.params.id+'?saved=1#diem-'+req.params.stopId);
});
operationsRoutes.get(trips+'/:id/diem/:stopId/chung-tu',authenticate,async(req,res)=>{
  const proof=await getDeliveryEvidence(req.app.locals.db,req.actor,req.params.id,req.params.stopId);
  const suffix={'image/jpeg':'jpg','image/png':'png','image/webp':'webp','application/pdf':'pdf'}[proof.mime];
  return res.attachment('chung-tu-giao-hang.'+suffix).type(proof.mime).send(Buffer.from(proof.bytes));
});
for (const [path,action] of [['them-diem','stop'],['xep-thu-tu','move'],['bo-diem','remove'],['phan-xe','assign'],
  ['chot','ready'],['mo-lai','reopen'],['xac-nhan-thieu','trim'],['ban-giao','handoff']]) {
  operationsRoutes.post(trips+'/:id/'+path,authenticate,verifyCsrf,async(req,res)=>{
    const stopId=await changeTrip(req.app.locals.db,req.actor,req.params.id,action,req.body);
    return res.redirect(303,'/quan-tri'+trips+'/'+req.params.id+'?saved=1'+(stopId?'#diem-'+stopId:''));
  });
}
operationsRoutes.get(returns,authenticate,async(req,res)=>{
  const data=await listReturns(req.app.locals.db,req.actor,req.query);
  return res.render('admin/operations/returns',{pageTitle: data.showAll?'Hàng hoàn toàn hệ thống':'Hàng chờ nhập hoàn',data,
    pager:links('/quan-tri'+returns,req.query,data.page,data.hasNext)});
});
operationsRoutes.get(returns+'/:id',authenticate,async(req,res)=>{
  const data=await getReturn(req.app.locals.db,req.actor,req.params.id);
  return res.render('admin/operations/return-detail',{pageTitle:'Nhận hàng hoàn',data,requestKey:randomUUID()});
});
operationsRoutes.post(returns+'/:id',authenticate,verifyCsrf,async(req,res)=>{
  await receiveReturn(req.app.locals.db,req.actor,req.params.id,req.body);
  return res.redirect(303,'/quan-tri'+returns+'/'+req.params.id+'?saved=1');
});
operationsRoutes.get(settlements,authenticate,async(req,res)=>{
  const data=await listSettlements(req.app.locals.db,req.actor,req.query);
  return res.render('admin/operations/settlements',{pageTitle:'Đối soát thu hộ',data,settlementStatuses,tripShifts,tripStatuses,
    pager:links('/quan-tri'+settlements,req.query,data.page,data.hasNext)});
});
operationsRoutes.get(settlements+'/:id',authenticate,async(req,res)=>{
  const data=await getSettlement(req.app.locals.db,req.actor,req.params.id);
  return res.render('admin/operations/settlement-detail',{pageTitle:'Đối soát chuyến',data,settlementStatuses,tripStatuses});
});
operationsRoutes.get(settlements+'/:id/xuat-excel',authenticate,async(req,res)=>{
  const workbook=await settlementWorkbook(req.app.locals.db,req.actor,req.params.id);
  return res.attachment('doi-soat-'+req.params.id+'.xlsx').send(workbook);
});
operationsRoutes.get(reports,authenticate,async(req,res)=>{
  const report=await operationsReport(req.app.locals.db,req.actor,req.query);
  return res.render('admin/operations/reports',{pageTitle:'Báo cáo vận hành',report,
    pager:links('/quan-tri'+reports,req.query,report.page,report.hasNext)});
});
for (const [path,action] of [['ghi-nhan',settleTrip],['xu-ly',resolveSettlement]]) {
  operationsRoutes.post(settlements+'/:id/'+path,authenticate,verifyCsrf,async(req,res)=>{
    await action(req.app.locals.db,req.actor,req.params.id,req.body);
    return res.redirect(303,'/quan-tri'+settlements+'/'+req.params.id+'?saved=1');
  });
}
