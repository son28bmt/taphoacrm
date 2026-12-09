import { deleteMedia,getMedia,listMedia,saveMedia } from '../../../../shared/services/media.service.js';
import { links } from '../../../../shared/utils/pagination.js';
import { configureMediaStorage,mediaStorageSettings } from '../../../../shared/services/media-storage.service.js';
import { HttpError } from '../../../../shared/utils/http-error.js';

export async function media(req,res) {
  const rows=await listMedia(req.app.locals.db,req.query);
  return res.render('admin/cms/media',{pageTitle:'Thư viện ảnh',items:rows.items,
    pager:links('/quan-tri/thu-vien',req.query,rows.page,rows.hasNext)});
}
export async function upload(req,res) {
  await saveMedia(req.app.locals.db,req.actor,req.file,req.app.locals.config);
  return res.redirect(303,'/quan-tri/thu-vien?saved=1');
}

export async function uploadFromEditor(req,res) {
  const {id,name}=await saveMedia(req.app.locals.db,req.actor,req.file,req.app.locals.config);
  return res.status(201).json({id,name});
}
export async function removeMedia(req,res) {
  await deleteMedia(req.app.locals.db,req.actor,req.params.id,req.app.locals.config);
  return res.redirect(303,'/quan-tri/thu-vien?saved=1');
}
export async function image(req,res) {
  const row=await getMedia(req.app.locals.db,req.params.id,req.actor?.roleCode==='ADMIN',req.app.locals.config);
  return res.set('Cache-Control','private, no-cache').type(row.mime).send(Buffer.from(row.bytes));
}

export async function storageSettings(req,res,{error,tested}={}) {
  const {db,config}=req.app.locals;
  const storage=await mediaStorageSettings(db,config);
  return res.status(error?.status??200).render('admin/cms/media-storage',{pageTitle:'Kho lưu trữ ảnh',storage:{...storage,...tested},
    keyReady:Boolean(config.MEDIA_STORAGE_KEY),tested:Boolean(tested),error:error?.message,
    navPath:'/quan-tri/thu-vien'});
}

export async function updateStorageSettings(req,res) {
  const {db,config}=req.app.locals;
  try {
    const tested=await configureMediaStorage(db,config,req.actor,req.body);
    if (tested) return storageSettings(req,res,{tested});
  }
  catch (error) {
    if (!(error instanceof HttpError)) throw error;
    return storageSettings(req,res,{error});
  }
  return res.redirect(303,'/quan-tri/thu-vien/luu-tru?saved=1');
}
