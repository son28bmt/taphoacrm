import express from 'express';
import session from 'express-session';
import helmet from 'helmet';
import { fileURLToPath } from 'node:url';
import { sessionOptions } from './config/session.js';
import { errors } from './middleware/errors.js';
import { issueCsrf,verifyOrigin } from './middleware/csrf.js';
import { viewLocals } from './middleware/view-locals.js';
import { missing } from './utils/http-error.js';

function csp(config,kind) {
  const directives={upgradeInsecureRequests:config.APP_ORIGIN.protocol==='https:'?[]:null};
  if (kind==='client') Object.assign(directives,{
    frameSrc:["'self'",'https://www.google.com','https://maps.google.com'],
    scriptSrc:["'self'",'https://www.googletagmanager.com','https://connect.facebook.net'],
    connectSrc:["'self'",'https://*.google-analytics.com','https://*.analytics.google.com',
      'https://www.googletagmanager.com','https://www.facebook.com','https://connect.facebook.net'],
    imgSrc:["'self'",'data:','https:']
  });
  if (kind==='client'&&config.TURNSTILE_SITE_KEY) {
    directives.scriptSrc.push('https://challenges.cloudflare.com');
    directives.frameSrc.push('https://challenges.cloudflare.com');
  }
  return helmet({referrerPolicy:{policy:'same-origin'},contentSecurityPolicy:{directives}});
}

export function createApp({db,config,mailer=null,kind,root,routes,identity}) {
  const app=express();
  const sharedViews=fileURLToPath(new URL('./views/',import.meta.url));
  Object.assign(app.locals,{db,config,mailer,appKind:kind,clientOrigin:config.CLIENT_ORIGIN.origin});
  app.disable('x-powered-by');
  if (config.TRUST_PROXY_HOPS) app.set('trust proxy',config.TRUST_PROXY_HOPS);
  app.set('view engine','ejs');
  app.set('views',[fileURLToPath(new URL('views/',root)),sharedViews]);
  app.set('view options',{root:sharedViews});
  app.use(csp(config,kind));
  const staticOptions={maxAge:'1h',dotfiles:'deny',index:false};
  const appStaticOptions=kind==='client'?{...staticOptions,maxAge:0}:staticOptions;
  app.use('/public',express.static(fileURLToPath(new URL('public/',root)),appStaticOptions));
  app.use('/public',express.static(fileURLToPath(new URL('./public/',import.meta.url)),staticOptions));
  app.use((req,res,next)=>{
    res.set('Cache-Control','no-store');
    if (kind==='admin') res.set('X-Robots-Tag','noindex, nofollow');
    if (kind==='client') res.locals.turnstileSiteKey=config.TURNSTILE_SITE_KEY;
    next();
  });
  app.use(viewLocals,verifyOrigin,express.urlencoded({extended:false,limit:'70kb',parameterLimit:150}),
    express.json({limit:'70kb'}),session(sessionOptions(db,config,kind)),issueCsrf);
  if (identity) app.use(identity);
  app.use(routes);
  app.use((req,res,next)=>next(missing()));
  app.use(errors);
  return app;
}
