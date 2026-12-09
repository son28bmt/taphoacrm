const picker=document.querySelector('[data-quote-picker]');
if (picker) {
  const form=picker.closest('form');
  const open=picker.querySelector('[data-quote-open]');
  const dialog=document.getElementById(open.getAttribute('aria-controls'));
  const search=dialog.querySelector('[data-quote-search]');
  const results=dialog.querySelector('[data-quote-results]');
  const category=dialog.querySelector('[data-quote-category]');
  const addMarked=dialog.querySelector('[data-quote-add]');
  const stagedCount=dialog.querySelector('[data-quote-staged]');
  const total=dialog.querySelector('[data-quote-total]');
  const catalogMessage=dialog.querySelector('[data-quote-catalog-message]');
  const more=dialog.querySelector('[data-quote-more]');
  const list=picker.querySelector('[data-quote-lines]');
  const empty=picker.querySelector('[data-quote-empty]');
  const status=picker.querySelector('[data-quote-status]');
  const count=picker.querySelector('[data-quote-count]');
  const messageLabel=form.querySelector('[data-quote-message-label]');
  const defaultMessage=messageLabel.textContent;
  const original=form.querySelector('[data-quote-original]');
  const originalId=form.elements.interestId.value;
  const initial=JSON.parse(picker.dataset.products);
  const editableOriginal=initial.some(product=>product.id===originalId);
  const units=JSON.parse(picker.dataset.orderUnits);
  const lines=new Map();
  const staged=new Map();
  const catalogRows=new Map();
  const maxItems=30;
  let nextPage=null;
  let retryPage=null;
  let loaded=false;
  let lookup;
  let debounce;

  function syncCatalog() {
    for (const [id,{checkbox,chip}] of catalogRows) {
      const included=lines.has(id);
      checkbox.disabled=included;
      checkbox.checked=included||staged.has(id);
      chip.hidden=!included;
    }
    addMarked.textContent=staged.size?'Thêm '+staged.size+' mặt hàng':'Thêm vào yêu cầu';
    addMarked.disabled=!staged.size;
    stagedCount.textContent=staged.size?staged.size+' đã tick':'Chưa tick mặt hàng';
  }

  function synchronize() {
    const enabled=form.elements.kind.value==='QUOTE';
    picker.hidden=!enabled;
    form.elements.quoteItems.disabled=!enabled;
    const items=[...lines.values()];
    form.elements.quoteItems.value=JSON.stringify(items);
    form.elements.interestId.value=enabled?(items[0]?.productId ?? (editableOriginal?'':originalId)):originalId;
    form.elements.message.required=!enabled||!lines.size;
    messageLabel.textContent=enabled&&lines.size?'Nơi nhận hoặc ghi chú (tùy chọn)':defaultMessage;
    count.textContent=lines.size+' mặt hàng';
    empty.hidden=Boolean(lines.size);
    if (original) original.hidden=enabled&&editableOriginal;
    for (const field of list.querySelectorAll('input,select')) field.disabled=!enabled;
    syncCatalog();
  }

  function field(label,control) {
    const element=document.createElement('label');
    element.append(label,control);
    return element;
  }

  function add(product) {
    if (lines.has(product.id)||lines.size>=maxItems) return false;
    const row=document.createElement('div');
    row.className='quote-line';
    const productLabel=document.createElement('div');
    productLabel.className='quote-product';
    const title=document.createElement('strong');
    title.textContent=product.title;
    const sku=document.createElement('small');
    sku.className='muted';
    sku.textContent=product.code+(product.minOrderQty?' · Tối thiểu '+product.minOrderQty:'');
    productLabel.append(title,sku);
    for (const message of [...(product.changes??[]),...(product.publicPriceText?[product.publicPriceText]:[])]) {
      const detail=document.createElement('small');
      detail.className='muted';
      detail.textContent=message;
      productLabel.append(detail);
    }
    const quantity=document.createElement('input');
    quantity.type='number';
    quantity.min=product.minOrderQty||1;
    quantity.max=1000000;
    quantity.required=true;
    quantity.value=Math.max(Number(quantity.min),product.quantity||0);
    const unit=document.createElement('select');
    for (const [code,label] of Object.entries(units)) {
      if (!product.orderUnit || product.orderUnit===code) unit.add(new Option(label,code));
    }
    if (!product.orderUnit && product.unit && units[product.unit]) unit.value=product.unit;
    const remove=document.createElement('button');
    remove.type='button';
    remove.className='secondary';
    remove.textContent='Bỏ';
    remove.setAttribute('aria-label','Bỏ '+product.title);
    remove.addEventListener('click',()=>{
      lines.delete(product.id);
      row.remove();
      synchronize();
      status.textContent='Đã bỏ '+product.title+'.';
      open.focus();
    });
    const line={productId:product.id,quantity:quantity.valueAsNumber,unit:unit.value};
    lines.set(product.id,line);
    const update=()=>{
      line.quantity=quantity.valueAsNumber;
      line.unit=unit.value;
      synchronize();
    };
    quantity.addEventListener('input',update);
    unit.addEventListener('change',update);
    let unitField=field('Đơn vị',unit);
    if (product.orderUnit) {
      unitField=document.createElement('div');
      unitField.className='quote-unit';
      const unitValue=document.createElement('span');
      unitValue.textContent=units[product.orderUnit];
      unitField.append('Đơn vị',unitValue);
    }
    row.append(productLabel,field('Số lượng',quantity),unitField,remove);
    list.append(row);
    return true;
  }

  function productOption(product) {
    const row=document.createElement('li');
    const label=document.createElement('label');
    const checkbox=document.createElement('input');
    checkbox.type='checkbox';
    checkbox.value=product.id;
    const details=document.createElement('span');
    details.className='quote-option-text';
    const title=document.createElement('strong');
    title.textContent=product.title;
    const sku=document.createElement('small');
    const unit=units[product.orderUnit]||'';
    sku.textContent=[product.code,unit,product.minOrderQty?'Tối thiểu '+product.minOrderQty:''].filter(Boolean).join(' · ');
    const chip=document.createElement('small');
    chip.className='quote-option-added';
    chip.textContent='Đã thêm';
    details.append(title,sku,chip);
    label.append(checkbox);
    if (product.imageSrc) {
      const image=document.createElement('img');
      image.alt='';
      image.width=48;
      image.height=48;
      image.loading='lazy';
      image.referrerPolicy='no-referrer';
      image.addEventListener('error',()=>{ image.hidden=true; },{once:true});
      image.src=product.imageSrc;
      label.append(image);
    }
    label.append(details);
    row.append(label);
    catalogRows.set(product.id,{checkbox,chip});
    checkbox.addEventListener('change',()=>{
      catalogMessage.textContent='';
      if (!checkbox.checked) staged.delete(product.id);
      else if (staged.size+lines.size<maxItems) staged.set(product.id,product);
      else catalogMessage.textContent='Mỗi yêu cầu tối đa 30 mặt hàng. Bỏ chọn hoặc bỏ một mặt hàng đã thêm.';
      syncCatalog();
    });
    return row;
  }

  function renderCatalog(data,page) {
    if (page===1) {
      catalogRows.clear();
      results.replaceChildren();
    }
    results.append(...data.items.filter(product=>!catalogRows.has(product.id)).map(productOption));
    nextPage=data.nextPage;
    retryPage=null;
    loaded=true;
    more.textContent='Xem thêm sản phẩm';
    more.hidden=!nextPage;
    more.disabled=false;
    total.textContent=catalogRows.size+' / '+data.total+' sản phẩm';
    catalogMessage.textContent=!data.total?'Không tìm thấy sản phẩm phù hợp.':'';
    syncCatalog();
  }

  async function loadCatalog(page=1) {
    clearTimeout(debounce);
    lookup?.abort();
    lookup=new AbortController();
    const {signal}=lookup;
    more.disabled=true;
    catalogMessage.textContent='Đang tải sản phẩm…';
    if (page===1) {
      catalogRows.clear();
      results.replaceChildren();
      total.textContent='';
    }
    try {
      const filter=new URLSearchParams({q:search.value.trim(),group:category?.value||'',page:String(page)});
      const response=await fetch('/mat-hang-bao-gia/danh-sach?'+filter,{signal});
      if (!response.ok) throw new Error();
      const data=await response.json();
      if (!signal.aborted) renderCatalog(data,page);
    } catch {
      if (!signal.aborted) {
        retryPage=page;
        catalogMessage.textContent='Chưa tải được sản phẩm.';
        more.textContent='Thử lại';
        more.hidden=false;
        more.disabled=false;
      }
    }
  }

  search.addEventListener('input',()=>{
    lookup?.abort();
    clearTimeout(debounce);
    more.disabled=true;
    debounce=setTimeout(loadCatalog,180);
  });
  search.addEventListener('keydown',event=>{
    if (event.key!=='Enter') return;
    event.preventDefault();
    void loadCatalog();
  });
  category?.addEventListener('change',()=>void loadCatalog());
  more.addEventListener('click',()=>void loadCatalog(retryPage??nextPage??1));
  open.addEventListener('click',()=>{
    dialog.showModal();
    if (!loaded) void loadCatalog();
  });
  dialog.querySelector('[data-quote-close]').addEventListener('click',()=>dialog.close());
  dialog.addEventListener('close',()=>{
    staged.clear();
    syncCatalog();
    open.focus();
  });
  addMarked.addEventListener('click',()=>{
    let added=0;
    for (const product of staged.values()) if (add(product)) added++;
    staged.clear();
    synchronize();
    status.textContent=added?'Đã thêm '+added+' mặt hàng vào yêu cầu.':'';
    dialog.close();
  });
  form.elements.kind.addEventListener('change',synchronize);
  for (const product of initial) add(product);
  synchronize();
}
