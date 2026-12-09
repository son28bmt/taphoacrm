import { setupSkuPicker } from './sku-picker.js?v=1';

const form=document.querySelector('[data-transfer]');
if (form) {
  const {sourceId,destinationId,lines:serialized}=form.elements;
  const rows=form.querySelector('[data-transfer-lines]');
  const template=form.querySelector('[data-transfer-template]');
  const count=form.querySelector('[data-transfer-count]');
  const feedback=form.querySelector('[data-transfer-feedback]');
  const table=form.querySelector('[data-transfer-table]');
  const empty=form.querySelector('[data-transfer-empty]');
  const submit=form.querySelector('button[type="submit"]');
  const limit=Number(form.dataset.limit);
  const units=JSON.parse(form.dataset.units);
  const decimal=new Intl.NumberFormat('vi-VN',{maximumFractionDigits:3});
  const selected=new Map();
  let warehouse=sourceId.value;

  function refresh() {
    count.textContent=String(selected.size);
    table.hidden=!selected.size;
    empty.hidden=Boolean(selected.size);
    submit.disabled=!selected.size;
    serialized.value=JSON.stringify([...selected.values()].map(({sku,input})=>({...sku,quantity:input.value.trim()})));
  }

  function add(sku,quantity='1') {
    if (selected.has(sku.skuId)) return;
    const row=template.content.firstElementChild.cloneNode(true);
    const input=row.querySelector('[data-quantity]');
    row.dataset.skuId=sku.skuId;
    row.querySelector('[data-name]').textContent=sku.name||'Mặt hàng';
    row.querySelector('[data-code]').textContent=sku.code||sku.skuId;
    row.querySelector('[data-unit]').textContent=units[sku.baseUnit]||'—';
    row.querySelector('[data-available]').textContent=sku.available==null?'—':decimal.format(Number(sku.available));
    input.setAttribute('aria-label','Số lượng chuyển '+(sku.name||sku.code||sku.skuId));
    row.querySelector('[data-remove]').setAttribute('aria-label','Bỏ '+(sku.name||sku.code||sku.skuId));
    input.value=quantity;
    selected.set(sku.skuId,{sku,input});
    rows.append(row);
  }

  const picker=setupSkuPicker(form,{
    params:()=>({warehouseId:sourceId.value}),
    hasSku:id=>selected.has(id),
    remaining:()=>limit-selected.size,
    metadata:sku=>sku.code+' · Khả dụng '+decimal.format(Number(sku.available))+' '+(units[sku.baseUnit]||sku.baseUnit),
    onAdd:items=>{
      for (const {id,code,name,baseUnit,available} of items) add({skuId:id,code,name,baseUnit,available});
      feedback.textContent='Đã thêm '+items.length+' mặt hàng.';
      refresh();
    }
  });
  for (const sku of JSON.parse(form.dataset.lines)) add(sku,typeof sku.quantity==='string'?sku.quantity:'');

  sourceId.addEventListener('change',()=>{
    if (selected.size&&!window.confirm('Đổi kho gửi sẽ bỏ các mặt hàng đã chọn. Tiếp tục?')) {
      sourceId.value=warehouse;
      return;
    }
    warehouse=sourceId.value;
    for (const option of destinationId.options) option.disabled=option.value===warehouse;
    if (destinationId.value===warehouse) destinationId.value='';
    selected.clear();
    rows.replaceChildren();
    feedback.textContent='';
    refresh();
  });
  rows.addEventListener('click',event=>{
    const button=event.target.closest('[data-remove]');
    if (!button) return;
    const row=button.closest('tr');
    selected.delete(row.dataset.skuId);
    feedback.textContent='Đã bỏ '+row.querySelector('[data-name]').textContent+'.';
    row.remove();
    refresh();
    picker.focusTrigger();
  });
  rows.addEventListener('input',event=>{
    if (event.target.matches('[data-quantity]')) event.target.setCustomValidity('');
    refresh();
  });
  form.addEventListener('submit',event=>{
    for (const {input} of selected.values()) {
      const quantity=input.value.trim().replace(',','.');
      input.setCustomValidity(/^\d{1,12}(\.\d{1,3})?$/.test(quantity)&&Number(quantity)>0
        ?'':'Nhập số lượng lớn hơn 0, tối đa 3 chữ số thập phân.');
    }
    refresh();
    if (!selected.size||!form.reportValidity()) event.preventDefault();
  });
  refresh();
}
