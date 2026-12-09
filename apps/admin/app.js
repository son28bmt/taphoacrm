import { createApp } from '../../shared/app.js';
import { loadActor } from '../../shared/middleware/authenticate.js';
import { routes } from './src/routes/index.js';
import { contentSections,contentSectionPath,websiteContentGroups } from './src/content-sections.js';

export function createAdminApp(options) {
  const app=createApp({...options,kind:'admin',routes,root:new URL('./',import.meta.url),identity:loadActor});
  Object.assign(app.locals,{contentSections,contentSectionPath,websiteContentGroups});
  return app;
}
