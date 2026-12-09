import session from 'express-session';

const lifetime = 8 * 60 * 60 * 1000;

class DatabaseStore extends session.Store {
  constructor(db, kind) {
    super();
    this.db = db;
    this.prefix = kind+':';
  }

  get(id, done) {
    id = this.prefix + id;
    this.db.session.findUnique({where:{id}}).then(row => {
      done(null, row && row.expiresAt > new Date() ? row.data : null);
    }, done);
  }

  set(id, data, done = () => {}) {
    id = this.prefix + id;
    const expiresAt = new Date(data.cookie.expires || Date.now() + lifetime);
    const value = JSON.stringify(data);
    this.db.$executeRaw`
      INSERT INTO \`Session\` (id,data,expiresAt) VALUES (${id},CAST(${value} AS JSON),${expiresAt})
      ON DUPLICATE KEY UPDATE data = CAST(${value} AS JSON), expiresAt = ${expiresAt}`
      .then(() => done(), done);
  }

  destroy(id, done = () => {}) {
    id = this.prefix + id;
    this.db.session.deleteMany({where:{id}}).then(() => done(), done);
  }
}

export const sessionName = (config,kind) => ['qs',config.SESSION_NAMESPACE,kind,'sid'].filter(Boolean).join('.');

export function sessionOptions(db, config, kind) {
  return {
    name:sessionName(config,kind), secret:config.SESSION_SECRET, store:new DatabaseStore(db,kind),
    resave:false, saveUninitialized:false,
    cookie:{httpOnly:true,sameSite:'lax',secure:config.APP_ORIGIN.protocol==='https:',maxAge:lifetime,path:'/'}
  };
}

export function resetSession(req) {
  return new Promise((resolve,reject) => req.session.regenerate(err => err ? reject(err) : resolve()));
}
