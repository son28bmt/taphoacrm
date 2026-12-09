import { listAudit } from '../../../../shared/services/audit.service.js';
import { links } from '../../../../shared/utils/pagination.js';

export async function auditList(req,res) {
  const rows=await listAudit(req.app.locals.db,req.query);
  return res.render('admin/audit',{pageTitle:'Nhật ký hệ thống',items:rows.items,
    pager:links(req.path,req.query,rows.page,rows.hasNext)});
}
