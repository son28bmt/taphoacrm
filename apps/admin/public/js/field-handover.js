import { setupSkuPicker } from './sku-picker.js?v=1';

const form=document.querySelector('[data-field-handover]');
if (form) {
  const table=form.querySelector('[data-handover-table]');
  const body=form.querySelector('[data-handover-lines]');
  const template=form.querySelector('[data-handover-template]');
  const submit=form.querySelector('[data-save-handover]');
  const units=JSON.parse(form.dataset.units);
  const rows=new Map();
  const refresh=()=>{
    table.hidden=!rows.size;
    submit.disabled=!rows.size;
  };
  const picker=setupSkuPicker(form,{
    params:()=>({warehouseId:form.elements.warehouseId.value}),
    hasSku:id=>rows.has(id),remaining:()=>30-rows.size,
    metadata:sku=>sku.code+' · Khả dụng '+sku.available,
    onAdd:skus=>{
      for (const sku of skus) {
        const row=template.content.firstElementChild.cloneNode(true);
        row.querySelector('[data-name]').textContent=sku.code+' · '+sku.name;
        const unit=row.querySelector('[data-unit]');
        for (const entry of sku.units) unit.add(new Option(units[entry.unit],entry.unit));
        const charge=row.querySelector('[data-charge]');
        const floor=row.querySelector('[data-floor]');
        charge.addEventListener('input',()=>{floor.min=charge.value||1;});
        row.querySelector('[data-remove]').addEventListener('click',()=>{
          rows.delete(sku.id);
          row.remove();
          refresh();
          picker.focusTrigger();
        });
        body.append(row);
        rows.set(sku.id,row);
      }
      refresh();
    }
  });
  form.addEventListener('submit',()=>{
    form.elements.lines.value=JSON.stringify([...rows].map(([skuId,row])=>({
      skuId,unit:row.querySelector('[data-unit]').value,quantity:row.querySelector('[data-qty]').value,
      unitCharge:row.querySelector('[data-charge]').value,floorPrice:row.querySelector('[data-floor]').value
    })));
  });
}
