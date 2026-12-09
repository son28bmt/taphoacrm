const toggle=document.querySelector('[data-menu]');
const menu=toggle && document.getElementById(toggle.getAttribute('aria-controls'));
if (menu) {
  const header=toggle.parentElement;
  header.setAttribute('data-menu-ready','');
  function setMenuOpen(open) {
    menu.classList.toggle('open',open);
    toggle.setAttribute('aria-expanded',String(open));
  }
  toggle.addEventListener('click',()=>{
    setMenuOpen(!menu.classList.contains('open'));
  });
  header.addEventListener('keydown',event=>{
    if (event.key==='Escape' && menu.classList.contains('open') && toggle.getClientRects().length) {
      setMenuOpen(false);
      toggle.focus();
    }
  });
}
const slides=document.querySelectorAll('[data-slide]');
const controls=document.querySelectorAll('[data-slide-index]');
for (const control of controls) {
  control.addEventListener('click',()=>{
    const active=Number(control.dataset.slideIndex);
    slides.forEach((slide,index)=>{slide.hidden=index!==active;});
    controls.forEach((button,index)=>button.setAttribute('aria-pressed',String(index===active)));
  });
}

const tracking=document.querySelector('[data-tracking]');
for (const photos of document.querySelectorAll('[data-product-photos]')) {
  const full=photos.querySelector('[data-product-full]');
  const image=photos.querySelector('[data-product-image]');
  const placeholder=photos.querySelector('[data-product-placeholder]');
  const status=photos.querySelector('[data-product-photo-status]');
  const thumbs=photos.querySelectorAll('[data-product-thumb]');
  let current=thumbs[0];

  function showImageState() {
    const failed=image.complete&&!image.naturalWidth;
    full.hidden=failed;
    placeholder.hidden=!failed;
    if (status&&current) status.textContent=current.getAttribute('aria-label')+(failed?' · Không tải được ảnh':'');
  }

  image.addEventListener('load',showImageState);
  image.addEventListener('error',showImageState);
  if (image.complete) showImageState();

  for (const thumb of thumbs) {
    thumb.addEventListener('click',event=>{
      if (event.ctrlKey||event.metaKey||event.shiftKey||event.altKey) return;
      event.preventDefault();
      if (thumb===current) return;
      current.removeAttribute('aria-current');
      current=thumb;
      thumb.setAttribute('aria-current','true');
      full.href=thumb.href;
      image.src=thumb.href;
      showImageState();
    });
  }
}

for (const image of document.querySelectorAll('[data-site-image]')) {
  const frame=image.closest('[data-media-frame]');
  const fallback=frame.querySelector('[data-image-fallback]');
  function showFallback() {
    if (fallback) { image.hidden=true; fallback.hidden=false; }
    else frame.hidden=true;
  }
  image.addEventListener('error',showFallback,{once:true});
  if (image.complete&&!image.naturalWidth) showFallback();
}
if (tracking) {
  const key='quang-son-analytics-consent';
  let preference;
  try { preference=localStorage.getItem(key); } catch { preference=null; }

  function addScript(src) {
    const script=document.createElement('script');
    script.async=true;
    script.src=src;
    document.head.append(script);
  }
  function enableTracking() {
    const {analytics,pixel}=tracking.dataset;
    if (analytics) {
      window.dataLayer=window.dataLayer||[];
      function gtag() { window.dataLayer.push(arguments); }
      gtag('js',new Date());
      gtag('config',analytics,{send_page_view:false,allow_google_signals:false,allow_ad_personalization_signals:false});
      gtag('event','page_view',{page_location:location.origin+location.pathname,page_referrer:''});
      addScript('https://www.googletagmanager.com/gtag/js?id='+encodeURIComponent(analytics));
    }
    if (pixel && !location.search && !location.hash) {
      function fbq() {
        if (fbq.callMethod) fbq.callMethod.apply(fbq,arguments);
        else fbq.queue.push(arguments);
      }
      fbq.push=fbq;
      fbq.loaded=true;
      fbq.version='2.0';
      fbq.queue=[];
      window.fbq=fbq;
      window._fbq=fbq;
      fbq('set','autoConfig',false,pixel);
      fbq('init',pixel);
      fbq('track','PageView');
      addScript('https://connect.facebook.net/en_US/fbevents.js');
    }
  }
  if (preference==='yes') enableTracking();
  else if (preference!=='no') tracking.hidden=false;
  for (const button of tracking.querySelectorAll('[data-tracking-choice]')) {
    button.addEventListener('click',()=>{
      const choice=button.dataset.trackingChoice;
      try { localStorage.setItem(key,choice); } catch {}
      tracking.hidden=true;
      if (choice==='yes') enableTracking();
    });
  }
  document.querySelector('[data-tracking-reset]')?.addEventListener('click',()=>{
    try { localStorage.setItem(key,'no'); } catch {}
    location.reload();
  });
}
