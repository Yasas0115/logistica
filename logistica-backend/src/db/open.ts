import type { Config } from '../config.js';
import type { Db } from './types.js';
import { createPgDb } from './pg.js';

export async function openDb(cfg: Config): Promise<Db> {
  if (cfg.databaseUrl) return createPgDb(cfg.databaseUrl);
  if (cfg.env === 'production') throw new Error('DATABASE_URL is required in production');
  // PGlite is a dev dependency, so it is only loaded when no DATABASE_URL is set.
  const { createPgliteDb } = await import('./pglite.js');
  return createPgliteDb(cfg.env === 'test' ? undefined : '.data/pg');
}
