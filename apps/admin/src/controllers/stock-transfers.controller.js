import { randomUUID } from 'node:crypto';
import { findStockReceiptSkus } from '../../../../shared/services/stock.service.js';
import { changeTransfer,createTransfer,transferDetail,transferLimit,transferList,transferStatuses,transferWarehouses } from '../../../../shared/services/stock-transfers.service.js';
import { HttpError } from '../../../../shared/utils/http-error.js';
import { links } from '../../../../shared/utils/pagination.js';
import { uuid } from '../../../../shared/utils/validation.js';

export const transferPath='/quan-tri/van-hanh/kho/chuyen-kho';

export async function stockTransfers(req,res) {
  const data=await transferList(req.app.locals.db,req.actor,req.query);
  return res.render('admin/operations/stock-transfer-list',{pageTitle:'Chuyển kho',data,transferPath,transferStatuses,
    pager:links(transferPath,req.query,data.page,data.hasNext)});
}

async function renderForm(req,res,draft={},error) {
  const {db}=req.app.locals;
  const [warehouses,categories]=await Promise.all([transferWarehouses(db,req.actor),db.category.findMany({
    where:{kind:'PRODUCT'},select:{id:true,name:true},orderBy:{name:'asc'}
  })]);
  let lines=[];
  try {
    const parsed=JSON.parse(draft.lines);
    if (Array.isArray(parsed)) lines=parsed.slice(0,transferLimit).filter(row=>row&&uuid.safeParse(row.skuId).success);
  } catch { /* Empty or malformed lines can be entered again. */ }
  return res.status(error?.status??200).render('admin/operations/stock-transfer-form',{
    pageTitle:'Tạo phiếu chuyển kho',transferPath,warehouses,categories,draft,lines,limit:transferLimit,
    requestKey:uuid.safeParse(draft.requestKey).success?draft.requestKey:randomUUID(),error:error?.message
  });
}

export const stockTransferForm=(req,res)=>renderForm(req,res);

export async function stockTransferLookup(req,res) {
  return res.json(await findStockReceiptSkus(req.app.locals.db,req.actor,req.query,
    {includeInactive:true,warehouseOnly:true}));
}

export async function submitStockTransfer(req,res) {
  try {
    const row=await createTransfer(req.app.locals.db,req.actor,req.body);
    return res.redirect(303,transferPath+'/'+row.id);
  } catch(error) {
    if (!(error instanceof HttpError)||![400,409].includes(error.status)) throw error;
    return renderForm(req,res,req.body,error);
  }
}

async function renderDetail(req,res,{error,draft}={}) {
  const data=await transferDetail(req.app.locals.db,req.actor,req.params.id);
  return res.status(error?.status??200).render('admin/operations/stock-transfer-detail',{
    pageTitle:'Phiếu chuyển kho',data,transferPath,transferStatuses,error:error?.message,draft:draft??{}
  });
}

export const stockTransferDetail=(req,res)=>renderDetail(req,res);

export async function updateStockTransfer(req,res) {
  try {
    await changeTransfer(req.app.locals.db,req.actor,req.params.id,req.params.action,req.body);
    return res.redirect(303,transferPath+'/'+req.params.id);
  } catch(error) {
    if (!(error instanceof HttpError)||![400,409].includes(error.status)) throw error;
    return renderDetail(req,res,{error,draft:req.body});
  }
}
