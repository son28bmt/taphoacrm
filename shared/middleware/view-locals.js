import { formatDate } from '../utils/dates.js';
import { requestKinds,statuses } from '../utils/request-status.js';
import { orderUnits } from '../utils/order-units.js';
import { formatVnd,priceGroups } from '../utils/pricing.js';

export function viewLocals(req,res,next) {
  const good=req.query.saved==='1';
  Object.assign(res.locals,{formatDate,formatVnd,priceGroups,statuses,requestKinds,orderUnits,notice:good?'Đã lưu thay đổi.':'',
    csrf:()=>'',pageTitle:'Quang Sơn CRM',seo:{},site:null,canonical:'',actor:null});
  next();
}
