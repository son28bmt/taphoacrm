import { publicContentWhere } from './content.service.js';
import { publicSections,staticPages } from './settings.service.js';

export function detailPath(kind,slug) {
  return '/'+publicSections[kind][0]+'/'+slug;
}

export function pageSeo(site,path,fallback,record) {
  const entry=site.pageSeo[path];
  const sku=record?.kind==='PRODUCT' && record.code;
  const productTitle=sku?fallback+' · '+sku:fallback;
  const summary=record?.summary?.trim().replace(/\s+/g,' ');
  return {
    title:record?.metaTitle || entry?.title || (productTitle?productTitle+' | '+site.name:site.defaultTitle) || site.name,
    description:record?.metaDesc || entry?.description || summary || site.defaultDescription || '',
    tags:record?.tags || ''
  };
}
const xml=value=>value.replace(/[<>&"']/g,c=>({'<':'&lt;','>':'&gt;','&':'&amp;','"':'&quot;',"'":'&apos;'})[c]);
export async function sitemap(db,origin) {
  const rows=await db.content.findMany({
    where:{AND:[publicContentWhere,{kind:{in:Object.keys(publicSections)}}]},
    orderBy:{slug:'asc'},select:{kind:true,slug:true,updatedAt:true}
  });
  const urls=staticPages.map(([path])=>'<url><loc>'+xml(origin+path)+'</loc></url>');
  for (const {kind,slug,updatedAt} of rows) {
    urls.push('<url><loc>'+xml(origin+detailPath(kind,slug))+'</loc><lastmod>'+updatedAt.toISOString()+'</lastmod></url>');
  }
  return '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">'+urls.join('')+'</urlset>';
}
