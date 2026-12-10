const inquiryChallenge=document.querySelector('[data-turnstile-site-key]');
const inquiryForm=inquiryChallenge.closest('form');
const inquiryStatus=inquiryForm.querySelector('[data-turnstile-status]');
let inquiryWidget;

function showInquiryStatus(message) {
  inquiryStatus.textContent=message;
  inquiryStatus.hidden=!message;
}

window.renderInquiryChallenge=()=>{
  inquiryWidget=window.turnstile.render(inquiryChallenge,{
    sitekey:inquiryChallenge.dataset.turnstileSiteKey,
    size:inquiryChallenge.clientWidth<300?'compact':'normal',
    action:'send_inquiry',
    language:'vi',
    'refresh-expired':'auto',
    callback:()=>showInquiryStatus(''),
    'error-callback':()=>showInquiryStatus('Chưa tải được xác nhận. Hãy đợi thử lại hoặc tải lại trang.')
  });
};

inquiryForm.addEventListener('submit',event=>{
  if (inquiryWidget!==undefined&&window.turnstile.getResponse(inquiryWidget)) return;
  event.preventDefault();
  showInquiryStatus(inquiryWidget===undefined?'Đang tải xác nhận. Nếu vẫn chưa thấy, hãy tải lại trang.':
    'Hãy hoàn tất xác nhận bạn không phải người máy trước khi gửi yêu cầu.');
});

window.addEventListener('pageshow',event=>{
  if (event.persisted&&inquiryWidget!==undefined) window.turnstile.reset(inquiryWidget);
});
