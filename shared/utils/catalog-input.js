import { z } from 'zod';
import { text } from './validation.js';

export const catalogCode=max=>text(max,1).transform(value=>value.normalize('NFKC').toUpperCase())
  .pipe(z.string().max(max).regex(/^[\p{L}\p{N}][\p{L}\p{N}._/-]*$/u));
export const conversionFactor=z.string().regex(/^\d{1,9}(\.\d{1,3})?$/).refine(value=>Number(value)>0);
