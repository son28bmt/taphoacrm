import { retryNotification } from '../../../../shared/services/notifications.service.js';
import { countAttempt } from '../../../../shared/middleware/rate-limit.js';

export async function retry(req,res) {
  await countAttempt(req,'notification-retry',req.actor.id,15,300);
  const {db,config,mailer}=req.app.locals;
  await retryNotification(db,config,mailer,req.actor,req.params.id,req.params.notificationId);
  return res.redirect(303,'/quan-tri/yeu-cau/'+req.params.id+'?saved=1');
}
