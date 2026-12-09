import { dashboard } from '../../../../shared/services/dashboard.service.js';
import { financialReport } from '../../../../shared/services/financial-reports.service.js';
import { transferAlertCount } from '../../../../shared/services/stock-transfers.service.js';

export async function showDashboard(req,res) {
  const {actor}=req;
  const {db}=req.app.locals;
  const canSeeFinance=actor.roleCode==='ADMIN'||actor.operationsAccess?.some(entry=>entry.role==='ACCOUNTANT');
  const canSeeTransfers=actor.roleCode==='ADMIN'||actor.operationsAccess?.some(entry=>entry.role==='WAREHOUSE');
  const [data,finance,transferAlerts]=await Promise.all([
    dashboard(db,actor,req.query),
    canSeeFinance?financialReport(db,actor,{},'loi-nhuan'):null,
    canSeeTransfers?transferAlertCount(db,actor):0
  ]);
  return res.render('admin/dashboard',{pageTitle:'Tổng quan CRM',data,finance,transferAlerts});
}
