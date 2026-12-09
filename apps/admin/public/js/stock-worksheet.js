import { setupSkuPicker } from './sku-picker.js?v=1';

const form=document.querySelector('[data-stock-worksheet]');
if (form) {
  const counting=form.dataset.kind==='COUNT';
  const units=JSON.parse(form.dataset.units);
  const limit=Number(form.dataset.limit);
  const entries=new Map();
  const list=form.querySelector('[data-sheet-lines]');
  const message=form.querySelector('[data-sheet-message]');
  const template=form.querySelector('[data-sheet-template]');
  const format=new Intl.NumberFormat('vi-VN',{maximumFractionDigits:3});
  function readQuantity(input,allowBlank) {
    const value=input.value.trim().replace(',','.');
    const valid=allowBlank&&value===''||/^\d{1,12}(\.\d{1,3})?$/.test(value)&&(counting||Number(value)>0);
    return {value,valid};
  }

  function refresh() {
    const total=entries.size;
    form.querySelector('[data-sheet-empty]').hidden=total>0;
    form.querySelector('[data-sheet-count]').textContent=total+' SKU';
    for (const button of form.querySelectorAll('button[name=intent]')) button.disabled=!total;
    if (!counting) return;
    let same=0,more=0,less=0;
    for (const {row,item} of entries.values()) {
      const {value,valid}=readQuantity(row.querySelector('[data-quantity]'),false);
      const target=row.querySelector('[data-delta]');
      if (!valid) { target.textContent='—'; continue; }
      const delta=(Math.round(Number(value)*1000)-Math.round(Number(item.expected)*1000))/1000;
      target.textContent=(delta>0?'+':'')+format.format(delta);
      if (delta===0) same++;
      else if (delta>0) more++;
      else less++;
    }
    form.querySelector('[data-sheet-summary]').textContent=same+' khớp · '+more+' thừa · '+less+' thiếu';
  }

  function add(item) {
    const row=template.content.firstElementChild.cloneNode(true);
    row.querySelector('[data-name]').textContent=item.name;
    row.querySelector('[data-code]').textContent=item.code+' · '+(units[item.baseUnit]||item.baseUnit);
    if (counting) row.querySelector('[data-expected]').textContent=format.format(Number(item.expected));
    else row.querySelector('[data-type]').value=item.type||'ADJUST_IN';
    const quantity=row.querySelector('[data-quantity]');
    quantity.value=item.quantity??'';
    quantity.setAttribute('aria-label',(counting?'Thực đếm ':'Số lượng ')+item.code);
    quantity.addEventListener('input',()=>{ quantity.setCustomValidity(''); refresh(); });
    row.querySelector('[data-note]').value=item.note??'';
    const remove=row.querySelector('[data-remove]');
    remove.setAttribute('aria-label','Bỏ '+item.name);
    remove.addEventListener('click',()=>{ entries.delete(item.skuId); row.remove(); refresh(); picker.focusTrigger(); });
    entries.set(item.skuId,{item,row});
    list.append(row);
  }

  const picker=setupSkuPicker(form,{
    params:()=>({warehouseId:form.elements.warehouseId.value}),
    hasSku:id=>entries.has(id),
    remaining:()=>limit-entries.size,
    metadata:sku=>sku.code+' · '+(sku.inWarehouse?'Tồn '+format.format(Number(sku.onHand))+' '+(units[sku.baseUnit]||sku.baseUnit):'Chưa có tại kho'),
    onAdd:items=>{
      for (const sku of items) add({...sku,skuId:sku.id,expected:sku.onHand,quantity:counting?'':'1'});
      refresh();
      message.textContent='Đã thêm '+items.length+' mặt hàng.';
    }
  });

  form.addEventListener('submit',event=>{
    const draft=event.submitter?.value==='draft';
    let valid=entries.size>0;
    const rows=[...entries.values()].map(({item,row})=>{
      const input=row.querySelector('[data-quantity]');
      const qty=readQuantity(input,counting&&draft);
      input.setCustomValidity(qty.valid?'':'Nhập số lượng hợp lệ, tối đa ba chữ số thập phân.');
      valid&&=qty.valid;
      return {...item,quantity:qty.value,type:row.querySelector('[data-type]')?.value,note:row.querySelector('[data-note]').value};
    });
    if (!valid||!form.reportValidity()) { event.preventDefault(); if (!valid) form.reportValidity(); return; }
    if (!draft&&!window.confirm(counting?'Cân bằng tồn kho theo số đếm trên phiếu?':'Ghi các dòng điều chỉnh vào sổ kho?')) {
      event.preventDefault(); return;
    }
    form.elements.lines.value=JSON.stringify(rows);
  });

  for (const row of JSON.parse(form.dataset.lines)) add(row);
  refresh();
}
