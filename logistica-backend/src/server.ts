import { loadConfig } from './config.js';
import { openDb } from './db/open.js';
import { migrate } from './db/migrate.js';
import { buildApp } from './app.js';

const config = loadConfig();
const db = await openDb(config);
const applied = await migrate(db);
const app = await buildApp(config, db);
if (applied.length) app.log.info({ applied }, 'migrations applied');

const shutdown = async (signal: string) => {
  app.log.info({ signal }, 'shutting down');
  await app.close();
  await db.close();
  process.exit(0);
};
process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));

await app.listen({ port: config.port, host: config.host });
