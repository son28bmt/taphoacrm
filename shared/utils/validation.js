import { z } from 'zod';
import { HttpError } from './http-error.js';

export function parse(schema, value) {
  const result = schema.safeParse(value);
  if (!result.success) {
    const issue = result.error.issues[0];
    throw new HttpError(400, 'Dữ liệu không hợp lệ' + (issue.path.length ? ' (' + issue.path.join('.') + ')' : '') + '.');
  }
  return result.data;
}

export const uuid = z.string().uuid();
export const text = (max,min=0) => z.string().trim().min(min).max(max);
export const optionalText = max => text(max).optional().transform(value => value || null);
export const email = z.string().trim().email().max(254).transform(value => value.toLowerCase());
export const optionalEmail = text(254).optional().transform(value => value || null).pipe(email.nullable());
export const bool = z.enum(['0','1']).default('0').transform(value => value==='1');
export const httpsLink = optionalText(650).refine(value => {
  if (!value) return true;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password;
  } catch { return false; }
});
