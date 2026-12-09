const maxGalleryImages=12;
const maxImageBytes=2_000_000;

for (const field of document.querySelectorAll('[data-image-field]')) {
  const select=field.querySelector('[data-image-choice]');
  const source=field.querySelector('[data-image-source]');
  const trigger=field.querySelector('[data-image-upload]');
  const message=field.querySelector('[data-image-message]');
  const preview=field.querySelector('[data-image-preview]');
  const form=select.form;
  const limit=select.multiple?maxGalleryImages:1;
  let uploading=false;

  function updateSelection() {
    const excess=select.selectedOptions.length>limit;
    select.setCustomValidity(excess?'Chọn tối đa 12 ảnh bổ sung.':'');
    if (preview) {
      preview.hidden=!select.value;
      if (select.value) preview.src='/media/'+encodeURIComponent(select.value);
      else preview.removeAttribute('src');
    }
  }

  async function uploadFile(file) {
    const body=new FormData();
    body.append('image',file);
    const response=await fetch('/api/v1/media',{method:'POST',headers:{'X-CSRF-Token':form.elements._csrf.value},body});
    const payload=await response.json();
    if (!response.ok) throw new Error(payload.error||'Không tải được ảnh.');
    return payload;
  }

  async function uploadSelection() {
    const files=[...source.files];
    source.value='';
    if (!files.length) return;
    const remaining=select.multiple?limit-select.selectedOptions.length:limit;
    if (files.length>remaining) {
      message.textContent=remaining>0?'Bạn chỉ có thể thêm '+remaining+' ảnh.':'Bỏ chọn một ảnh bổ sung trước khi tải ảnh mới.';
      return;
    }
    if (files.some(file=>file.size>maxImageBytes)) {
      message.textContent='Mỗi ảnh phải có dung lượng tối đa 2 MB.';
      return;
    }
    uploading=true;
    trigger.disabled=true;
    select.disabled=true;
    let uploaded=0;
    try {
      for (const file of files) {
        message.textContent='Đang tải ảnh '+(uploaded+1)+'/'+files.length+'…';
        const image=await uploadFile(file);
        for (const other of form.querySelectorAll('[data-image-choice]')) {
          other.add(new Option(image.name,image.id));
        }
        if (select.multiple) select.options[select.options.length-1].selected=true;
        else select.value=image.id;
        updateSelection();
        uploaded++;
      }
      message.textContent=uploaded===1?'Đã tải và chọn ảnh.':'Đã tải và chọn '+uploaded+' ảnh.';
    } catch(error) {
      const prefix=uploaded?'Đã tải '+uploaded+'/'+files.length+' ảnh. ':'';
      message.textContent=prefix+(error instanceof TypeError||error instanceof SyntaxError?'Không tải được ảnh. Hãy thử lại.':error.message);
    } finally {
      uploading=false;
      select.disabled=false;
      trigger.disabled=false;
    }
  }

  trigger.addEventListener('click',()=>source.click());
  source.addEventListener('change',uploadSelection);
  select.addEventListener('change',updateSelection);
  form.addEventListener('submit',event=>{
    if (!uploading) return;
    event.preventDefault();
    message.textContent='Chờ tải ảnh xong rồi lưu.';
  });
  field.querySelector('[data-image-controls]').hidden=false;
  updateSelection();
}
