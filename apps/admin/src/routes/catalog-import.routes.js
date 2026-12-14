import { createHash,randomUUID } from 'node:crypto';
import { Router } from 'express';
import multer from 'multer';
import { authenticate } from '../../../../shared/middleware/authenticate.js';
import { adminOnly } from '../../../../shared/middleware/authorize.js';
import { verifyCsrf } from '../../../../shared/middleware/csrf.js';
import { limitByIp } from '../../../../shared/middleware/rate-limit.js';
import { exportCatalogRows,importCatalog,previewCatalog,readCatalogMapping } from '../../../../shared/services/catalog-import.service.js';
import { buildCatalogExport,buildCatalogTemplate,columns,importFileLimit,readCatalogWorkbook } from '../../../../shared/services/catalog-workbook.js';
import { HttpError } from '../../../../shared/utils/http-error.js';

const path='/danh-muc/nhap-excel';
const root='/quan-tri'+path;
const form='admin/cms/catalog-import';
const pageTitle='Nhập danh mục và sản phẩm từ Excel';
const templateName='Mau-import-san-pham-Quang-Son-1-sheet.xlsx';
const upload=multer({storage:multer.memoryStorage(),
  limits:{fileSize:importFileLimit,files:1,fields:1,parts:3}}).single('workbook');
const manage=[authenticate,adminOnly];
const expiry=25*60_000;

export const catalogImportRoutes=Router();

function workbookUpload(req,res,next) {
  upload(req,res,error=>{
    if (error) return next(new HttpError(error.code==='LIMIT_FILE_SIZE'?413:400,'Chọn một tệp Excel .xlsx tối đa 2 MB.'));
    return next();
  });
}

function currentPreview(req,token) {
  const state=req.session.catalogPreview;
  if (!state||state.ownerId!==req.actor.id||state.token!==token||state.expiresAt<=Date.now()) {
    throw new HttpError(409,'Bản xem trước đã hết hạn hoặc được thay thế. Hãy tải lại tệp Excel.');
  }
  return state;
}

async function renderPreview(req,res,file,filename,mapping,notice,status=200) {
  const plan=await previewCatalog(req.app.locals.db,req.actor,file,mapping);
  const token=randomUUID();
  req.session.catalogPreview={token,ownerId:req.actor.id,expiresAt:Date.now()+expiry,filename,file,
    mapping:plan.mapping,digest:plan.digest,issues:plan.issues};
  return res.status(status).render(form,{pageTitle,root,filename,file,plan,token,notice,result:null,columns});
}

function csvField(value) {
  let cell=String(value??'');
  if (/^[\s]*[=+\-@]|^[\t\r\n]/u.test(cell)) cell="'"+cell;
  return '"'+cell.replaceAll('"','""')+'"';
}

catalogImportRoutes.get(path,manage,async(req,res)=>{
  const result=req.session.catalogImportResult??null;
  delete req.session.catalogImportResult;
  const state=req.session.catalogPreview;
  if (!result&&state?.ownerId===req.actor.id&&state.expiresAt>Date.now()) {
    return renderPreview(req,res,state.file,state.filename,state.mapping);
  }
  if (state&&state.expiresAt<=Date.now()) delete req.session.catalogPreview;
  return res.render(form,{pageTitle,root,result,plan:null,notice:null});
});
catalogImportRoutes.get(path+'/mau',manage,async(_req,res)=>{
  const workbook=await buildCatalogTemplate();
  return res.attachment(templateName).type('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet').send(workbook);
});
catalogImportRoutes.get(path+'/xuat-chi-tiet',manage,async(req,res)=>{
  const rows=await exportCatalogRows(req.app.locals.db,req.actor);
  const workbook=await buildCatalogExport(rows);
  return res.set('Cache-Control','private, no-store').attachment('Chi-tiet-san-pham-Quang-Son.xlsx')
    .type('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet').send(workbook);
});
catalogImportRoutes.post(path+'/xem-truoc',manage,limitByIp('catalog-import',20,600),workbookUpload,verifyCsrf,async(req,res)=>{
  if (!req.file||!req.file.originalname.toLowerCase().endsWith('.xlsx')) throw new HttpError(400,'Chọn một tệp có đuôi .xlsx.');
  const file=await readCatalogWorkbook(req.file.buffer);
  file.sourceHash=createHash('sha256').update(req.file.buffer).digest('hex');
  return renderPreview(req,res,file,req.file.originalname);
});
catalogImportRoutes.post(path+'/chon',manage,verifyCsrf,async(req,res)=>{
  const state=currentPreview(req,req.body.token);
  return renderPreview(req,res,state.file,state.filename,readCatalogMapping(req.body.mapping));
});
catalogImportRoutes.get(path+'/loi/:token',manage,(req,res)=>{
  const {issues}=currentPreview(req,req.params.token);
  const rows=[['Sheet','Dòng Excel','SKU','Cột','Cách sửa'],...issues.map(issue=>[
    issue.sheet,issue.row,issue.sku,issue.column,issue.message])];
  return res.attachment('loi-nhap-danh-muc.csv').type('text/csv; charset=utf-8')
    .send('\uFEFF'+rows.map(row=>row.map(csvField).join(',')).join('\r\n'));
});
catalogImportRoutes.post(path+'/xac-nhan',manage,verifyCsrf,async(req,res)=>{
  const state=currentPreview(req,req.body.token);
  try {
    req.session.catalogImportResult=await importCatalog(req.app.locals.db,req.actor,state.file,state.mapping,state.digest,
      req.body.acceptMismatches==='1',req.body.publish!=='0');
  } catch (error) {
    if (error.status===409||['P2002','P2003','P2034'].includes(error.code)) {
      return renderPreview(req,res,state.file,state.filename,state.mapping,
        'Dữ liệu liên quan vừa thay đổi. Hãy kiểm tra bản xem trước mới trước khi xác nhận.',409);
    }
    throw error;
  }
  delete req.session.catalogPreview;
  return res.redirect(303,root);
});
