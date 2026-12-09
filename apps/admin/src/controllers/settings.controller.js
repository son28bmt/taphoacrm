import { getSettings,saveSettings,settingLabels,staticPages } from '../../../../shared/services/settings.service.js';
import { mediaChoices } from '../../../../shared/services/media.service.js';

export async function settings(req,res) {
  const {db}=req.app.locals;
  const [value,media]=await Promise.all([getSettings(db),mediaChoices(db)]);
  return res.render('admin/cms/settings',{pageTitle:'Cấu hình website',value,media,settingLabels,staticPages});
}
export async function updateSettings(req,res) {
  await saveSettings(req.app.locals.db,req.actor,req.body);
  return res.redirect(303,'/quan-tri/cau-hinh?saved=1');
}
