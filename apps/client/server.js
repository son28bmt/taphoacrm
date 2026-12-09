import { runServer } from '../../shared/server.js';
import { createClientApp } from './app.js';

await runServer('client',createClientApp);
