import { customerDetail,listCustomers,updateCustomer } from '../../../../shared/services/customers.service.js';
import { links } from '../../../../shared/utils/pagination.js';

const root='/quan-tri/khach-hang';
export async function customers(req,res) {
  const rows=await listCustomers(req.app.locals.db,req.actor,req.query);
  return res.render('admin/crm/customer-list',{pageTitle:'Khách hàng',items:rows.items,q:rows.q,zoneId:rows.zoneId,zones:rows.zones,
    pager:links(root,req.query,rows.page,rows.hasNext)});
}
export async function showCustomer(req,res) {
  const item=await customerDetail(req.app.locals.db,req.actor,req.params.id,req.query);
  return res.render('admin/crm/customer-detail',{pageTitle:item.name,item,
    pager:links(root+'/'+item.id,req.query,item.page,item.hasNext)});
}
export async function editCustomer(req,res) {
  await updateCustomer(req.app.locals.db,req.actor,req.params.id,req.body);
  return res.redirect(303,root+'/'+req.params.id+'?saved=1');
}
