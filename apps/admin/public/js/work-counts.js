const badges=document.querySelectorAll('[data-work-count]');
if (badges.length) {
  let loading=false;
  let lastUpdate=0;
  let signedOut=false;

  async function refreshWorkCounts() {
    if (loading||signedOut||document.hidden||Date.now()-lastUpdate<5000) return;
    loading=true;
    lastUpdate=Date.now();
    try {
      const response=await fetch('/api/v1/work-counts',{headers:{Accept:'application/json'},cache:'no-store'});
      if (response.status===401) signedOut=true;
      if (!response.ok) return;
      const counts=await response.json();
      for (const badge of badges) {
        const count=counts[badge.dataset.workCount]||0;
        badge.hidden=!count;
        badge.textContent=count>99?'99+':String(count);
        badge.setAttribute('aria-label',(badge.dataset.countLabel?badge.dataset.countLabel+' · ':'')+count+' việc đang chờ');
      }
    } catch {
      // Keep the last successful count until the next refresh.
    } finally {
      loading=false;
    }
  }

  window.addEventListener('pageshow',refreshWorkCounts);
  document.addEventListener('visibilitychange',refreshWorkCounts);
  window.setInterval(refreshWorkCounts,45000);
  refreshWorkCounts();
}
