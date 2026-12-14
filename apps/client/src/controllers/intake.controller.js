import { getSettings,publicSections } from '../../../../shared/services/settings.service.js';
import { intake } from '../../../../shared/services/intake.service.js';
import { deliverSafely } from '../../../../shared/services/notifications.service.js';
import { verifyInquiryChallenge } from '../services/turnstile.js';

export async function submit(req,res) {
  const {db,config}=req.app.locals;
  const site=await getSettings(db);
  const recorded=await intake(db,site,req.body,()=>verifyInquiryChallenge(config,req.body['cf-turnstile-response']),
    Boolean(config.TURNSTILE_SITE_KEY));
  res.once('finish',()=>{
    void deliverSafely(req.app,recorded.notificationId);
    void deliverSafely(req.app,recorded.receiptId);
  });
  return res.status(201).render('website/submitted',{site,publicSections,requestId:recorded.id,pageTitle:'Đã tiếp nhận yêu cầu'});
}
