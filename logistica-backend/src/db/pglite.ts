import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import type { Db, Queryable } from './types.js';

/** Embedded Postgres for development and tests. dataDir undefined means in memory. */
export async function createPgliteDb(dataDir?: string): Promise<Db> {
  if (dataDir) mkdirSync(path.dirname(dataDir), { recursive: true });
  const db = new PGlite(dataDir);
  await db.waitReady;
  return {
    async query(sql, params) {
      const r = await db.query(sql, params as unknown[]);
      return { rows: r.rows as any[] };
    },
    async exec(sql) {
      await db.exec(sql);
    },
    async tx<T>(fn: (q: Queryable) => Promise<T>) {
      return db.transaction(async (t) =>
        fn({
          async query(sql, params) {
            const r = await t.query(sql, params as unknown[]);
            return { rows: r.rows as any[] };
          },
        }),
      );
    },
    async close() {
      await db.close();
    },
  };
}
