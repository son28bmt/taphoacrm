import { randomUUID } from 'node:crypto';
import { findStockReceiptSkus,receiveStock,saveStockReceipt,stockReceiptDraft,stockReceiptForm,stockReceiptLimit } from '../../../../shared/services/stock.service.js';
import { HttpError } from '../../../../shared/utils/http-error.js';
import { uuid } from '../../../../shared/utils/validation.js';
import { sessionCsrf,verifyCsrf } from '../../../../shared/middleware/csrf.js';

const receiptPath='/quan-tri/van-hanh/kho/nhap';

async function renderReceipt(req,res,draft={},error=null) {
  const data=await stockReceiptForm(req.app.locals.db,req.actor,{
    warehouseId:draft.warehouseId??req.query.warehouseId,
    rows:draft.rows,
    receiptId:error?undefined:req.query.receiptId
  });
  const key=uuid.safeParse(draft.requestKey);
  return res.status(error?.status??200).render('admin/operations/stock-receipt',{
    pageTitle:'Nhập kho',data,draft,error:error?.message,requestKey:key.success?key.data:randomUUID(),receiptPath,
    maxLines:stockReceiptLimit
  });
}

export function receiptPage(req,res) {
  return renderReceipt(req,res);
}

export async function receiptLookup(req,res) {
  return res.json(await findStockReceiptSkus(req.app.locals.db,req.actor,req.query));
}

export function verifyReceiptForm(req,res,next) {
  verifyCsrf(req,res,error=>{
    if (!error) return next();
    res.locals.csrf=()=>sessionCsrf(req);
    return renderReceipt(req,res,stockReceiptDraft(req.body),
      new HttpError(403,'Phiên biểu mẫu hết hạn. Kiểm tra lại phiếu và bấm Ghi phiếu nhập.')).catch(next);
  });
}

export async function submitReceipt(req,res) {
  try {
    // A form opened before the upgrade still submits one unindexed SKU.
    if (typeof req.body.skuId==='string' && !Object.hasOwn(req.body,'skuId[]') && !Object.hasOwn(req.body,'quantity[]')) {
      const movement=await receiveStock(req.app.locals.db,req.actor,req.body);
      return res.redirect(303,'/quan-tri/van-hanh/kho?warehouseId='+movement.warehouseId+'&saved=1');
    }
    const receipt=await saveStockReceipt(req.app.locals.db,req.actor,req.body);
    const params=new URLSearchParams({warehouseId:receipt.warehouseId,receiptId:receipt.id});
    return res.redirect(303,receiptPath+'?'+params);
  } catch(error) {
    if (!(error instanceof HttpError)||![400,409].includes(error.status)) throw error;
    return renderReceipt(req,res,stockReceiptDraft(req.body),error);
  }
}
