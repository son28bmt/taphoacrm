import { HttpError } from './http-error.js';

const formatter = new Intl.DateTimeFormat('vi-VN',{timeZone:'Asia/Ho_Chi_Minh',dateStyle:'short',timeStyle:'short'});
export const formatDate = value => value ? formatter.format(new Date(value)) : '—';
const vietnamOffset=7*60*60*1000;

function midnight(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new HttpError(400,'Ngày không hợp lệ.');
  const date = new Date(value+'T00:00:00.000Z');
  if (!Number.isFinite(+date) || date.toISOString().slice(0,10)!==value) throw new HttpError(400,'Ngày không hợp lệ.');
  return +date-vietnamOffset;
}

export const dateOnly=value=>new Date(midnight(value)+vietnamOffset);
export const todayInVietnam=(now=new Date())=>new Date(+now+vietnamOffset).toISOString().slice(0,10);

export function dateRange(from,to) {
  const gte = from ? new Date(midnight(from)) : undefined;
  const lt = to ? new Date(midnight(to)+86400000) : undefined;
  if (gte && lt && gte>=lt) throw new HttpError(400,'Ngày bắt đầu phải trước hoặc bằng ngày kết thúc.');
  return gte || lt ? {gte,lt} : undefined;
}
