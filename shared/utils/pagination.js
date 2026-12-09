export const pageSize = 25;

export function pagination(query) {
  const raw = typeof query.page==='string' ? Number(query.page) : 1;
  const page = Number.isSafeInteger(raw) && raw>0 ? Math.min(raw,10000) : 1;
  return {page,skip:(page-1)*pageSize,take:pageSize+1};
}

export function links(path,query,page,hasNext) {
  const href = value => {
    const params = new URLSearchParams(Object.entries(query).filter(([,entry]) => typeof entry==='string'));
    params.set('page',String(value));
    return path+'?'+params;
  };
  return {prev:page>1?href(page-1):null,next:hasNext?href(page+1):null,page};
}
