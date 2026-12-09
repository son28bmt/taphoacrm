import { loadConfig } from './config/env.js';
import { createPrisma } from './config/prisma.js';
import { makeMailer } from './config/mail.js';
import { deliverPendingNotifications } from './services/notifications.service.js';
import { expireStockHolds } from './services/stock.service.js';

export async function runServer(kind,createApp) {
  let db;
  try {
    const config=loadConfig(kind);
    db=createPrisma(config.DATABASE_URL);
    await db.$connect();
    const mailer=makeMailer(config);
    const app=createApp({db,config,mailer});
    const server=app.listen(config.PORT,config.HOST,()=>console.log('Quang Sơn CRM '+kind+' · '+config.APP_ORIGIN.origin));
    server.once('error',async error=>{
      console.error('Không thể mở cổng HTTP:',error.code);
      await db.$disconnect();
      process.exitCode=1;
    });
    let retryTimer;
    let holdTimer;
    async function stop() {
      clearInterval(retryTimer);
      clearInterval(holdTimer);
      server.close(async () => { await db.$disconnect(); });
    }
    process.once('SIGINT',stop);
    process.once('SIGTERM',stop);
    const cleanup=async()=>{
      try {
        const at=new Date();
        await db.$transaction([
          db.rateBucket.deleteMany({where:{expiresAt:{lte:at}}}),
          db.session.deleteMany({where:{expiresAt:{lte:at}}})
        ]);
      } catch(error) { console.error('Không thể dọn phiên hết hạn:',error.code||error.name); }
    };
    if (kind==='admin') {
      setInterval(cleanup,6*60*60*1000).unref();
      let checkingHolds=false;
      holdTimer=setInterval(async()=>{
        if (checkingHolds) return;
        checkingHolds=true;
        try { await expireStockHolds(db); }
        catch(error) { console.error('Stock hold queue failed',error.code||error.name); }
        finally { checkingHolds=false; }
      },60*1000).unref();
      if (mailer) {
        let busy=false;
        retryTimer=setInterval(async()=>{
          if (busy) return;
          busy=true;
          try { await deliverPendingNotifications(db,config,mailer); }
          catch(error) { console.error('Notification queue failed',error.code||error.name); }
          finally { busy=false; }
        },60*1000).unref();
      }
    }
  } catch(error) {
    console.error(error.code?'Không thể kết nối MySQL ('+error.code+').':error.message);
    if (db) await db.$disconnect();
    process.exitCode=1;
  }
}
