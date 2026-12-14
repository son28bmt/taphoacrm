import { basename } from 'node:path';
import { parseArgs } from 'node:util';

const { values,positionals }=parseArgs({allowPositionals:true,options:{
  json:{type:'boolean'},gsc:{type:'boolean'}
}});
const [site,...exports]=positionals;
if (!site) throw new Error('Cách dùng: npm run seo:check -- https://example.com [nhom-loi.csv] [--json] [--gsc]');
const origin=new URL(site).origin;
if (!/^https?:\/\//.test(origin)) throw new Error('Cần địa chỉ website HTTP hoặc HTTPS.');
const token=values.gsc?process.env.SEO_GSC_ACCESS_TOKEN:null;
if (values.gsc && !token) throw new Error('Thiếu SEO_GSC_ACCESS_TOKEN có quyền Search Console chỉ đọc.');

const issues=[];
const queue=new Map();
const pending=[];
const pages=[];
const limit=300;
let hitLimit=false;
const decode=value=>value.replace(/&(?:amp|quot|apos|lt|gt|#39|#x27);/gi,entity=>
  ({amp:'&',quot:'"',apos:"'",lt:'<',gt:'>','#39':"'",'#x27':"'"}[entity.slice(1,-1).toLowerCase()]));

function publicUrl(value,base=origin) {
  try {
    const url=new URL(decode(value.trim()),base);
    if (url.origin!==origin || url.username || url.password ||
        /^\/(?:quan-tri|api|gui-yeu-cau|media)(?:\/|$)/i.test(url.pathname) ||
        [...url.searchParams.keys()].some(key=>!['page','group','q'].includes(key)&&!/^(utm_[a-z]+|gclid|fbclid)$/i.test(key))) return null;
    url.hash='';
    return url.href;
  } catch { return null; }
}

function enqueue(url,source) {
  const existing=queue.get(url);
  if (existing) existing.add(source);
  else if (queue.size<limit) {
    queue.set(url,new Set([source]));
    pending.push(url);
  }
  else hitLimit=true;
}

function tags(html,name) {
  return [...html.matchAll(new RegExp('<'+name+'\\b([^>]*?)>','gi'))].map(([,raw])=>
    Object.fromEntries([...raw.matchAll(/([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>\x60]+))/g)]
      .map(([,key,double,single,bare])=>[key.toLowerCase(),decode(double??single??bare)])));
}

function fetchPage(url) {
  return fetch(url,{redirect:'manual',signal:AbortSignal.timeout(6000)});
}

async function checkPage(url,sources) {
  const inSitemap=sources.has('sitemap');
  const provenance=[...sources];
  const flag=(code,detail)=>issues.push({code,url,sources:provenance,...(detail?{detail}:{})});
  try {
    const response=await fetchPage(url);
    if (response.status!==200) {
      const destination=response.headers.get('location');
      const redirectTo=destination?publicUrl(destination,url):null;
      flag(inSitemap?'sitemap_http_status':'http_status',{status:response.status,redirectTo});
      if (redirectTo && response.status>=300 && response.status<400) enqueue(redirectTo,'redirect');
      await response.body?.cancel();
      return;
    }
    if (!response.headers.get('content-type')?.includes('text/html')) {
      flag('expected_html');
      await response.body?.cancel();
      return;
    }
    const html=await response.text();
    const head=html.match(/<head\b[^>]*>([\s\S]*?)<\/head>/i)?.[1]??'';
    const canonical=tags(head,'link').filter(link=>link.rel?.toLowerCase().split(/\s+/).includes('canonical'));
    const target=canonical[0]?.href?publicUrl(canonical[0].href,url):null;
    if (canonical.length!==1 || !target) flag('invalid_canonical',{count:canonical.length});
    else if (inSitemap && target!==url) flag('sitemap_canonical_mismatch',{canonical:target});
    const meta=tags(head,'meta');
    const directives=[response.headers.get('x-robots-tag'),
      ...meta.filter(tag=>/^(robots|googlebot)$/i.test(tag.name)).map(tag=>tag.content)].join(',');
    const noindex=/(?:^|[\s,:])noindex(?:$|[\s,])/i.test(directives);
    if (noindex && inSitemap) flag('sitemap_noindex');
    const params=new URL(url).searchParams;
    if (Number(params.get('page'))>1 && !params.get('q') && target) {
      const canonicalParams=new URL(target).searchParams;
      if (canonicalParams.get('page')!==params.get('page') || canonicalParams.get('group')!==params.get('group')) {
        flag('pagination_canonical_mismatch',{canonical:target});
      }
    }
    const title=decode(head.match(/<title[^>]*>([^<]*)<\/title>/i)?.[1]?.trim()??'');
    const description=meta.find(tag=>tag.name?.toLowerCase()==='description')?.content?.trim()??'';
    if (inSitemap && !title) flag('missing_title');
    if (inSitemap && !description) flag('missing_description');
    pages.push({url,title,description,canonical:target,noindex,inSitemap});
    for (const {href} of tags(html,'a')) {
      const link=href?publicUrl(href,url):null;
      if (link && new URL(link).searchParams.has('page')) enqueue(link,'pagination');
    }
  } catch (error) {
    flag('fetch_failed',{reason:error.cause?.code??error.name});
  }
}

async function readExports() {
  if (!exports.length) return;
  const { default:ExcelJS }=await import('exceljs');
  for (const file of exports) {
    const sheet=await new ExcelJS.Workbook().csv.readFile(file);
    sheet.eachRow(row=>{
      const value=row.getCell(1).text.trim();
      if (/^https?:\/\//i.test(value)) {
        const url=publicUrl(value);
        if (url) enqueue(url,'GSC CSV: '+basename(file));
      }
    });
  }
}

async function inspect(url) {
  const property=process.env.SEO_GSC_PROPERTY||'sc-domain:'+new URL(origin).hostname;
  try {
    const response=await fetch('https://searchconsole.googleapis.com/v1/urlInspection/index:inspect',{
      method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},
      body:JSON.stringify({inspectionUrl:url,siteUrl:property,languageCode:'vi'}),
      signal:AbortSignal.timeout(6000)
    });
    if (!response.ok) {
      await response.body?.cancel();
      return {url,httpStatus:response.status};
    }
    const { inspectionResult }=await response.json();
    const status=inspectionResult?.indexStatusResult??{};
    return {url,coverage:status.coverageState,verdict:status.verdict,
      googleCanonical:status.googleCanonical,userCanonical:status.userCanonical,lastCrawlTime:status.lastCrawlTime};
  } catch (error) { return {url,error:error.name}; }
}

const sitemapUrl=origin+'/sitemap.xml';
await readExports();
let sitemapCount=0;
try {
  const response=await fetchPage(sitemapUrl);
  if (!response.ok) throw new Error('HTTP '+response.status);
  const xml=await response.text();
  for (const [,loc] of xml.matchAll(/<loc>([^<]+)<\/loc>/gi)) {
    const url=publicUrl(loc);
    if (url) {
      sitemapCount++;
      enqueue(url,'sitemap');
    } else issues.push({code:'invalid_sitemap_url'});
  }
  if (!sitemapCount) issues.push({code:'empty_sitemap'});
} catch (error) { issues.push({code:'sitemap_failed',detail:error.message}); }

try {
  const response=await fetchPage(origin+'/robots.txt');
  if (!response.ok) throw new Error('HTTP '+response.status);
  const robots=await response.text();
  if (!robots.split(/\r?\n/).some(line=>line.trim()===`Sitemap: ${sitemapUrl}`)) {
    issues.push({code:'robots_sitemap_mismatch'});
  }
} catch (error) { issues.push({code:'robots_failed',detail:error.message}); }

for (let offset=0;offset<pending.length;) {
  const batch=pending.slice(offset,offset+5);
  await Promise.all(batch.map(url=>checkPage(url,queue.get(url))));
  offset+=batch.length;
}
for (const field of ['title','description']) {
  const byValue=new Map();
  for (const page of pages.filter(entry=>entry.inSitemap && entry[field])) {
    const matches=byValue.get(page[field])??[];
    matches.push(page.url);
    byValue.set(page[field],matches);
  }
  for (const urls of byValue.values()) if (urls.length>1) issues.push({code:'shared_'+field,urls});
}
const inspection=[];
if (token) {
  for (const url of [...queue.keys()].slice(0,20)) {
    const status=await inspect(url);
    inspection.push(status);
    if ([401,403,429].includes(status.httpStatus)) break;
  }
}
if (hitLimit) issues.push({code:'scan_limit',detail:{maxUrls:limit}});
const report={origin,sitemapCount,checked:queue.size,pages,issues,inspection};
if (values.json) console.log(JSON.stringify(report,null,2));
else {
  console.log(`SEO ${origin} | Sitemap ${sitemapCount} URL | Đã kiểm tra ${queue.size} URL`);
  const counts=new Map();
  for (const {code} of issues) counts.set(code,(counts.get(code)??0)+1);
  for (const [code,count] of counts) console.log(`  ${code} ${count}`);
  const sample=issues.find(issue=>issue.code==='pagination_canonical_mismatch');
  if (sample) console.log(`  ${sample.url} → ${sample.detail.canonical}`);
  if (values.gsc) console.log(`  URL Inspection ${inspection.length} kết quả. Dùng --json để xem chi tiết.`);
}
if (issues.some(({code})=>['sitemap_failed','empty_sitemap'].includes(code))) process.exitCode=1;
