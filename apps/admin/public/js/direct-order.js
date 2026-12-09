import { setupSkuPicker } from './sku-picker.js?v=1';

﻿const money=new Intl.NumberFormat('vi-VN');
const vnd=value=>money.format(value)+' đ';
const composer=document.querySelector('[data-sales-composer]');

if (composer) {
  const {teamId,warehouseId,deliveryPointId}=composer.elements;
  const address=composer.querySelector('[data-sales-address]');
  const branchName=composer.querySelector('[data-sales-branch]');
  const branchMessage=composer.querySelector('[data-sales-branch-message]');
  const save=composer.querySelector('[data-save-order]');
  let picker;
  const canSaveItems=composer.querySelector('[data-sku-picker]')?setupCart():setupQuotePreview();

  function syncBranch() {
    const team=teamId.selectedOptions[0];
    const branch=team?.dataset.branch;
    branchName.textContent=team?.dataset.branchName||'';
    for (const select of [warehouseId,deliveryPointId]) {
      for (const option of select.options) option.disabled=option.hidden=option.dataset.branch!==branch;
      if (select.selectedIndex<0||select.selectedOptions[0].disabled) {
        select.selectedIndex=[...select.options].findIndex(option=>!option.disabled);
      }
    }
    const missing=[warehouseId.selectedIndex<0&&'kho xuất',deliveryPointId.selectedIndex<0&&'điểm giao của khách'].filter(Boolean);
    branchMessage.hidden=!missing.length;
    branchMessage.textContent=missing.length?'Chi nhánh của đội Sale đang thiếu '+missing.join(' và ')+'.':'';
    syncAddress();
    updateSave();
  }

  function syncAddress() {
    address.textContent=deliveryPointId.selectedOptions[0]?.dataset.address||'';
  }

  function updateSave() {
    save.disabled=warehouseId.selectedIndex<0||deliveryPointId.selectedIndex<0||!canSaveItems();
  }

  function setupQuotePreview() {
    const versions=composer.querySelectorAll('[data-quote-preview]');
    const select=composer.elements.quoteId;
    function syncQuote() {
      for (const version of versions) version.hidden=version.dataset.quotePreview!==select.value;
      composer.querySelector('[data-order-total]').textContent=select.selectedOptions[0].dataset.total;
    }
    select.addEventListener('change',syncQuote);
    syncQuote();
    return ()=>true;
  }

  function setupCart() {
    const status=composer.querySelector('[data-sales-status]');
    const empty=composer.querySelector('[data-sales-empty]');
    const cart=composer.querySelector('[data-sales-cart]');
    const lines=composer.querySelector('[data-order-lines]');
    const template=composer.querySelector('[data-line-template]');
    const units=JSON.parse(composer.dataset.units);
    const selected=new Map();
    function applyUnit(row,item) {
      const unit=row.querySelector('[data-unit]').value;
      const quantity=row.querySelector('[data-quantity]');
      const minimum=item.minimumQuantities[unit]??1;
      quantity.min=minimum;
      if (+quantity.value<minimum&&minimum<=+quantity.max) quantity.value=minimum;
      row.querySelector('[data-price]').value=item.prices[unit]??'';
      row.querySelector('[data-minimum]').textContent=minimum>1?'Tối thiểu '+minimum+' '+units[unit]:'';
    }

    function addProduct(item) {
      const row=template.content.firstElementChild.cloneNode(true);
      const unit=row.querySelector('[data-unit]');
      row.dataset.skuId=item.id;
      row.querySelector('[data-product-name]').textContent=item.name;
      row.querySelector('[data-product-code]').textContent=item.code;
      row.querySelector('[data-remove-line]').setAttribute('aria-label','Bỏ '+item.name);
      for (const option of item.units) unit.add(new Option(units[option.unit],option.unit));
      unit.value=item.baseUnit;
      unit.addEventListener('change',()=>{ applyUnit(row,item); refreshTotals(); });
      row.querySelector('[data-remove-line]').addEventListener('click',()=>{
        selected.delete(item.id);
        row.remove();
        refreshTotals();
        picker.focusTrigger();
      });
      lines.append(row);
      selected.set(item.id,row);
      applyUnit(row,item);
    }

    function rowFields(row) {
      return {
        skuId:row.dataset.skuId,unit:row.querySelector('[data-unit]').value,
        quantity:row.querySelector('[data-quantity]').value,price:row.querySelector('[data-price]').value,
        discountPercent:row.querySelector('[data-discount]').value
      };
    }

    function refreshTotals() {
      let gross=0n,net=0n,complete=true;
      for (const row of selected.values()) {
        const {quantity,price,discountPercent}=rowFields(row);
        const discountInput=row.querySelector('[data-discount]');
        const discountFormat=/^\d{1,3}(\.\d{1,2})?$/.test(discountPercent);
        discountInput.setCustomValidity(discountPercent&&!discountFormat?'Nhập chiết khấu với tối đa hai chữ số thập phân.':'');
        const valid=[...row.querySelectorAll('input,select')].every(input=>input.validity.valid);
        if (!valid) {
          complete=false;
          row.querySelector('[data-line-total]').textContent='—';
          continue;
        }
        const [whole,fraction='']=discountPercent.split('.');
        const discount=BigInt(whole)*100n+BigInt(fraction.padEnd(2,'0'));
        const amount=BigInt(Number(quantity))*BigInt(Number(price));
        const lineNet=(amount*(10000n-discount)+5000n)/10000n;
        gross+=amount;
        net+=lineNet;
        row.querySelector('[data-line-total]').textContent=vnd(lineNet);
      }
      composer.querySelector('[data-subtotal]').textContent=complete?vnd(gross):'—';
      composer.querySelector('[data-discount-total]').textContent=complete?vnd(gross-net):'—';
      composer.querySelector('[data-order-total]').textContent=complete?vnd(net):'—';
      composer.querySelector('[data-line-count]').textContent=selected.size+' SKU';
      empty.hidden=!!selected.size;
      cart.hidden=!selected.size;
      updateSave();
    }

    picker=setupSkuPicker(composer,{
      hasSku:id=>selected.has(id),
      remaining:()=>30-selected.size,
      metadata:item=>{
        const price=item.prices[item.baseUnit];
        return item.code+' · '+(price===undefined?'Nhập giá bán':vnd(Number(price))+' / '+units[item.baseUnit]);
      },
      onAdd:items=>{
        for (const item of items) addProduct(item);
        refreshTotals();
        status.textContent='Đã thêm '+items.length+' mặt hàng.';
      }
    });
    lines.addEventListener('input',refreshTotals);
    composer.addEventListener('submit',()=>{
      composer.elements.lines.value=JSON.stringify([...selected.values()].map(row=>{
        const fields=rowFields(row);
        return {...fields,quantity:String(Number(fields.quantity)),price:String(Number(fields.price))};
      }));
    });
    return ()=>selected.size>0;
  }

  teamId.addEventListener('change',syncBranch);
  deliveryPointId.addEventListener('change',syncAddress);
  const warehousesByBranch=new Set([...warehouseId.options].map(option=>option.dataset.branch));
  const pointsByBranch=new Set([...deliveryPointId.options].map(option=>option.dataset.branch));
  const readyTeam=[...teamId.options].find(option=>warehousesByBranch.has(option.dataset.branch)&&pointsByBranch.has(option.dataset.branch));
  if (readyTeam) teamId.value=readyTeam.value;
  document.addEventListener('keydown',event=>{
    if (event.ctrlKey||event.altKey||event.metaKey||event.shiftKey||event.repeat) return;
    if (event.key==='F2'&&picker) {
      event.preventDefault();
      picker.open();
    }
    if (event.key==='F9') {
      event.preventDefault();
      if (!save.disabled&&!composer.querySelector('dialog[open]')) composer.requestSubmit(save);
    }
  });
  syncBranch();
}
