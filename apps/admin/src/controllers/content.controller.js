import { contentKind,deleteContent,getContent,listContent,saveContent } from '../../../../shared/services/content.service.js';
import { getCategories,publications } from '../../../../shared/services/categories.service.js';
import { mediaChoices } from '../../../../shared/services/media.service.js';
import { links } from '../../../../shared/utils/pagination.js';
import { parse } from '../../../../shared/utils/validation.js';
import { missing } from '../../../../shared/utils/http-error.js';
import { contentSections,contentSectionPath } from '../content-sections.js';
import { productWorkspace,setSkuSaleStatus } from '../../../../shared/services/product-workspace.service.js';

function kindFromRoute(req) {
  if (!req.params.section) return parse(contentKind,req.query.kind||'PRODUCT');
  const kind=Object.keys(contentSections).find(key=>contentSections[key].slug===req.params.section);
  if (!kind) throw missing();
  return kind;
}

export async function contentList(req,res) {
  const {db}=req.app.locals;
  if (!req.params.section&&!req.query.kind) return res.render('admin/cms/content-home',{pageTitle:'Nội dung website'});
  const kind=kindFromRoute(req);
  const section=contentSections[kind],sectionPath=contentSectionPath(kind);
  if (kind==='PRODUCT') {
    const data=await productWorkspace(db,req.actor,req.query);
    return res.render('admin/cms/product-workspace',{pageTitle:'Quản lý sản phẩm',sectionPath,navPath:sectionPath,data,publications,
      pager:links(sectionPath,data.filter,data.page,data.hasNext)});
  }
  const rows=await listContent(db,kind,req.query);
  return res.render('admin/cms/content-list',{pageTitle:section.label,kind,section,sectionPath,navPath:sectionPath,publications,
    items:rows.items,pager:links(sectionPath,{},rows.page,rows.hasNext)});
}

export async function updateSkuSale(req,res) {
  await setSkuSaleStatus(req.app.locals.db,req.actor,req.params.id,req.body);
  const query=new URLSearchParams(Object.entries(req.query).filter(([,value])=>typeof value==='string'));
  query.set('saved','1');
  return res.redirect(303,contentSectionPath('PRODUCT')+'?'+query);
}

export async function contentForm(req,res) {
  const {db}=req.app.locals;
  const item=req.params.id?await getContent(db,req.params.id):{kind:kindFromRoute(req)};
  if (req.params.section&&item.kind!==kindFromRoute(req)) throw missing();
  const section=contentSections[item.kind],sectionPath=contentSectionPath(item.kind);
  const [categories,media]=await Promise.all([getCategories(db,{kind:item.kind}),mediaChoices(db)]);
  return res.render('admin/cms/content-form',{pageTitle:(item.id?'Sửa ':'Tạo ')+section.label.toLowerCase(),
    item,section,sectionPath,navPath:sectionPath,categories,media,publications});
}

export async function storeContent(req,res) {
  const input=req.params.section?{...req.body,kind:kindFromRoute(req)}:req.body;
  const item=await saveContent(req.app.locals.db,req.actor,req.params.id,input);
  return res.redirect(303,contentSectionPath(item.kind)+'/'+item.id+'?saved=1');
}
export async function removeContent(req,res) {
  const {db}=req.app.locals;
  const item=await getContent(db,req.params.id);
  await deleteContent(db,req.actor,item.id);
  return res.redirect(303,contentSectionPath(item.kind)+'?saved=1');
}
