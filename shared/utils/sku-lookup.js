import { z } from 'zod';
import { text,uuid } from './validation.js';

export const skuLookupInput={q:text(80).optional(),categoryId:z.union([uuid,z.literal('')]).optional(),
  offset:z.coerce.number().int().min(0).max(100000).default(0)};
export const skuLookupLimit=30;

export function skuLookupWhere({q,categoryId}) {
  return {...(categoryId?{content:{categoryId}}:{}),
    ...(q?{OR:[{code:{contains:q}},{name:{contains:q}},{barcode:{contains:q}}]}:{})};
}
