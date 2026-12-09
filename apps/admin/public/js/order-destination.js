for (const section of document.querySelectorAll('[data-order-destination]')) {
  const select=section.querySelector('select');
  const manual=section.querySelector('[data-order-address]');
  const hint=section.querySelector('[data-sales-address]');

  function updateDestination() {
    const address=select.selectedOptions[0]?.dataset.address;
    const showManual=select.value==='manual';
    manual.hidden=manual.disabled=!showManual;
    hint.textContent=address||'';
    hint.hidden=!address;
  }

  select.addEventListener('change',updateDestination);
  updateDestination();
}
