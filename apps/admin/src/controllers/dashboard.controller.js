import { dashboard } from '../../../../shared/services/dashboard.service.js';
import { financialReport } from '../../../../shared/services/financial-reports.service.js';

export async function showDashboard(req,res) {
  const {actor}=req;
  const {db}=req.app.locals;
  const canSeeFinance=actor.roleCode==='ADMIN'||actor.operationsAccess?.some(entry=>entry.role==='ACCOUNTANT');
  const [data,finance]=await Promise.all([
    dashboard(db,actor,req.query),
    canSeeFinance?financialReport(db,actor,{},'loi-nhuan'):null
  ]);
  return res.render('admin/dashboard',{pageTitle:'Tổng quan CRM',data,finance});
}
