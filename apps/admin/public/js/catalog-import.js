const catalogForm=document.querySelector('[data-catalog-mapping]');
catalogForm?.addEventListener('submit',()=>{
  const categories=Object.create(null);
  const units=Object.create(null);
  for (const field of catalogForm.querySelectorAll('[data-category-key]')) {
    const id=field.querySelector('[data-category-id]').value;
    const code=field.querySelector('[data-category-code]').value.trim();
    if (id||code) categories[field.dataset.categoryKey]={id,code};
  }
  for (const field of catalogForm.querySelectorAll('[data-product-unit]')) {
    if (field.value) units[field.dataset.productUnit]=field.value;
  }
  catalogForm.elements.mapping.value=JSON.stringify({categories,units});
});
