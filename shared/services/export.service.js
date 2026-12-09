import ExcelJS from 'exceljs';
import { audit } from './audit.service.js';
import { formatDate } from '../utils/dates.js';
import { forbidden } from '../utils/http-error.js';
import { requestFilter } from '../utils/request-filters.js';
import { requestKinds,statuses } from '../utils/request-status.js';
import { requestOrder } from './requests.service.js';

export async function exportRequests(db,actor,filter,stream) {
  if (actor.roleCode!=='ADMIN') throw forbidden();
  const where=requestFilter(actor,filter);
  await audit(db,actor,'EXPORT_REQUESTS','xlsx',{status:filter.status||null,from:filter.from||null,to:filter.to||null});
  const book=new ExcelJS.stream.xlsx.WorkbookWriter({stream,useStyles:true});
  const sheet=book.addWorksheet('Yêu cầu');
  sheet.columns=[
    {header:'Mã yêu cầu',width:43},{header:'Mã khách',width:43},{header:'Họ tên',width:25},
    {header:'Điện thoại',width:18},{header:'Email',width:32},{header:'Loại',width:18},
    {header:'Quan tâm',width:26},{header:'Trạng thái',width:27},{header:'Sale phụ trách',width:24},
    {header:'Tiếp nhận (giờ Việt Nam)',width:27},{header:'Nguồn',width:33}
  ];
  sheet.getRow(1).font={bold:true};
  sheet.getRow(1).commit();
  let cursor=null;
  const size=250;
  do {
    const window=cursor?{OR:[{createdAt:{lt:cursor.createdAt}},{createdAt:cursor.createdAt,id:{lt:cursor.id}}]}:{};
    const rows=await db.request.findMany({
      where:{AND:[where,window]},take:size,orderBy:requestOrder,
      select:{id:true,createdAt:true,contactName:true,contactEmail:true,kind:true,status:true,interestName:true,source:true,
        owner:{select:{name:true}},customer:{select:{id:true,phone:true,email:true}}}
    });
    for (const row of rows) {
      sheet.addRow(['YC-'+row.id,'KH-'+row.customer.id,row.contactName,row.customer.phone,row.contactEmail||row.customer.email||'',
        requestKinds[row.kind],row.interestName||'',statuses[row.status],row.owner?.name||'',formatDate(row.createdAt),row.source]).commit();
    }
    cursor=rows.length===size?rows.at(-1):null;
  } while (cursor);
  sheet.commit();
  await book.commit();
}
