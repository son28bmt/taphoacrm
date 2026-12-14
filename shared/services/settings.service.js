import { createHash } from 'node:crypto';
import { z } from 'zod';
import { bool,httpsLink,optionalEmail,optionalText,parse,text,uuid } from '../utils/validation.js';
import { HttpError } from '../utils/http-error.js';
import { audit } from './audit.service.js';

export const publicSections={
  ABOUT:['gioi-thieu','Giới thiệu'],PRODUCT:['san-pham','Sản phẩm'],SERVICE:['dich-vu','Dịch vụ'],
  PROJECT:['du-an','Dự án'],NEWS:['tin-tuc','Tin tức'],CAREER:['tuyen-dung','Tuyển dụng'],
  PARTNER:['doi-tac','Đối tác']
};
export const contentKinds={
  SLIDE:'Slider',...Object.fromEntries(Object.entries(publicSections).map(([key,[,label]])=>[key,label])),
  SUPPORT:'Nhân sự hỗ trợ',MILESTONE:'Thành tựu'
};
export const siteDefaults={
  name:'Tạp hóa bán sỉ Quang Sơn',legalName:null,tagline:null,footer:null,phone:null,contactEmail:null,address:null,
  logoId:null,zalo:null,facebook:null,video:null,maps:null,
  menu:Object.keys(publicSections),showPrices:false,careersEnabled:false,
  defaultTitle:null,defaultDescription:null,privacy:null,notifyEmail:null,hrEmail:null,
  publishPrivacySupplement:false,privacyEmail:null,privacyRetention:null,businessRegistration:null,
  deliveryPolicy:null,returnPolicy:null,complaintsPolicy:null,showMilestones:false,
  googleVerification:null,analyticsId:null,pixelId:null,pageSeo:{}
};
export const settingLabels={
  name:'Tên website',legalName:'Tên doanh nghiệp',tagline:'Dòng đầu trang',footer:'Nội dung chân trang',
  phone:'Điện thoại',contactEmail:'Email công khai',address:'Địa chỉ',logoId:'Logo',
  zalo:'Liên kết Zalo',facebook:'Liên kết Facebook',video:'Liên kết video',maps:'URL nhúng Google Maps',
  showPrices:'Hiển thị giá công khai',careersEnabled:'Mở form tuyển dụng',privacy:'Nội dung bảo mật bổ sung đã rà soát',
  publishPrivacySupplement:'Công khai nội dung bảo mật bổ sung',privacyEmail:'Email tiếp nhận yêu cầu về dữ liệu cá nhân',
  privacyRetention:'Thời hạn lưu theo nhóm dữ liệu đã xác nhận',businessRegistration:'Mã số doanh nghiệp hoặc mã số thuế',
  deliveryPolicy:'Chính sách giao nhận',returnPolicy:'Điều kiện đổi trả và hoàn tiền',
  complaintsPolicy:'Quy trình tiếp nhận và xử lý khiếu nại',showMilestones:'Hiển thị số liệu thành tựu đã kiểm chứng',
  defaultTitle:'Meta title mặc định',defaultDescription:'Meta description mặc định',
  notifyEmail:'Email nhận yêu cầu',hrEmail:'Email HR',googleVerification:'Mã xác minh Search Console',
  analyticsId:'Mã đo lường Google Analytics',pixelId:'ID Meta Pixel đã duyệt'
};
export const staticPages=[['/','Trang chủ'],['/lien-he','Liên hệ'],['/bao-mat','Chính sách bảo mật'],['/dieu-kien-giao-dich','Điều kiện giao dịch'],
  ...Object.values(publicSections).map(([segment,title])=>['/'+segment,title])];
const settingsSchema=z.object({
  name:text(120,2),legalName:optionalText(180),tagline:optionalText(180),footer:optionalText(2000),
  phone:optionalText(32),contactEmail:optionalEmail,address:optionalText(400),
  logoId:optionalText(36).pipe(uuid.nullable()),zalo:httpsLink,facebook:httpsLink,video:httpsLink,maps:httpsLink,
  showPrices:bool,careersEnabled:bool,privacy:optionalText(12000),notifyEmail:optionalEmail,hrEmail:optionalEmail,
  publishPrivacySupplement:bool,showMilestones:bool,privacyEmail:optionalEmail,privacyRetention:optionalText(2500),
  businessRegistration:optionalText(80),deliveryPolicy:optionalText(5000),returnPolicy:optionalText(5000),
  complaintsPolicy:optionalText(5000),
  defaultTitle:optionalText(180),defaultDescription:optionalText(320),googleVerification:optionalText(150),
  analyticsId:optionalText(24).refine(value=>!value||/^G-[A-Z0-9]{5,16}$/.test(value)),
  pixelId:optionalText(25).refine(value=>!value||/^\d{5,25}$/.test(value)),
  menu:z.array(z.enum(Object.keys(publicSections))).default([]),
  pageSeo:z.record(z.string(),z.object({title:optionalText(180),description:optionalText(320)})).default({})
});

export async function getSettings(db) {
  const row=await db.siteSetting.findUnique({where:{key:'website'}});
  return {...siteDefaults,...row?.value};
}

export const businessName=site=>site.legalName?.trim()||site.name;

export const consentPurposes={
  CONTACT:'tiếp nhận, liên hệ và trả lời yêu cầu liên hệ',
  CONSULT:'liên hệ và tư vấn theo nội dung tôi gửi',
  QUOTE:'liên hệ, tư vấn và lập báo giá theo yêu cầu của tôi',
  CAREER:'tiếp nhận, đánh giá hồ sơ và liên hệ về việc ứng tuyển'
};

export function privacyNotice(site,turnstileEnabled=false) {
  return {
    controller:businessName(site),
    contactEmail:site.privacyEmail||site.contactEmail,
    retention:site.privacyRetention||'Dữ liệu được lưu trong thời gian cần thiết để xử lý yêu cầu và thực hiện nghĩa vụ liên quan. Thời gian lưu có thể khác nhau giữa hồ sơ tư vấn, tuyển dụng và chứng từ giao dịch phải lưu theo quy định.',
    supplement:site.publishPrivacySupplement?site.privacy:null,
    careers:Boolean(site.careersEnabled),
    maps:Boolean(site.maps),
    turnstile:turnstileEnabled,
    analytics:Boolean(site.analyticsId),
    marketing:Boolean(site.pixelId)
  };
}

export function privacyVersion(site,turnstileEnabled=false) {
  return createHash('sha256').update(JSON.stringify({
    version:2,notice:privacyNotice(site,turnstileEnabled),purposes:consentPurposes
  })).digest('hex').slice(0,30);
}

export async function saveSettings(db,actor,body) {
  const menu=typeof body.menu==='string'?body.menu.split(',').map(s=>s.trim()).filter(Boolean):body.menu;
  let pageSeo=body.pageSeo;
  if (typeof pageSeo==='string') {
    try { pageSeo=pageSeo.trim()?JSON.parse(pageSeo):{}; }
    catch { throw new HttpError(400,'Cấu hình SEO theo trang phải là JSON hợp lệ.'); }
  }
  const settings=parse(settingsSchema,{...body,menu,pageSeo});
  settings.menu=[...new Set(settings.menu)];
  if (Object.keys(settings.pageSeo).some(path=>!staticPages.some(([allowed])=>allowed===path))) {
    throw new HttpError(400,'Có đường dẫn SEO không hợp lệ.');
  }
  if (settings.maps) {
    const url=new URL(settings.maps);
    if (!['www.google.com','maps.google.com'].includes(url.hostname) || !/^\/maps\/embed(?:\/v1\/[^/]+)?$/.test(url.pathname)) {
      throw new HttpError(400,'Cần nhập URL nhúng Google Maps hợp lệ.');
    }
  }
  if (settings.googleVerification && !/^[A-Za-z0-9_-]{8,150}$/.test(settings.googleVerification)) {
    throw new HttpError(400,'Mã xác minh Search Console không hợp lệ.');
  }
  if (settings.careersEnabled && !settings.hrEmail) throw new HttpError(400,'Nhập email HR trước khi mở form ứng tuyển.');
  await db.$transaction(async tx => {
    if (settings.logoId && !await tx.media.findUnique({where:{id:settings.logoId},select:{id:true}})) {
      throw new HttpError(400,'Không tìm thấy ảnh logo.');
    }
    await tx.siteSetting.upsert({where:{key:'website'},create:{key:'website',value:settings},update:{value:settings}});
    await audit(tx,actor,'SAVE_SITE_SETTINGS','website');
  },{isolationLevel:'Serializable'});
}
