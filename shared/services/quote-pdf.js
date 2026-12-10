import { fileURLToPath } from 'node:url';
import { PassThrough } from 'node:stream';
import PDFDocument from 'pdfkit';
import { formatDate } from '../utils/dates.js';
import { orderUnits } from '../utils/order-units.js';
import { formatVnd,priceGroups } from '../utils/pricing.js';

const font=fileURLToPath(new URL('../assets/fonts/NotoSans-Regular.ttf',import.meta.url));
const margin=44;
const columns=[204,75,108,120];
const width=columns.reduce((sum,column)=>sum+column,0);
const ink='#182923';
const green='#225d44';

export function writeQuotePdf(stream,quote,siteName,reorderUrl) {
  const doc=new PDFDocument({size:'A4',margin,info:{Title:'Báo giá - phiên bản '+quote.version,Author:siteName}});
  doc.pipe(stream);
  doc.on('error',error=>stream.destroy(error));
  doc.font(font);
  let page=0;
  let y=margin;

  function pageHeader() {
    page++;
    doc.fillColor(green).fontSize(11).text(siteName,margin,margin,{width});
    doc.fontSize(page===1?26:17).text('BÁO GIÁ - PHIÊN BẢN '+quote.version,{width});
    doc.fillColor(ink).fontSize(10).text('YC-'+quote.requestId,{width});
    if (page===1) {
      doc.moveDown(.55).text('Khách hàng: '+quote.customerName,{width});
      doc.text('Nhóm giá: '+priceGroups[quote.priceGroup]+'   |   Lập lúc: '+formatDate(quote.createdAt),{width});
      doc.text('Người lập: '+quote.sellerName,{width});
    }
    y=doc.y+18;
  }

  function cells(values,height,background,color) {
    doc.rect(margin,y,width,height).fill(background);
    doc.fillColor(color).fontSize(10);
    let x=margin;
    values.forEach((value,index)=>{
      doc.text(value,x+8,y+8,{width:columns[index]-16,align:index?'right':'left'});
      x+=columns[index];
    });
    y+=height;
  }

  function tableHeader() {
    cells(['Mặt hàng / SKU','SL / đơn vị','Đơn giá','Thành tiền'],32,green,'#ffffff');
  }

  pageHeader();
  tableHeader();
  quote.items.forEach((item,index)=>{
    const description=item.title+'\n'+item.sku;
    doc.fontSize(10);
    const rowHeight=Math.max(39,Math.ceil(doc.heightOfString(description,{width:columns[0]-16}))+16);
    if (y+rowHeight>doc.page.height-margin) {
      doc.addPage();
      pageHeader();
      tableHeader();
    }
    cells([description,item.quantity+' '+orderUnits[item.unit],formatVnd(item.unitPrice),
      formatVnd(item.quantity*item.unitPrice)],rowHeight,index%2?'#ffffff':'#f2f6f2',ink);
  });
  const note=quote.note?'Ghi chú: '+quote.note:'';
  doc.fontSize(10);
  const noteHeight=note?doc.heightOfString(note,{width}):0;
  if (y+noteHeight+90>doc.page.height-margin) {
    doc.addPage();
    pageHeader();
  }
  doc.fillColor(green).fontSize(14).text('Tổng cộng: '+formatVnd(quote.total),margin,y+14,{width,align:'right'});
  if (note) doc.moveDown(.6).fillColor(ink).fontSize(10).text(note,{width});
  doc.moveDown(.7).fillColor(green).fontSize(10).text('Tạo yêu cầu mới từ danh sách này',{width,link:reorderUrl,underline:true});
  doc.end();
}

export async function quotePdfBuffer(quote,siteName,reorderUrl) {
  const stream=new PassThrough();
  writeQuotePdf(stream,quote,siteName,reorderUrl);
  const chunks=[];
  for await (const chunk of stream) chunks.push(chunk);
  return Buffer.concat(chunks);
}
