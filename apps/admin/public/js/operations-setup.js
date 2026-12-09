const setupTabs=document.querySelector('[data-setup-tabs]');
const bookmarkTabs={'#quyen-van-hanh':'quyen','#chinh-sach-gia':'chi-nhanh','#diem-giao':'khach-hang',
  '#han-muc':'khach-hang','#tuyen-giao':'giao-hang'};
const bookmark=bookmarkTabs[location.hash];
if (bookmark&&bookmark!==setupTabs.dataset.active) {
  const target=new URL(location.href);
  target.searchParams.set('tab',bookmark);
  location.replace(target);
}

const access=document.querySelector('[data-setup-access]');
if (access) {
  const {role,branchId,teamId,warehouseId}=access.elements;
  function applyScope() {
    const tasks=[{field:teamId,show:['SALES','MANAGER'].includes(role.value),required:role.value==='SALES'},
      {field:warehouseId,show:['WAREHOUSE','DISPATCHER'].includes(role.value),required:true}];
    for (const {field,show,required} of tasks) {
      field.closest('label').hidden=!show;
      field.disabled=!show;
      field.required=show&&required;
      for (const option of field.options) {
        option.disabled=Boolean(option.dataset.branch)&&option.dataset.branch!==branchId.value;
        option.hidden=option.disabled;
        if (option.selected&&option.disabled) field.value='';
      }
    }
  }
  role.addEventListener('change',applyScope);
  branchId.addEventListener('change',applyScope);
  applyScope();
}

const productForm=document.querySelector('[data-setup-product]');
if (productForm) {
  const search=productForm.querySelector('[data-setup-product-search]');
  const find=productForm.querySelector('[data-setup-product-find]');
  const status=productForm.querySelector('[data-setup-product-status]');
  const choices=productForm.elements.contentId;
  let pending;

  async function searchProducts() {
    pending?.abort();
    const q=search.value.trim();
    if (!q) { status.textContent='Nhập tên hoặc mã sản phẩm.'; return; }
    pending=new AbortController();
    const {signal}=pending;
    status.textContent='Đang tìm…';
    try {
      const response=await fetch(productForm.dataset.lookup+'?'+new URLSearchParams({q}),{signal});
      if (!response.ok) throw new Error();
      const rows=await response.json();
      if (signal.aborted) return;
      const selected=choices.selectedOptions[0];
      choices.replaceChildren(new Option('Không liên kết',''));
      for (const item of rows) choices.add(new Option(item.code+' · '+item.title,item.id));
      if (selected?.value&&!rows.some(item=>item.id===selected.value)) choices.add(selected);
      choices.value=selected?.value||'';
      status.textContent=rows.length===15?'Hiện 15 kết quả đầu. Nhập mã cụ thể để thu hẹp.':
        rows.length?'Chọn sản phẩm trong danh sách.':'Không tìm thấy sản phẩm chưa liên kết.';
      if (rows.length) choices.focus();
    } catch (error) {
      if (!signal.aborted) status.textContent='Không tải được kết quả. Hãy thử lại.';
    }
  }
  find.addEventListener('click',searchProducts);
  search.addEventListener('keydown',event=>{
    if (event.key==='Enter') { event.preventDefault(); void searchProducts(); }
  });
  productForm.querySelector('[data-setup-search-controls]').hidden=false;
}
