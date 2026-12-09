import { createApp } from '../../shared/app.js';
import { routes } from './src/routes/index.js';

export const createClientApp=options=>createApp({...options,kind:'client',routes,root:new URL('./',import.meta.url)});
