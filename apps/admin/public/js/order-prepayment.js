const currency=new Intl.NumberFormat('vi-VN');

for (const section of document.querySelectorAll('[data-order-prepayment]')) {
  const form=section.closest('form');
  const {payment,prepaidDeclared}=form.elements;
  const remaining=section.querySelector('[data-prepaid-remaining]');
  const total=form.querySelector('[data-order-total]');

  function refresh() {
    const enabled=payment.value==='PREPAID';
    section.hidden=prepaidDeclared.disabled=!enabled;
    prepaidDeclared.setCustomValidity('');
    remaining.hidden=true;
    if (!enabled||!total?.dataset.amount||(prepaidDeclared.value&&!/^(0|[1-9][0-9]{0,15})$/.test(prepaidDeclared.value))) return;
    const unpaid=BigInt(total.dataset.amount)-BigInt(prepaidDeclared.value||'0');
    if (unpaid<0n) {
      prepaidDeclared.setCustomValidity('Số tiền khách trả trước không thể lớn hơn tổng tiền đơn.');
      remaining.textContent=prepaidDeclared.validationMessage;
    } else {
      remaining.textContent='Còn phải thu: '+currency.format(unpaid)+' đ';
    }
    remaining.hidden=false;
  }

  payment.addEventListener('change',refresh);
  prepaidDeclared.addEventListener('input',refresh);
  form.addEventListener('order-total',refresh);
  refresh();
}
