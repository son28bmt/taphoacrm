import { exportRequests } from '../../../../shared/services/export.service.js';
import { readFilters,requestFilter } from '../../../../shared/utils/request-filters.js';

export async function excel(req,res) {
  const filter=readFilters(req.query);
  requestFilter(req.actor,filter);
  res.attachment('yeu-cau-'+new Date().toISOString().slice(0,10)+'.xlsx');
  try {
    await exportRequests(req.app.locals.db,req.actor,filter,res);
  } catch(error) {
    if (!res.headersSent) {
      res.removeHeader('Content-Type');
      res.removeHeader('Content-Disposition');
    }
    throw error;
  }
}
