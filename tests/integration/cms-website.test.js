import test from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { S3Client,PutObjectCommand,GetObjectCommand } from '@aws-sdk/client-s3';
import { account,field,login,testApp,until } from '../helpers/test-app.js';
import { reorderProducts } from '../../shared/services/quotes.service.js';

test('cấu hình S3 cho thư viện ảnh và giữ quyền hiển thị khi đổi kho',async t=>{
  const objects=new Map();
  let offline=false;
  t.mock.method(S3Client.prototype,'send',async command=>{
    if (offline) throw new Error('S3 unavailable');
    const {Bucket,Key,Body}=command.input;
    const path=Bucket+'/'+Key;
    if (command instanceof PutObjectCommand) objects.set(path,Body);
    else if (command instanceof GetObjectCommand) {
      const data=objects.get(path);
      return {Body:Readable.from([data]),ContentLength:data.length};
    } else objects.delete(path);
  });
  const {db,agent,guest}=await testApp(t);
  const admin=await account(db);
  const root=agent();
  const csrf=await login(root,admin);
  const sale=agent();
  await login(sale,await account(db,'SALE',admin));
  const library='/quan-tri/thu-vien';
  const page=library+'/luu-tru';
  await sale.get(page).expect(403);
  await root.get(library).expect(200,/Cấu hình kho ảnh/);
  const endpoint='https://s3.example.test';
  const config={endpoint:endpoint+'/first-bucket',bucket:'first-bucket',region:'auto',
    accessKeyId:'example-access-key',secretAccessKey:'example-secret-key'};
  const submit=(mode,fields)=>root.post(page).type('form').send({_csrf:csrf,mode,...fields});
  const pixel=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+iTuoAAAAASUVORK5CYII=','base64');
  const upload=()=>root.post('/api/v1/media').set('X-CSRF-Token',csrf).attach('image',pixel,'editor.png').expect(201);
  const {body:legacy}=await upload();
  await submit('test',{...config,endpoint:'https://127.0.0.1'}).expect(400);
  offline=true;
  await submit('save',config).expect(502);
  offline=false;
  await submit('test',config).expect(200,/Đã ghi, đọc và xóa thành công/);
  assert.equal(await db.mediaObjectStore.count(),0);
  assert.equal(objects.size,0);
  await submit('save',config).expect(303);
  const store=await db.mediaObjectStore.findFirstOrThrow();
  assert.equal(store.endpoint,endpoint);
  assert.ok(!store.credentials.includes(config.secretAccessKey));
  const settings=await root.get(page).expect(200);
  assert.ok(!settings.text.includes(config.accessKeyId)&&!settings.text.includes(config.secretAccessKey));
  const {body:image}=await upload();
  const row=await db.media.findUniqueOrThrow({where:{id:image.id}});
  assert.equal(row.bytes,null);
  assert.equal(row.size,pixel.length);
  assert.notDeepEqual(objects.get('first-bucket/'+row.objectKey),pixel);
  await guest().get('/media/'+image.id).expect(404);
  const response=await root.get('/media/'+image.id).expect(200);
  assert.deepEqual(response.body,pixel);
  await root.post('/quan-tri/noi-dung/muc/gioi-thieu').type('form')
    .send({_csrf:csrf,title:'Giới thiệu kho ảnh',status:'PUBLISHED',sortOrder:'0',coverId:image.id}).expect(303);
  await guest().get('/media/'+image.id).expect(200);
  await submit('save',{...config,endpoint,bucket:'other-bucket'}).expect(303);
  const {body:extra}=await upload();
  await guest().get('/media/'+image.id).expect(200);
  await root.post(library+'/'+extra.id+'/xoa').type('form').send({_csrf:csrf}).expect(303);
  assert.equal(objects.size,1);
  await submit('database',{}).expect(303);
  await root.get('/media/'+legacy.id).expect(200);
  await guest().get('/media/'+image.id).expect(200);
  const {body:local}=await upload();
  assert.ok((await db.media.findUniqueOrThrow({where:{id:local.id}})).bytes);
});

test('website rỗng, CMS, thư viện ảnh, quyền xuất bản và SEO',async t=>{
  let rejectQuote=true;
  const quoteEmails=[];
  const {db,agent,guest,clientAgent}=await testApp(t,async message=>{
    if (message.attachments?.length) {
      quoteEmails.push(message);
      if (rejectQuote) return {accepted:[]};
    }
    return {accepted:[message.to]};
  });
  for (const path of ['/','/gioi-thieu','/san-pham','/dich-vu','/du-an','/tin-tuc','/tuyen-dung','/doi-tac','/lien-he','/bao-mat','/dieu-kien-giao-dich']) {
    await guest().get(path).expect(200);
  }
  const admin=await account(db);
  const root=agent();
  const csrf=await login(root,admin);
  for (const path of ['noi-dung','noi-dung/moi','danh-muc','thu-vien','cau-hinh']) await root.get('/quan-tri/'+path).expect(200);
  const submit=(path,body)=>root.post('/quan-tri/'+path).type('form').send({_csrf:csrf,...body});
  await submit('cau-hinh',{name:'Cửa hàng kiểm thử',menu:'PRODUCT',legalName:'Doanh nghiệp kiểm thử',
    privacy:'Không công khai nội dung cũ',privacyEmail:'privacy@example.test',businessRegistration:'TEST-123',
    privacyRetention:'Thời hạn lưu đã xác nhận',deliveryPolicy:'Chính sách giao đã xác nhận',
    maps:'https://www.google.com/maps/embed?pb=test',analyticsId:'G-TEST123',pixelId:'987654321'}).expect(303);
  const privacy=(await guest().get('/bao-mat').expect(200)).text;
  assert.match(privacy,/privacy@example\.test/);
  assert.match(privacy,/Thời hạn lưu đã xác nhận/);
  assert.doesNotMatch(privacy,/Không công khai nội dung cũ|connect\.facebook\.net|googletagmanager\.com/);
  assert.match(privacy,/name="analytics"/);
  assert.match(privacy,/name="marketing"/);
  const terms=(await guest().get('/dieu-kien-giao-dich').expect(200)).text;
  assert.match(terms,/TEST-123/);
  assert.match(terms,/Chính sách giao đã xác nhận/);
  const contact=(await guest().get('/lien-he').expect(200)).text;
  assert.match(contact,/<details class="contact-map" data-contact-map hidden>/);
  assert.match(contact,/<template>\s*<iframe src="https:\/\/www\.google\.com\/maps\/embed\?pb=test"/);
  assert.doesNotMatch(contact.replace(/<template>[\s\S]*?<\/template>/g,''),/<iframe\b/);
  assert.match(contact,/Mở Google Maps trong tab mới/);
  const sections='/quan-tri/noi-dung/muc';
  const about=await root.get(sections+'/gioi-thieu/moi').expect(200);
  assert.match(about.text,/Câu chuyện, năng lực và khu vực phục vụ/);
  assert.doesNotMatch(about.text,/name="orderUnit"|name="priceText"/);
  const productForm=await root.get(sections+'/san-pham/moi').expect(200);
  assert.match(productForm.text,/name="orderUnit"/);
  assert.match(productForm.text,/name="priceText"/);
  assert.match(productForm.text,/name="coverId" data-image-choice/);
  assert.match(productForm.text,/name="gallery" data-image-choice multiple/);
  await root.get('/quan-tri/cau-hinh').expect(200,/name="logoId" data-image-choice/);
  const postedAbout=await submit('noi-dung/muc/gioi-thieu',{title:'Giới thiệu kiểm thử',status:'PUBLISHED',sortOrder:'0',
    summary:'Giới thiệu cửa hàng',body:'Câu chuyện của cửa hàng'}).expect(303);
  const aboutId=postedAbout.headers.location.match(/gioi-thieu\/([a-f0-9-]+)\?/)[1];
  await root.get(sections+'/san-pham/'+aboutId).expect(404);
  await root.get(sections+'/gioi-thieu/'+aboutId).expect(200,/Câu chuyện của cửa hàng/);
  await guest().get('/gioi-thieu').expect(200).expect(/about-article/).expect(/Câu chuyện của cửa hàng/);
  await submit('noi-dung/'+aboutId+'/xoa',{}).expect(303);
  await submit('danh-muc',{name:'Danh mục kiểm thử',kind:'PRODUCT',status:'DRAFT',sortOrder:'0'}).expect(303);
  const cat=await db.category.findFirstOrThrow();
  const pixel=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+iTuoAAAAASUVORK5CYII=','base64');
  await root.post('/quan-tri/thu-vien').field('_csrf',csrf).attach('image',pixel,'image.png').expect(303);
  const {id:coverId}=await db.media.findFirstOrThrow();
  const fromEditor=(file,token=csrf)=>root.post('/api/v1/media').set('X-CSRF-Token',token).attach('image',file,'editor.png');
  await fromEditor(pixel,'invalid').expect(403);
  await fromEditor(Buffer.from('not an image')).expect(400);
  await fromEditor(Buffer.alloc(2_000_001)).expect(413);
  const {body:galleryImage}=await fromEditor(pixel).expect(201);
  const {body:secondView}=await fromEditor(pixel).expect(201);
  const {body:logoImage}=await fromEditor(pixel).expect(201);
  assert.equal(galleryImage.name,'editor.png');
  assert.notEqual(galleryImage.id,coverId);
  await guest().get('/media/'+galleryImage.id).expect(404);
  await guest().get('/media/'+coverId).expect(404);
  await root.get('/media/'+coverId).expect('Content-Type',/image\/png/).expect(200);
  const fields={title:'Sản phẩm kiểm thử',kind:'PRODUCT',slug:'hang-kiem-thu',sortOrder:'0',metaTitle:'SEO kiểm thử',
    categoryId:cat.id,coverId,gallery:[galleryImage.id,secondView.id,coverId],priceText:'123456789 đồng',code:' os 123 ',
    orderUnit:'THUNG',minOrderQty:'2',specs:'12 gói/thùng',deliveryArea:'Nội thành',originCountry:'Việt Nam',
    responsibleEntity:'Đơn vị kiểm thử'};
  await submit('noi-dung',{...fields,status:'DRAFT',orderUnit:''}).expect(400);
  await submit('noi-dung',{...fields,status:'DRAFT'}).expect(303);
  const {id}=await db.content.findFirstOrThrow();
  await root.get('/quan-tri/noi-dung/'+id).expect(200);
  await guest().get('/san-pham/hang-kiem-thu').expect(404);
  assert.doesNotMatch((await guest().get('/sitemap.xml').expect(200)).text,/hang-kiem-thu/);
  await submit('noi-dung/'+id,{...fields,status:'PUBLISHED'}).expect(303);
  assert.equal((await db.category.findUniqueOrThrow({where:{id:cat.id}})).status,'PUBLISHED');
  await submit('noi-dung',{...fields,slug:'sku-trung',code:'os-123',status:'PUBLISHED'}).expect(409);
  const publicItem=await guest().get('/san-pham/hang-kiem-thu').expect(200);
  assert.match(publicItem.text,/<title>SEO kiểm thử<\/title>/);
  assert.doesNotMatch(publicItem.text,/123456789/);
  assert.match(publicItem.text,/OS-123/);
  assert.match(publicItem.text,new RegExp('src="/media/'+coverId+'"'));
  assert.match(publicItem.text,new RegExp('src="/media/'+galleryImage.id+'"'));
  assert.match(publicItem.text,new RegExp('src="/media/'+secondView.id+'"'));
  assert.equal([...publicItem.text.matchAll(/data-product-thumb\b/g)].length,3);
  assert.match(publicItem.text,/<img src="\/media\/[^"]+" alt="Sản phẩm kiểm thử"[^>]+data-product-image/);
  await guest().get('/media/'+secondView.id).expect(200);
  assert.match(publicItem.text,/2 thùng/);
  assert.match(publicItem.text,/Nội thành/);
  assert.match(publicItem.text,/Việt Nam/);
  assert.match(publicItem.text,/Đơn vị kiểm thử/);
  assert.match(publicItem.text,/Yêu cầu báo giá/);
  for (const path of ['/san-pham','/']) {
    const page=await guest().get(path).expect(200);
    assert.match(page.text,/12 gói\/thùng/);
    assert.match(page.text,/Bán theo thùng/);
    assert.doesNotMatch(page.text,/123456789/);
  }
  await submit('cau-hinh',{name:'Quang Sơn',menu:'PRODUCT',showPrices:'1',logoId:logoImage.id}).expect(303);
  await guest().get('/media/'+logoImage.id).expect(200);
  assert.match((await guest().get('/san-pham').expect(200)).text,/123456789 đồng/);
  await submit('noi-dung/'+id,{...fields,status:'PUBLISHED',priceText:'80000'}).expect(303);
  await guest().get('/san-pham/hang-kiem-thu').expect(200,/80\.000 đ/);
  await submit('noi-dung/'+id,{...fields,status:'PUBLISHED'}).expect(303);
  await submit('cau-hinh',{name:'Quang Sơn',menu:'PRODUCT',notifyEmail:'sale@example.test'}).expect(303);
  const visitor=clientAgent();
  const quote=await visitor.get('/lien-he?type=QUOTE&item='+id).expect(200);
  assert.match(quote.text,/OS-123/);
  assert.match(quote.text,/tư vấn và lập báo giá theo yêu cầu của tôi/);
  await submit('noi-dung',{...fields,title:'Bia kiểm thử',slug:'bia-kiem-thu',code:'TEST-BEER',status:'PUBLISHED'}).expect(303);
  await submit('noi-dung',{...fields,title:'Hàng chờ rà soát',slug:'hang-cho-ra-soat',code:'TEST-HOLD',
    status:'PUBLISHED',publicSaleRestricted:'yes'}).expect(303);
  const restricted=await db.content.findUniqueOrThrow({where:{slug:'bia-kiem-thu'}});
  for (const slug of ['bia-kiem-thu','hang-cho-ra-soat']) await guest().get('/san-pham/'+slug).expect(404);
  assert.doesNotMatch((await guest().get('/sitemap.xml').expect(200)).text,/bia-kiem-thu|hang-cho-ra-soat/);
  assert.deepEqual((await visitor.get('/mat-hang-bao-gia?q=TEST-').expect(200)).body,[]);
  await submit('noi-dung',{...fields,title:'Sản phẩm thứ hai',slug:'hang-thu-hai',code:'OS-200',status:'PUBLISHED'}).expect(303);
  const second=await db.content.findUniqueOrThrow({where:{slug:'hang-thu-hai'}});
  const search=await visitor.get('/mat-hang-bao-gia?q=os-200').expect(200);
  assert.deepEqual(search.body.map(item=>item.id),[second.id]);
  const quoteCatalog='/mat-hang-bao-gia/danh-sach';
  assert.match(quote.text,/data-quote-open aria-haspopup="dialog"/);
  assert.match(quote.text,/<dialog id="quote-product-dialog"/);
  assert.doesNotMatch(quote.text,/data-catalog=/);
  assert.match(quote.text,/data-quote-add/);
  assert.match(quote.text,/data-quote-category/);
  const quoteRows=(await visitor.get(quoteCatalog).query({group:cat.slug}).expect(200)).body;
  assert.equal(quoteRows.total,2);
  assert.deepEqual(quoteRows.items.map(item=>item.id).sort(),[id,second.id].sort());
  assert.equal(quoteRows.items.find(item=>item.id===id).imageSrc,'/media/'+coverId);
  await db.content.createMany({data:Array.from({length:26},(_,index)=>({kind:'PRODUCT',status:index===25?'DRAFT':'PUBLISHED',
    title:'Danh sách báo giá '+index,code:'BROWSE-'+index,slug:'quote-browse-'+index,summary:'',body:''})).concat({
    kind:'PRODUCT',status:'PUBLISHED',title:'Danh sách báo giá trang sau',code:'BROWSE-EXTRA',slug:'quote-browse-extra',summary:'',body:''})});
  const browseFirst=(await visitor.get(quoteCatalog).query({q:'BROWSE-'}).expect(200)).body;
  assert.equal(browseFirst.total,26);
  assert.equal(browseFirst.nextPage,2);
  assert.equal(browseFirst.items.length,25);
  const browseNext=(await visitor.get(quoteCatalog).query({q:'BROWSE-',page:'2'}).expect(200)).body;
  await guest().get('/san-pham?page=2&utm_source=test').expect(200)
    .expect(/rel="canonical" href="http:\/\/localhost:3000\/san-pham\?page=2"/)
    .expect(/href="\/san-pham"[^>]*>Trang trước/);
  await guest().get('/san-pham?page=200').expect(404);
  await guest().get('/san-pham?q=BROWSE-').expect(200).expect(/name="robots" content="noindex"/);
  await guest().get('/san-pham?group='+cat.slug).expect(200)
    .expect(new RegExp('rel="canonical" href="http://localhost:3000/san-pham\\?group='+cat.slug+'"'));
  assert.equal(browseNext.items.length,1);
  assert.equal(browseNext.nextPage,null);
  assert.ok(!browseFirst.items.some(item=>item.id===browseNext.items[0].id));
  await db.content.deleteMany({where:{slug:{startsWith:'quote-browse-'}}});
  const quoteFields=Object.fromEntries(['_csrf','submissionKey','source','interestId','policy','kind'].map(key=>[key,field(quote,key)]));
  const sendQuote=items=>visitor.post('/gui-yeu-cau').type('form').send({...quoteFields,name:'Khách kiểm thử',phone:'0912345678',
    email:'buyer@example.test',message:'',quoteItems:JSON.stringify(items),consent:'1'});
  const items=[{productId:id,quantity:2,unit:'THUNG'},{productId:second.id,quantity:3,unit:'THUNG'}];
  await sendQuote([{...items[0],quantity:1}]).expect(400);
  await sendQuote([{...items[0],unit:'LOC'}]).expect(400);
  await sendQuote([{productId:restricted.id,quantity:2,unit:'THUNG'}]).expect(400);
  await sendQuote(items).expect(201);
  await sendQuote(items).expect(201);
  assert.equal(await db.request.count(),1);
  const request=await db.request.findFirstOrThrow({include:{items:{orderBy:{position:'asc'}}}});
  assert.equal(request.interestId,id);
  assert.equal(request.interestCode,'OS-123');
  const consentHistory=await db.requestHistory.findFirstOrThrow({where:{requestId:request.id}});
  assert.equal(consentHistory.after.consent.policyVersion,quoteFields.policy);
  assert.match(consentHistory.after.consent.purpose,/lập báo giá/);
  await db.content.deleteMany({where:{slug:{in:['bia-kiem-thu','hang-cho-ra-soat']}}});
  assert.deepEqual(request.items.map(({sku,quantity,unit})=>[sku,quantity,unit]),[['OS-123',2,'THUNG'],['OS-200',3,'THUNG']]);
  const notice=await until(()=>db.notificationLog.findFirst({where:{requestId:request.id,kind:'INTAKE'}}),job=>job?.status==='SENT');
  assert.equal(notice.recipient,'sale@example.test');
  await submit('noi-dung/'+id,{...fields,status:'PUBLISHED',code:'OS-456'}).expect(303);
  assert.match((await root.get('/quan-tri/yeu-cau/'+request.id).expect(200)).text,/OS-123/);
  await submit('khach-hang/'+request.customerId,{name:'Khách kiểm thử',priceGroup:'RESELLER'}).expect(303);
  await submit('noi-dung/'+id,{...fields,status:'PUBLISHED',code:'OS-456',price_RESELLER:'15000'}).expect(303);
  const base='yeu-cau/'+request.id+'/bao-gia';
  assert.match((await root.get('/quan-tri/yeu-cau/'+request.id).expect(200)).text,/value="15000"/);
  const prices=Object.fromEntries(request.items.map((line,index)=>['price_'+line.id,index?'25000':'15000']));
  await submit(base,{...prices,note:'Báo giá kiểm thử tiếng Việt'}).expect(303);
  await submit(base,{...prices,['price_'+request.items[0].id]:'20000'}).expect(303);
  const versions=await db.quoteVersion.findMany({where:{requestId:request.id},orderBy:{version:'asc'}});
  assert.deepEqual(versions.map(version=>[version.version,+version.total,version.priceGroup]),[[1,105000,'RESELLER'],[2,115000,'RESELLER']]);
  assert.equal(versions[0].items[0].sku,'OS-123');
  const pdfPath='/quan-tri/'+base+'/1/pdf';
  const pdf=await root.get(pdfPath).buffer(true).parse((response,done)=>{
    const chunks=[];
    response.on('data',chunk=>chunks.push(chunk));
    response.on('end',()=>done(null,Buffer.concat(chunks)));
    response.on('error',done);
  }).expect('Content-Type',/application\/pdf/).expect(200);
  assert.equal(pdf.body.toString('ascii',0,5),'%PDF-');
  const sale=agent();
  const saleCsrf=await login(sale,await account(db,'SALE',admin));
  await sale.post('/api/v1/media').set('X-CSRF-Token',saleCsrf).attach('image',pixel,'forbidden.png').expect(403);
  await sale.get(pdfPath).expect(404);
  const sendPath=base+'/1/gui-email';
  await sale.post('/quan-tri/'+sendPath).type('form').send({_csrf:saleCsrf}).expect(404);
  await root.get('/quan-tri/'+base+'/1').expect(200,/Gửi báo giá qua email/);
  assert.equal(quoteEmails.length,0);
  await submit(sendPath,{}).expect(303);
  await root.get('/quan-tri/'+base+'/1').expect(200,/Gửi lại báo giá/);
  assert.equal((await db.request.findUniqueOrThrow({where:{id:request.id}})).status,'NEW');
  rejectQuote=false;
  await Promise.all([submit(sendPath,{}).expect(303),submit(sendPath,{}).expect(303)]);
  await root.get('/quan-tri/'+base+'/1').expect(200,/Đã gửi báo giá đến/);
  assert.equal((await db.request.findUniqueOrThrow({where:{id:request.id}})).status,'QUOTED');
  const sentQuote=await db.notificationLog.findUniqueOrThrow({where:{quoteId:versions[0].id}});
  assert.equal(sentQuote.attempts,2);
  assert.equal(await db.requestHistory.count({where:{requestId:request.id,action:'QUOTE_EMAIL'}}),1);
  assert.equal(quoteEmails.length,2);
  const mail=quoteEmails[1];
  assert.equal(mail.to,'buyer@example.test');
  assert.match(mail.subject,/Phiên bản 1/);
  assert.match(mail.text,/105\.000/);
  assert.match(mail.html,/Tổng cộng[\s\S]*105\.000/);
  assert.match(mail.html,/Tạo yêu cầu mới từ báo giá/);
  assert.match(mail.text,new RegExp(versions[0].reorderToken));
  assert.equal(mail.attachments[0].content.toString('ascii',0,5),'%PDF-');
  assert.match(mail.attachments[0].filename,/-v1\.pdf$/);
  const reorder=await visitor.get('/lien-he?bao-gia='+versions[0].reorderToken).expect(200);
  assert.match(reorder.text,/OS-456/);
  assert.match(reorder.text,/OS-200/);
  assert.doesNotMatch(reorder.text,/105000|25000|Báo giá kiểm thử tiếng Việt/);
  await db.inventorySku.create({data:{code:'OS-456',name:'Hàng đổi quy cách',baseUnit:'LOC',contentId:id,
    units:{create:[{unit:'LOC',factor:1},{unit:'THUNG',factor:6}]}}});
  await db.content.update({where:{id},data:{orderUnit:'LOC',minOrderQty:15,groupPrices:{RESELLER:4000}}});
  const currentReorder=await reorderProducts(db,versions[0].reorderToken);
  const converted=currentReorder.items.find(item=>item.id===id);
  assert.deepEqual([converted.unit,converted.quantity],['LOC',15]);
  assert.ok(converted.changes.includes('Cần xác nhận lại giá hiện hành'));
  assert.ok(!Object.hasOwn(converted,'publicPriceText')&&!Object.hasOwn(converted,'groupPrices'));
  assert.equal((await reorderProducts(db,versions[0].reorderToken,true)).items.find(item=>item.id===id).publicPriceText,'123456789 đồng');
  await db.inventorySku.update({where:{code:'OS-456'},data:{active:false}});
  assert.equal((await reorderProducts(db,versions[0].reorderToken)).unavailable,1);
  await guest().get('/media/'+coverId).expect(200);
  await guest().get('/san-pham?group='+cat.slug+'&q=ki%E1%BB%83m').expect(200);
  assert.match((await guest().get('/sitemap.xml').expect(200)).text,/hang-kiem-thu/);
  await submit('noi-dung',{...fields,status:'PUBLISHED',kind:'NEWS',categoryId:''}).expect(409);
  await submit('danh-muc/'+cat.id,{name:cat.name,kind:'PRODUCT',status:'HIDDEN',sortOrder:'0'}).expect(303);
  await submit('noi-dung/'+id,{...fields,status:'PUBLISHED',code:'OS-456'}).expect(400,/Danh mục đang ẩn/);
  await guest().get('/san-pham/hang-kiem-thu').expect(404);
  await guest().get('/media/'+coverId).expect(404);
  await submit('cau-hinh',{name:'Quang Sơn',menu:'PRODUCT,NEWS',showPrices:'1',
    pageSeo:JSON.stringify({'/lien-he':{title:'Tiêu đề liên hệ',description:'Mô tả trang liên hệ'}})}).expect(303);
  assert.match((await guest().get('/lien-he').expect(200)).text,/<title>Tiêu đề liên hệ<\/title>/);
  const news=await submit('noi-dung/muc/tin-tuc',{title:'Tin phân phối mới',slug:'tin-phan-phoi',status:'PUBLISHED',sortOrder:'0',
    summary:'Tóm tắt ở trang chủ',body:'Toàn văn ở trang bài viết'}).expect(303);
  const partner=await submit('noi-dung/muc/doi-tac',{title:'Đối tác mới',slug:'doi-tac-moi',status:'PUBLISHED',sortOrder:'0',
    summary:'Tóm tắt đối tác',link:'https://example.test'}).expect(303);
  await guest().get('/').expect(200).expect(/data-content-shelf="news"/).expect(/data-content-shelf="partner"/)
    .expect(({text})=>assert.doesNotMatch(text,/Toàn văn ở trang bài viết/));
  await guest().get('/tin-tuc').expect(200,/story-feature/);
  await guest().get('/tin-tuc/tin-phan-phoi').expect(200,/Toàn văn ở trang bài viết/);
  await guest().get('/doi-tac').expect(200,/partner-shelf/);
  await guest().get('/doi-tac/doi-tac-moi').expect(200,/Website đối tác/);
  for (const item of [news,partner]) {
    const path=item.headers.location.split('?')[0];
    await submit('noi-dung/'+path.split('/').at(-1)+'/xoa',{}).expect(303);
  }
  await submit('noi-dung/'+id+'/xoa',{}).expect(303);
  await submit('noi-dung/'+second.id+'/xoa',{}).expect(303);
  await submit('thu-vien/'+coverId+'/xoa',{}).expect(303);
  await submit('thu-vien/'+galleryImage.id+'/xoa',{}).expect(303);
  await submit('thu-vien/'+secondView.id+'/xoa',{}).expect(303);
  await submit('thu-vien/'+logoImage.id+'/xoa',{}).expect(303);
  await submit('danh-muc/'+cat.id+'/xoa',{}).expect(303);
  assert.equal(await db.content.count(),0);
});
