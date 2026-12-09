const pageSize=30;

export function setupSkuPicker(form,{hasSku,remaining,metadata,onAdd,params=()=>({})}) {
  const trigger=form.querySelector('[data-sku-open]');
  const dialog=form.querySelector('[data-sku-picker]');
  const search=dialog.querySelector('[data-sku-search]');
  const category=dialog.querySelector('[data-sku-category]');
  const results=dialog.querySelector('[data-sku-results]');
  const status=dialog.querySelector('[data-sku-status]');
  const count=dialog.querySelector('[data-sku-count]');
  const add=dialog.querySelector('[data-sku-add]');
  const pages=dialog.querySelector('[data-sku-pages]');
  const prev=dialog.querySelector('[data-sku-prev]');
  const next=dialog.querySelector('[data-sku-next]');
  const pending=new Map();
  let offset=0;
  let timer;
  let request;

  function refreshCount(limitReached=false) {
    add.disabled=pending.size===0;
    count.textContent='Đã chọn '+pending.size+(limitReached?' · Đã đủ số dòng cho phép':'');
  }

  function productRow(sku) {
    const row=document.createElement('li');
    const label=document.createElement('label');
    const checkbox=document.createElement('input');
    const text=document.createElement('span');
    const name=document.createElement('strong');
    const detail=document.createElement('small');
    checkbox.type='checkbox';
    checkbox.disabled=hasSku(sku.id);
    checkbox.checked=checkbox.disabled||pending.has(sku.id);
    name.textContent=sku.name;
    detail.textContent=metadata(sku)+(checkbox.disabled?' · Đã có trong phiếu':'');
    checkbox.addEventListener('change',()=>{
      if (checkbox.checked&&pending.size>=remaining()) {
        checkbox.checked=false;
        refreshCount(true);
        return;
      }
      if (checkbox.checked) pending.set(sku.id,sku);
      else pending.delete(sku.id);
      refreshCount();
    });
    text.append(name,detail);
    label.append(checkbox,text);
    row.append(label);
    return row;
  }

  function cancelLookup() {
    clearTimeout(timer);
    request?.abort();
  }

  async function lookup() {
    request=new AbortController();
    const {signal}=request;
    const query=new URLSearchParams({...params(),q:search.value.trim(),categoryId:category.value,offset});
    try {
      const response=await fetch(form.dataset.lookup+'?'+query,{signal,headers:{Accept:'application/json'}});
      if (!response.ok||!response.headers.get('content-type')?.includes('application/json')) throw new Error();
      const skus=await response.json();
      if (signal.aborted) return;
      results.replaceChildren(...skus.map(productRow));
      results.parentElement.scrollTop=0;
      status.textContent=skus.length?'':'Không tìm thấy mặt hàng phù hợp.';
      prev.disabled=offset===0;
      next.disabled=skus.length<pageSize;
      pages.hidden=prev.disabled&&next.disabled;
      dialog.querySelector('[data-sku-page]').textContent='Trang '+(offset/pageSize+1);
    } catch {
      if (signal.aborted) return;
      status.textContent='Không tải được mặt hàng. Nhấn Enter trong ô tìm kiếm để thử lại.';
      prev.disabled=offset===0;
      pages.hidden=prev.disabled;
    }
  }

  function load(delay=0) {
    cancelLookup();
    results.replaceChildren();
    prev.disabled=next.disabled=true;
    status.textContent='Đang tải mặt hàng…';
    timer=setTimeout(lookup,delay);
  }

  function resetPage(delay) {
    offset=0;
    pages.hidden=true;
    load(delay);
  }

  function open() {
    if (dialog.open) { search.focus(); return; }
    pending.clear();
    refreshCount();
    search.value='';
    category.value='';
    dialog.showModal();
    resetPage();
  }

  trigger.addEventListener('click',open);
  dialog.querySelector('[data-sku-close]').addEventListener('click',()=>dialog.close());
  dialog.addEventListener('close',()=>{
    if (dialog.open) return;
    cancelLookup();
    trigger.focus({preventScroll:true});
  });
  search.addEventListener('input',()=>resetPage(160));
  category.addEventListener('change',()=>resetPage());
  prev.addEventListener('click',()=>{ offset-=pageSize; load(); });
  next.addEventListener('click',()=>{ offset+=pageSize; load(); });
  dialog.addEventListener('keydown',event=>{
    if (event.key!=='Enter'||event.target.matches('button,select')) return;
    event.preventDefault();
    if (event.target===search) resetPage();
  });
  add.addEventListener('click',()=>{
    const items=[...pending.values()];
    dialog.close();
    onAdd(items);
  });
  return {open,focusTrigger:()=>trigger.focus({preventScroll:true})};
}
