import { randomUUID } from 'node:crypto';
import { links } from '../../../../shared/utils/pagination.js';
import { HttpError } from '../../../../shared/utils/http-error.js';
import { adjustmentTypes,findStockReceiptSkus } from '../../../../shared/services/stock.service.js';
import { saveWorksheet,worksheetForm,worksheetLabels,worksheetLimit,worksheetList } from '../../../../shared/services/stock-worksheets.service.js';

const stock='/quan-tri/van-hanh/kho';

export function worksheets(kind,segment) {
  const root=stock+'/'+segment;
  async function render(req,res,error=null) {
    const data=await worksheetForm(req.app.locals.db,req.actor,kind,error?{warehouseId:req.body.warehouseId}:req.query,req.params.id);
    let draftLines=data.lines;
    if (error) {
      try {
        const lines=JSON.parse(req.body.lines);
        if (Array.isArray(lines)) draftLines=lines.slice(0,worksheetLimit).filter(line=>line&&typeof line.skuId==='string');
      } catch { /* The malformed submission cannot be restored as rows. */ }
    }
    const reason=error&&typeof req.body.reason==='string'?req.body.reason:data.sheet?.reason??'';
    return res.status(error?.status??200).render('admin/operations/stock-worksheet',{pageTitle:worksheetLabels[kind],data,kind,root,
      navPath:root,lines:draftLines,requestKey:data.sheet?.requestKey??randomUUID(),reason,adjustmentTypes,error:error?.message,maxLines:worksheetLimit});
  }
  return {
    list:async(req,res)=>{
      const data=await worksheetList(req.app.locals.db,req.actor,kind,req.query);
      return res.render('admin/operations/stock-worksheet-list',{pageTitle:'Phiếu '+worksheetLabels[kind].toLowerCase(),data,root,
        pager:links(root,req.query,data.page,data.hasNext)});
    },
    form:(req,res)=>render(req,res),
    lookup:async(req,res)=>res.json(await findStockReceiptSkus(req.app.locals.db,req.actor,req.query,
      {includeInactive:true,warehouseOnly:kind==='COUNT'})),
    save:async(req,res)=>{
      try {
        const entry=await saveWorksheet(req.app.locals.db,req.actor,kind,req.body);
        return res.redirect(303,root+'/'+entry.id+'?saved=1');
      } catch(error) {
        if (!(error instanceof HttpError)||![400,409].includes(error.status)) throw error;
        return render(req,res,error);
      }
    }
  };
}
