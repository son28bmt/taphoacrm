const sidebarButton=document.querySelector('[data-sidebar]');
if (sidebarButton) {
  const sidebar=document.getElementById(sidebarButton.getAttribute('aria-controls'));
  sidebarButton.addEventListener('click',()=>{
    const open=sidebar.classList.toggle('open');
    sidebarButton.setAttribute('aria-expanded',String(open));
    if (open) sidebar.querySelector('nav a')?.focus({preventScroll:true});
  });
  sidebar.addEventListener('keydown',event=>{
    if (event.key==='Escape'&&sidebar.classList.contains('open')) {
      sidebarButton.click();
      sidebarButton.focus();
    }
  });
}
for (const form of document.querySelectorAll('form[data-confirm]')) {
  form.addEventListener('submit',event=>{
    if (!window.confirm(form.dataset.confirm)) event.preventDefault();
  });
}
const current=new URL(document.body.dataset.navPath||location.href,location.origin);
const [currentMenuItem]=[...document.querySelectorAll('.admin-sidebar nav a')]
  .map(link=>({link,url:new URL(link.href)}))
  .filter(({url})=>(current.pathname===url.pathname ||
    url.pathname!=='/quan-tri'&&current.pathname.startsWith(url.pathname+'/'))&&
    [...url.searchParams].every(([key,value])=>current.searchParams.get(key)===value))
  .sort((a,b)=>b.url.pathname.length-a.url.pathname.length||b.url.searchParams.size-a.url.searchParams.size);
currentMenuItem?.link.setAttribute('aria-current','page');
for (let group=currentMenuItem?.link.closest('details');group;group=group.parentElement.closest('details')) {
  group.open=true;
}

const tableScrolls=document.querySelectorAll('.table-scroll');
const productFilter=document.getElementById('product-filter');
if (productFilter) {
  const {branchId,warehouseId}=productFilter.elements;
  function syncWarehouses() {
    for (const option of warehouseId.options) {
      option.disabled=option.hidden=Boolean(option.value&&branchId.value&&option.dataset.branch!==branchId.value);
      if (option.selected&&option.disabled) warehouseId.value='';
    }
  }
  branchId.addEventListener('change',syncWarehouses);
  syncWarehouses();
}
for (const thumbnail of document.querySelectorAll('[data-product-thumbnail]')) {
  const showFallback=()=>{ thumbnail.hidden=true; thumbnail.nextElementSibling.hidden=false; };
  thumbnail.addEventListener('error',showFallback,{once:true});
  if (thumbnail.complete&&!thumbnail.naturalWidth) showFallback();
}
if (tableScrolls.length) {
  const scrollObserver=new ResizeObserver(entries=>{
    for (const {target} of entries) {
      if (target.scrollWidth>target.clientWidth) {
        target.setAttribute('tabindex','0');
        target.setAttribute('role','region');
        target.setAttribute('aria-label','Bảng dữ liệu có thể cuộn ngang');
      } else {
        target.removeAttribute('tabindex');
        target.removeAttribute('role');
        target.removeAttribute('aria-label');
      }
    }
  });
  for (const wrapper of tableScrolls) scrollObserver.observe(wrapper);
}

const accountForm=document.querySelector('[data-account-form]');
if (accountForm) {
  const {operationsRole,branchId,teamId,warehouseId}=accountForm.elements;
  function updateScope(field,show,required) {
    field.closest('[data-account-scope]').hidden=!show;
    field.disabled=!show;
    field.required=required;
  }
  function updateAccountScope() {
    const role=operationsRole.value;
    const showTeam=role==='SALES'||role==='MANAGER';
    const showWarehouse=role==='WAREHOUSE'||role==='DISPATCHER';
    updateScope(branchId,Boolean(role),Boolean(role));
    updateScope(teamId,showTeam,role==='SALES');
    updateScope(warehouseId,showWarehouse,showWarehouse);
    for (const field of [teamId,warehouseId]) {
      for (const option of field.options) {
        option.disabled=Boolean(option.dataset.branch)&&option.dataset.branch!==branchId.value;
        option.hidden=option.disabled;
        if (option.selected&&option.disabled) field.value='';
      }
    }
  }
  operationsRole.addEventListener('change',updateAccountScope);
  branchId.addEventListener('change',updateAccountScope);
  updateAccountScope();
}
