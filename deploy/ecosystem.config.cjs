const path=require('node:path');

const current=process.env.QS_PM2_CURRENT;
if (!current) throw new Error('Chạy npm run deploy để thiết lập đường dẫn bản chạy.');

module.exports={
  apps:['client','admin'].map(kind=>({
    name:'taphoacrm-'+kind,
    cwd:current,
    script:path.join(current,'apps',kind,'server.js'),
    interpreter:process.execPath,
    exec_mode:'fork',
    instances:1,
    kill_timeout:30000,
    env:{NODE_ENV:'production',HOST:'127.0.0.1',PORT:process.env['QS_PM2_'+kind.toUpperCase()+'_PORT']}
  }))
};
