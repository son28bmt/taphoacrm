import { changeRequest,getRequest,listRequests } from '../../../../shared/services/requests.service.js';
import { deliverSafely } from '../../../../shared/services/notifications.service.js';
import { getUsers } from '../../../../shared/services/users.service.js';
import { readFilters } from '../../../../shared/utils/request-filters.js';
import { links } from '../../../../shared/utils/pagination.js';
import { nextStatuses } from '../../../../shared/utils/request-status.js';
import { quotePanel } from '../../../../shared/services/quotes.service.js';

const root='/quan-tri/yeu-cau';
export async function requests(req,res) {
  const {db}=req.app.locals;
  const filter=readFilters(req.query);
  const admin=req.actor.roleCode==='ADMIN';
  const [rows,owners]=await Promise.all([listRequests(db,req.actor,filter,req.query,{orderLinks:true}),
    admin?getUsers(db,{roleCode:'SALE'}):[]]);
  const query=new URLSearchParams(Object.entries(filter).filter(([,value])=>value)).toString();
  return res.render('admin/crm/request-list',{pageTitle:'Yêu cầu',items:rows.items,owners,filter,
    pager:links(root,req.query,rows.page,rows.hasNext),exportUrl:root+'/xuat.xlsx'+(query?'?'+query:'')});
}
export async function showRequest(req,res) {
  const {db}=req.app.locals;
  const [item,quotes]=await Promise.all([getRequest(db,req.actor,req.params.id,{orderLinks:true}),quotePanel(db,req.actor,req.params.id)]);
  const owners=req.actor.roleCode==='ADMIN'?await getUsers(db,{roleCode:'SALE',OR:[{active:true},{id:item.ownerId||undefined}].filter(option=>option.active||option.id)}):[];
  return res.render('admin/crm/request-detail',{pageTitle:'Yêu cầu YC-'+item.id,item,owners,quotes,
    continueToOrder:req.query.lapDon==='1',
    transitions:nextStatuses(item.status,req.actor.roleCode)});
}
const mutation=action=>async (req,res)=>{
  const notification=await changeRequest(req.app.locals.db,req.actor,req.params.id,action,req.body);
  res.once('finish',()=>void deliverSafely(req.app,notification));
  return res.redirect(303,root+'/'+req.params.id+'?saved=1');
};
export const assign=mutation('assign');
export const status=mutation('status');
export const addNote=mutation('note');
export const followUp=mutation('followUp');
