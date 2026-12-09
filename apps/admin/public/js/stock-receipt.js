import { setupSkuPicker } from './sku-picker.js?v=1';

const receiptForm=document.querySelector('[data-receipt]');
if (receiptForm) {
  const lines=receiptForm.querySelector('[data-receipt-lines]');
  const template=receiptForm.querySelector('[data-receipt-template]');
  const warehouse=receiptForm.elements.warehouseId;
  const reason=receiptForm.elements.reason;
  const notice=receiptForm.querySelector('[data-receipt-status]');
  const count=receiptForm.querySelector('[data-receipt-count]');
  const table=receiptForm.querySelector('[data-receipt-table]');
  const empty=receiptForm.querySelector('[data-receipt-empty]');
  const submit=receiptForm.querySelector('button[type="submit"]');
  const labels=JSON.parse(receiptForm.dataset.unitLabels);
  const limit=Number(receiptForm.dataset.maxLines);
  const decimal=new Intl.NumberFormat('vi-VN',{maximumFractionDigits:3});
  function updateLines() {
    const length=lines.rows.length;
    count.textContent=String(length);
    table.hidden=length===0;
    empty.hidden=length!==0;
    submit.disabled=length===0;
  }

  function selectSku(sku) {
    const row=template.content.firstElementChild.cloneNode(true);
    row.querySelector('input[name="skuId[]"]').value=sku.id;
    row.querySelector('[data-receipt-name]').textContent=sku.name;
    row.querySelector('[data-receipt-code]').textContent=sku.code;
    row.querySelector('[data-receipt-unit]').textContent=labels[sku.baseUnit]||sku.baseUnit;
    row.querySelector('[data-receipt-remove]').setAttribute('aria-label','Bỏ '+sku.name);
    const input=row.querySelector('input[name="quantity[]"]');
    input.setAttribute('aria-label','Số lượng '+sku.name);
    input.value='1';
    lines.append(row);
  }

  const picker=setupSkuPicker(receiptForm,{
    params:()=>({warehouseId:warehouse.value}),
    hasSku:id=>[...lines.rows].some(row=>row.querySelector('input[name="skuId[]"]').value===id),
    remaining:()=>limit-lines.rows.length,
    metadata:sku=>sku.code+' · '+(sku.inWarehouse?'Tồn '+decimal.format(Number(sku.onHand))+' '+(labels[sku.baseUnit]||sku.baseUnit):'Chưa có tại kho'),
    onAdd:items=>{
      for (const sku of items) selectSku(sku);
      notice.textContent='Đã thêm '+items.length+' mặt hàng.';
      updateLines();
    }
  });

  lines.addEventListener('click',event=>{
    const button=event.target.closest('[data-receipt-remove]');
    if (!button) return;
    const row=button.closest('tr');
    notice.textContent='Đã bỏ '+row.querySelector('[data-receipt-name]').textContent+'.';
    row.remove();
    updateLines();
    picker.focusTrigger();
  });

  function validQuantity(input) {
    const value=input.value.trim().replace(',','.');
    input.setCustomValidity(/^\d{1,12}(\.\d{1,3})?$/.test(value)&&Number(value)>0
      ?'':'Nhập số lượng lớn hơn 0, tối đa 3 chữ số thập phân.');
    return input.checkValidity();
  }
  lines.addEventListener('input',event=>{
    if (event.target.matches('input[name="quantity[]"]')) validQuantity(event.target);
  });
  reason.addEventListener('input',()=>reason.setCustomValidity(''));
  receiptForm.addEventListener('submit',event=>{
    const quantities=[...lines.querySelectorAll('input[name="quantity[]"]')];
    const hasValidQuantities=quantities.map(validQuantity).every(Boolean);
    if (reason.value.trim().length<3) reason.setCustomValidity('Số chứng từ hoặc lý do cần ít nhất 3 ký tự.');
    if (!quantities.length||!hasValidQuantities||!reason.checkValidity()) {
      event.preventDefault();
      receiptForm.reportValidity();
    }
  });
  updateLines();
}
