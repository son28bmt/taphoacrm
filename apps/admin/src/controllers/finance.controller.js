import { expenseCategories,fillMissingSkuCost,financialReport,financialReports,listSkuCosts,recordExpense,saveSkuCost,voidExpense } from '../../../../shared/services/financial-reports.service.js';
import { todayInVietnam } from '../../../../shared/utils/dates.js';
import { missing } from '../../../../shared/utils/http-error.js';
import { links } from '../../../../shared/utils/pagination.js';

const financeRoot='/quan-tri/van-hanh/tai-chinh';
const costRoot=financeRoot+'/gia-von';

export async function financePage(req,res) {
  const {mode}=req.params;
  if (!Object.hasOwn(financialReports,mode)) throw missing();
  const data=await financialReport(req.app.locals.db,req.actor,req.query,mode);
  return res.render('admin/operations/finance',{pageTitle:financialReports[mode],data,financialReports,financeRoot,costRoot,
    expenseCategories,today:todayInVietnam(),pager:links(financeRoot+'/'+mode,req.query,data.page,data.hasNext)});
}

function expenseRedirect(req,res) {
  const query=new URLSearchParams({saved:'1'});
  for (const key of ['from','to','branchId']) {
    if (typeof req.body['filter_'+key]==='string') query.set(key,req.body['filter_'+key]);
  }
  return res.redirect(303,financeRoot+'/lai-lo?'+query+'#chi-phi');
}

export async function addExpense(req,res) {
  await recordExpense(req.app.locals.db,req.actor,req.body);
  return expenseRedirect(req,res);
}

export async function cancelExpense(req,res) {
  await voidExpense(req.app.locals.db,req.actor,req.params.id,req.body);
  return expenseRedirect(req,res);
}

export async function skuCosts(req,res) {
  const data=await listSkuCosts(req.app.locals.db,req.query);
  return res.render('admin/operations/sku-cost',{pageTitle:'Giá vốn SKU',data,costRoot,
    pager:links(costRoot,req.query,data.page,data.hasNext)});
}

export async function updateSkuCost(req,res) {
  await saveSkuCost(req.app.locals.db,req.actor,req.params.id,req.body.baseCost);
  const query=new URLSearchParams({saved:'1'});
  for (const key of ['q','page']) if (typeof req.body[key]==='string') query.set(key,req.body[key]);
  return res.redirect(303,costRoot+'?'+query);
}

export async function updateHistoricalSkuCost(req,res) {
  await fillMissingSkuCost(req.app.locals.db,req.actor,req.params.id,req.body);
  const query=new URLSearchParams({saved:'1',mode:'missing'});
  for (const key of ['q','from','to','branchId']) {
    if (typeof req.body[key]==='string'&&req.body[key]) query.set(key,req.body[key]);
  }
  return res.redirect(303,costRoot+'?'+query);
}
