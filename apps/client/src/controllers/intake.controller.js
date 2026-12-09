import { getSettings,publicSections } from '../../../../shared/services/settings.service.js';
import { intake } from '../../../../shared/services/intake.service.js';
import { deliverSafely } from '../../../../shared/services/notifications.service.js';

export async function submit(req,res) {
  const site=await getSettings(req.app.locals.db);
  const recorded=await intake(req.app.locals.db,site,req.body);
  res.once('finish',()=>void deliverSafely(req.app,recorded.notificationId));
  return res.status(201).render('website/submitted',{site,publicSections,requestId:recorded.id,pageTitle:'Đã tiếp nhận yêu cầu'});
}
