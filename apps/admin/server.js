import { runServer } from '../../shared/server.js';
import { createAdminApp } from './app.js';

await runServer('admin',createAdminApp);
