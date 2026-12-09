import { deleteCategory,getCategories,publications,saveCategory } from '../../../../shared/services/categories.service.js';
import { contentKinds } from '../../../../shared/services/settings.service.js';
import { parse,uuid } from '../../../../shared/utils/validation.js';
import { missing } from '../../../../shared/utils/http-error.js';

export async function categories(req,res) {
  const items=await getCategories(req.app.locals.db);
  const edit=req.query.edit?items.find(item=>item.id===parse(uuid,req.query.edit)):null;
  if (req.query.edit&&!edit) throw missing();
  return res.render('admin/cms/categories',{pageTitle:'Danh mục',items,edit,contentKinds,publications});
}
export async function storeCategory(req,res) {
  await saveCategory(req.app.locals.db,req.actor,req.params.id,req.body);
  return res.redirect(303,'/quan-tri/danh-muc?saved=1');
}
export async function removeCategory(req,res) {
  await deleteCategory(req.app.locals.db,req.actor,req.params.id);
  return res.redirect(303,'/quan-tri/danh-muc?saved=1');
}
