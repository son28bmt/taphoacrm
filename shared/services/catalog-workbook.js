import ExcelJS from 'exceljs';
import JSZip from 'jszip';
import unzipper from 'unzipper';
import { catalogCode,conversionFactor } from '../utils/catalog-input.js';
import { HttpError } from '../utils/http-error.js';
import { orderUnits } from '../utils/order-units.js';

export const importRowLimit=1000;
export const importFileLimit=2_000_000;
const expandedLimit=12_000_000;
const sheetName='Sản phẩm';
export const columns={sku:'Mã/SKU',name:'Tên sản phẩm',categoryCode:'Mã danh mục',categoryName:'Tên danh mục',
  baseUnit:'Đơn vị cơ sở',packUnit:'Đơn vị đóng gói',factor:'Số đơn vị cơ sở',barcode:'Mã vạch/Barcode',
  brand:'Thương hiệu',supplier:'Nhà cung cấp',imageReference:'URL ảnh',unitHint:'Đơn vị tính'};
const legacyColumns={sku:columns.sku,name:columns.name,categoryName:'Nhóm hàng',barcode:columns.barcode,
  brand:'brand',supplier:'ncc',imageReference:'Ảnh sản phẩm',unitHint:columns.unitHint};
const normalized=value=>value.normalize('NFC').trim().replace(/\s+/gu,' ');
const trim=value=>value.normalize('NFC').trim();
const identifiers=new Set(['sku','categoryCode','barcode']);
const unitByLabel=new Map(Object.entries(orderUnits).flatMap(([code,label])=>[[code.toLowerCase(),code],[label,code]]));
const unitCode=value=>unitByLabel.get(value.toLowerCase());
const limits={name:180,categoryName:120,barcode:120,brand:180,supplier:180,imageReference:650,unitHint:100};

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
  if (key==='factor'&&typeof value==='number') value=String(value);
  if (typeof value!=='string') throw new Error('Nhập giá trị trực tiếp trong ô, dùng chữ hoặc số theo cột.');
  return identifiers.has(key)||key==='imageReference'?trim(value):normalized(value);
}

function validateCell(key,value) {
  if (['sku','categoryCode'].includes(key)) {
    const parsed=catalogCode(80).safeParse(value);
    if (!parsed.success) throw new Error('Dùng tối đa 80 ký tự chữ, số hoặc . _ / - và bắt đầu bằng chữ hoặc số.');
    return parsed.data;
  }
  if (['packUnit','baseUnit'].includes(key)) {
    const unit=unitCode(value);
    if (!unit) throw new Error('Chọn đơn vị hỗ trợ như chai, lốc, thùng, bao, hộp, gói, cái hoặc kg.');
    return unit;
  }
  if (key==='factor') {
    if (!conversionFactor.safeParse(value).success) throw new Error('Nhập hệ số lớn hơn 0, tối đa 9 chữ số nguyên và 3 chữ số lẻ.');
    return value;
  }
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
    if (!parsed.values.sku&&!issues.some(issue=>issue.row===number&&issue.column===columns.sku)) {
      issues.push(rowIssue(number,'',columns.sku,'Nhập SKU để ghép sản phẩm.'));
    }
    rows.push(parsed);
  }
  return {format:legacy?(headers.has('Ảnh sản phẩm')?'legacy-products':'legacy-stock'):'official',rows,issues,recognized,ignored};
}
