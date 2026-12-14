import ExcelJS from 'exceljs';
import JSZip from 'jszip';
import unzipper from 'unzipper';
import { catalogCode,conversionFactor } from '../utils/catalog-input.js';
import { HttpError } from '../utils/http-error.js';
import { orderUnits } from '../utils/order-units.js';
import { priceGroups,unitPrice } from '../utils/pricing.js';
import { uuid } from '../utils/validation.js';
import { slugify } from '../utils/slug.js';

export const importRowLimit=1000;
export const importFileLimit=2_000_000;
const expandedLimit=12_000_000;
const sheetName='Sản phẩm';
const originalColumns={sku:'Mã/SKU',name:'Tên sản phẩm',categoryCode:'Mã danh mục',categoryName:'Tên danh mục',
  baseUnit:'Đơn vị cơ sở',packUnit:'Đơn vị đóng gói',factor:'Số đơn vị cơ sở',barcode:'Mã vạch/Barcode',
  brand:'Thương hiệu',supplier:'Nhà cung cấp',imageReference:'URL ảnh'};
export const productContentColumns={orderUnit:'Đơn vị bán',minOrderQty:'Số lượng tối thiểu',
  summary:'Mô tả ngắn',body:'Mô tả chi tiết',specs:'Quy cách / thông số',deliveryArea:'Khu vực giao hàng',
  originCountry:'Xuất xứ theo nhãn',responsibleEntity:'Đơn vị chịu trách nhiệm theo nhãn',
  priceText:'Giá công khai',slug:'Slug',metaTitle:'Tiêu đề SEO',metaDesc:'Mô tả SEO',tags:'Thẻ từ khóa',
  sortOrder:'Thứ tự',status:'Trạng thái website',publicSaleRestricted:'Hạn chế công khai',
  coverId:'Mã ảnh đại diện',gallery:'Mã ảnh chi tiết'};
export const groupPriceColumns=Object.fromEntries(Object.entries(priceGroups).map(([key,label])=>['price_'+key,'Giá '+label.toLowerCase()+' (đ)']));
export const columns={...originalColumns,...productContentColumns,...groupPriceColumns,
  baseCost:'Giá vốn theo đơn vị cơ sở',active:'Trạng thái SKU',openingQuantity:'Số lượng tồn đầu kỳ',
  warehouseCode:'Mã kho',branchCode:'Mã chi nhánh',contentId:'Mã sản phẩm gốc',unitHint:'Đơn vị tính'};
const legacyColumns={sku:columns.sku,name:columns.name,categoryName:'Nhóm hàng',barcode:columns.barcode,
  brand:'brand',supplier:'ncc',imageReference:'Ảnh sản phẩm',unitHint:columns.unitHint};
const normalized=value=>value.normalize('NFC').trim().replace(/\s+/gu,' ');
const trim=value=>value.normalize('NFC').trim();
const identifiers=new Set(['sku','categoryCode','barcode','warehouseCode','branchCode']);
const unitByLabel=new Map(Object.entries(orderUnits).flatMap(([code,label])=>[[code.toLowerCase(),code],[label,code]]));
const unitCode=value=>unitByLabel.get(value.toLowerCase());
const limits={name:180,categoryName:120,barcode:120,brand:180,supplier:180,imageReference:650,unitHint:100,
  summary:500,body:24000,specs:2000,deliveryArea:500,originCountry:120,responsibleEntity:250,
  priceText:100,slug:160,metaTitle:180,metaDesc:320,tags:320};
const literalText=new Set(['summary','body','specs','deliveryArea','metaDesc']);
const booleanLabels={publicSaleRestricted:new Map([['có',true],['không',false],['1',true],['0',false]]),
  active:new Map([['đang bán',true],['ngừng bán',false],['1',true],['0',false]])};
const statusLabels=new Map([['nháp','DRAFT'],['xuất bản','PUBLISHED'],['ẩn','HIDDEN'],
  ['draft','DRAFT'],['published','PUBLISHED'],['hidden','HIDDEN']]);
const templateNotes={
  sku:'Bắt buộc. Ô đã đặt kiểu Văn bản để giữ số 0 đầu.',
  name:'Bắt buộc khi tạo sản phẩm mới. Các thuộc tính bỏ trống giữ giá trị hiện có khi cập nhật.',
  categoryCode:'Khi tạo danh mục mới, điền cả mã và tên. Với danh mục có sẵn, nhập mã hoặc ghép ở bản xem trước.',
  baseUnit:'Ví dụ chai, lốc, thùng, bao, hộp, gói, cái, kg.',
  packUnit:'Nếu một SKU có nhiều quy cách, lặp SKU ở dòng khác và điền cặp đơn vị đóng gói, hệ số.',
  factor:'Ví dụ một lốc bằng 6 chai thì nhập 6.',
  orderUnit:'Chọn đơn vị cơ sở hoặc một quy cách đã khai báo cho SKU.',
  status:'Nháp, Xuất bản hoặc Ẩn. Ô trống áp dụng lựa chọn xuất bản của đợt nhập.',
  baseCost:'Nhập số theo đơn vị cơ sở của SKU. Không thay đổi giá vốn đã ghi trên chứng từ cũ.',
  active:'Đang bán hoặc Ngừng bán.',
  publicSaleRestricted:'Có hoặc Không.',
  coverId:'Dùng mã UUID của ảnh đã có trong Thư viện ảnh hoặc để trống và dùng cột URL ảnh.',
  gallery:'Tối đa 12 mã UUID từ Thư viện ảnh, ngăn cách bằng dấu phẩy hoặc xuống dòng.',
  openingQuantity:'Nhập số lượng theo đơn vị cơ sở cùng mã kho. Chỉ ghi lần đầu cho từng SKU ở từng kho.',
  warehouseCode:'Dùng mã kho có sẵn trong Thiết lập vận hành. Nếu mã kho bị trùng, điền thêm mã chi nhánh.',
  branchCode:'Dùng mã chi nhánh có sẵn khi cần phân biệt các kho trùng mã.',
  contentId:'Giữ nguyên mã sản phẩm gốc và SKU đã có. Bạn có thể điền SKU vào ô còn trống.'
};

async function buildCatalogWorkbook(rows,isExport) {
  const workbook=new ExcelJS.Workbook();
  const sheet=workbook.addWorksheet(sheetName,{views:[{state:'frozen',xSplit:2,ySplit:1}]});
  const excluded=isExport?['unitHint','openingQuantity','warehouseCode','branchCode']:['unitHint','contentId'];
  sheet.columns=Object.entries(columns).filter(([key])=>!excluded.includes(key)).map(([key,header])=>({
    key,header,width:Math.max(18,Math.min(36,header.length+5)),
    ...(identifiers.has(key)?{style:{numFmt:'@'}}:{})
  }));
  const header=sheet.getRow(1);
  header.height=32;
  header.eachCell((cell,index)=>{
    cell.fill={type:'pattern',pattern:'solid',fgColor:{argb:'FF205941'}};
    cell.font={name:'Arial',size:10,bold:true,color:{argb:'FFFFFFFF'}};
    cell.alignment={vertical:'middle',wrapText:true};
    const key=sheet.getColumn(index).key;
    const note=templateNotes[key];
    if (note) cell.note=note;
  });
  sheet.addRows(rows);
  if (rows.length) sheet.autoFilter={from:{row:1,column:1},to:{row:rows.length+1,column:sheet.columnCount}};
  return Buffer.from(await workbook.xlsx.writeBuffer());
}

export function buildCatalogTemplate() {
  return buildCatalogWorkbook([],false);
}

export function buildCatalogExport(rows) {
  return buildCatalogWorkbook(rows,true);
}

export function rowIssue(row,sku,column,message,sheet=sheetName) {
  return {sheet,row,sku,column,message};
}

async function verifiedWorkbook(bytes) {
  const archive=await unzipper.Open.buffer(bytes);
  if (archive.files.length>160||archive.files.reduce((sum,file)=>sum+file.uncompressedSize,0)>expandedLimit) {
    throw new HttpError(413,'Nội dung Excel sau giải nén vượt giới hạn.');
  }
  const safe=new JSZip();
  let expanded=0;
  const seen=new Set();
  for (const entry of archive.files) {
    const name=entry.path;
    if (entry.type==='Directory') continue;
    if (!/^(?:\[Content_Types\]\.xml|(?:_rels|xl|docProps)\/[\w./\[\]-]+)$/i.test(name)||name.split('/').includes('..')||seen.has(name)) {
      throw new HttpError(400,'Cấu trúc tệp Excel không hợp lệ.');
    }
    if (!/\.(xml|rels)$/i.test(name)) continue;
    seen.add(name);
    const chunks=[];
    for await (const chunk of entry.stream()) {
      expanded+=chunk.length;
      if (expanded>expandedLimit) throw new HttpError(413,'Nội dung Excel sau giải nén vượt giới hạn.');
      chunks.push(chunk);
    }
    let xml=Buffer.concat(chunks).toString('utf8');
    if (/<!DOCTYPE|<!ENTITY/i.test(xml)) throw new HttpError(400,'XML trong tệp Excel không hợp lệ.');
    // Spreadsheet editors may save notes in paths that ExcelJS cannot resolve. Notes are not import data.
    if (/^xl\/worksheets\/_rels\/[^/]+\.xml\.rels$/i.test(name)) {
      xml=xml.replace(/<(?:[\w.-]+:)?Relationship\b[^>]*\/>/g,relationship=>
        /\bType\s*=\s*(["'])http:\/\/schemas\.openxmlformats\.org\/officeDocument\/2006\/relationships\/(?:comments|vmlDrawing)\1/.test(relationship)
          ?'':relationship);
    }
    // ExcelJS expects unprefixed SpreadsheetML elements. The supplied template uses x: prefixes.
    if (name.startsWith('xl/')&&!name.endsWith('.rels')) {
      xml=xml.replace(/xmlns:x=(["'])http:\/\/schemas\.openxmlformats\.org\/spreadsheetml\/2006\/main\1/g,
        'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"').replace(/<(\/?)(?:x:)(?=[a-z])/gi,'<$1');
    }
    safe.file(name,xml);
  }
  const workbook=new ExcelJS.Workbook();
  await workbook.xlsx.load(await safe.generateAsync({type:'nodebuffer'}));
  return workbook;
}

function readCell(cell,key) {
  let value=cell.value;
  if (value==null||value==='') return '';
  if (value&&typeof value==='object'&&Array.isArray(value.richText)) value=value.richText.map(run=>run.text).join('');
  else if (key==='imageReference'&&value&&typeof value.hyperlink==='string') value=value.hyperlink;
  if (typeof value==='number'&&identifiers.has(key)) {
    if (Number.isSafeInteger(value)&&value>=0&&value<1e15&&/^0{2,120}$/.test(cell.numFmt??'')) {
      return String(value).padStart(cell.numFmt.length,'0');
    }
    throw new Error('Định dạng ô thành Văn bản và nhập lại mã gốc để giữ số 0 đầu.');
  }
  if ((['factor','minOrderQty','sortOrder','priceText','baseCost','active','publicSaleRestricted','openingQuantity'].includes(key)||
      Object.hasOwn(groupPriceColumns,key))&&typeof value==='number') value=String(value);
  if (typeof value!=='string') throw new Error('Nhập giá trị trực tiếp trong ô, dùng chữ hoặc số theo cột.');
  return identifiers.has(key)||literalText.has(key)||key==='imageReference'?trim(value):normalized(value);
}

function validateCell(key,value) {
  if (['sku','categoryCode'].includes(key)) {
    const parsed=catalogCode(80).safeParse(value);
    if (!parsed.success) throw new Error('Dùng tối đa 80 ký tự chữ, số hoặc . _ / - và bắt đầu bằng chữ hoặc số.');
    return parsed.data;
  }
  if (key==='warehouseCode'||key==='branchCode') {
    if (value.length>30) throw new Error('Nhập mã tối đa 30 ký tự theo Thiết lập vận hành.');
    return value.toUpperCase();
  }
  if (key==='openingQuantity') {
    const quantity=value.replace(',','.');
    if (!/^\d{1,12}(\.\d{1,3})?$/.test(quantity)||Number(quantity)<=0) {
      throw new Error('Nhập số lượng lớn hơn 0 với tối đa 3 số lẻ hoặc để trống.');
    }
    return quantity;
  }
  if (['packUnit','baseUnit','orderUnit'].includes(key)) {
    const unit=unitCode(value);
    if (!unit) throw new Error('Chọn đơn vị hỗ trợ như chai, lốc, thùng, bao, hộp, gói, cái hoặc kg.');
    return unit;
  }
  if (key==='factor') {
    if (!conversionFactor.safeParse(value).success) throw new Error('Nhập hệ số lớn hơn 0, tối đa 9 chữ số nguyên và 3 chữ số lẻ.');
    return value;
  }
  if (key==='sortOrder'||key==='minOrderQty') {
    const [min,max]=key==='sortOrder'?[-99999,99999]:[1,2147483647];
    const number=Number(value);
    if (!/^-?\d+$/.test(value)||number<min||number>max) throw new Error('Nhập số nguyên từ '+min+' đến '+max+'.');
    return number;
  }
  if (key==='baseCost') {
    const cost=value.replace(',','.');
    if (!/^\d{1,14}(\.\d{1,2})?$/.test(cost)) throw new Error('Nhập giá vốn không âm với tối đa 2 số lẻ.');
    return cost;
  }
  if (Object.hasOwn(groupPriceColumns,key)) {
    const parsed=unitPrice.safeParse(value);
    if (!parsed.success) throw new Error('Nhập số tiền nguyên từ 0 đến 100000000.');
    return parsed.data;
  }
  if (key==='status') {
    const status=statusLabels.get(value.toLowerCase());
    if (!status) throw new Error('Nhập Nháp, Xuất bản hoặc Ẩn.');
    return status;
  }
  if (Object.hasOwn(booleanLabels,key)) {
    const result=booleanLabels[key].get(value.toLowerCase());
    if (result===undefined) throw new Error('Nhập '+(key==='active'?'Đang bán hoặc Ngừng bán.':'Có hoặc Không.'));
    return result;
  }
  if (key==='contentId') {
    if (!uuid.safeParse(value).success) throw new Error('Giữ nguyên mã sản phẩm gốc từ file xuất.');
    return value.toLowerCase();
  }
  if (key==='coverId'||key==='gallery') {
    const ids=[...new Set(value.toLowerCase().split(/[\s,;]+/))];
    if (ids.length>(key==='coverId'?1:12)||ids.some(id=>!uuid.safeParse(id).success)) {
      throw new Error('Nhập '+(key==='coverId'?'một mã ảnh':'tối đa 12 mã ảnh')+' hợp lệ từ Thư viện ảnh.');
    }
    return ids.join(',');
  }
  if (key==='slug' && (!slugify(value)||value.length>160)) throw new Error('Nhập đường dẫn hợp lệ, tối đa 160 ký tự.');
  if (key==='slug') return slugify(value);
  if (value.length>(limits[key]??180)||(key==='name'||key==='categoryName')&&value.length<2) {
    throw new Error('Kiểm tra độ dài của giá trị trong cột này.');
  }
  if (key==='imageReference') {
    let url;
    try { url=new URL(value); } catch { throw new Error('Nhập URL ảnh HTTP hoặc HTTPS hợp lệ.'); }
    if (!['http:','https:'].includes(url.protocol)||url.username||url.password) throw new Error('Nhập URL ảnh HTTP hoặc HTTPS hợp lệ.');
  }
  return value;
}

export async function readCatalogWorkbook(bytes) {
  if (!Buffer.isBuffer(bytes)||!bytes.length||bytes.length>importFileLimit) throw new HttpError(400,'Chọn tệp .xlsx tối đa 2 MB.');
  let workbook;
  try { workbook=await verifiedWorkbook(bytes); }
  catch (error) {
    if (error instanceof HttpError) throw error;
    throw new HttpError(400,'Không đọc được tệp Excel. Hãy lưu lại dưới dạng .xlsx.');
  }
  const sheet=workbook.getWorksheet(sheetName);
  if (!sheet||workbook.worksheets.length!==1) throw new HttpError(400,'Tệp cần có đúng một sheet tên Sản phẩm.');
  if (sheet.rowCount>importRowLimit+1||sheet.columnCount>100) throw new HttpError(413,'Tệp vượt giới hạn 1.000 dòng dữ liệu hoặc 100 cột.');
  const headers=new Map();
  const issues=[];
  sheet.getRow(1).eachCell((cell,index)=>{
    const label=cell.text.trim().normalize('NFC');
    if (!label) return;
    if (headers.has(label)) issues.push(rowIssue(1,'',label,'Xóa tiêu đề cột bị lặp.'));
    else headers.set(label,index);
  });
  const legacy=headers.has('Nhóm hàng')&&headers.has(columns.unitHint)&&!headers.has(columns.categoryCode);
  const mapping=legacy?legacyColumns:Object.fromEntries(Object.entries(columns).filter(([key])=>key!=='unitHint'));
  for (const title of Object.values(mapping)) {
    if (legacy&&['Ảnh sản phẩm','brand','ncc',columns.barcode].includes(title)) continue;
    if (!legacy&&!Object.values(originalColumns).includes(title)) continue;
    if (!headers.has(title)) issues.push(rowIssue(1,'',title,'Bổ sung tiêu đề cột theo mẫu.'));
  }
  const recognized=Object.values(mapping).filter(title=>headers.has(title));
  const ignored=[...headers.keys()].filter(title=>!recognized.includes(title));
  const rows=[];
  for (let number=2;number<=sheet.rowCount;number++) {
    const row=sheet.getRow(number);
    if (!row.hasValues||!row.values.some(value=>value!=null&&(typeof value!=='string'||value.trim()))) continue;
    const parsed={row:number,values:{}};
    for (const [key,title] of Object.entries(mapping)) {
      if (!headers.has(title)) continue;
      try {
        const value=readCell(row.getCell(headers.get(title)),key);
        if (value) parsed.values[key]=validateCell(key,value);
      } catch (error) { issues.push(rowIssue(number,parsed.values.sku??'',title,error.message)); }
    }
    if (!parsed.values.sku&&!parsed.values.contentId&&!issues.some(issue=>issue.row===number&&issue.column===columns.sku)) {
      issues.push(rowIssue(number,'',columns.sku,'Nhập SKU để ghép sản phẩm.'));
    }
    rows.push(parsed);
  }
  return {format:legacy?(headers.has('Ảnh sản phẩm')?'legacy-products':'legacy-stock'):'official',rows,issues,recognized,ignored};
}
