import type { Queryable } from '../db/types.js';
import { HttpError } from '../util.js';

/** Postgres unique violation. Works for both pg and PGlite errors. */
export const isUniqueViolation = (err: unknown) => (err as { code?: string } | null)?.code === '23505';

/**
 * Partial UPDATE of one org-owned row. `columns` maps column name to new value;
 * undefined values are skipped. Column names come from code, never from the client.
 */
export async function updateRow<T>(
  q: Queryable,
  table: string,
  id: string,
  orgId: string,
  columns: Record<string, unknown>,
  returning: string,
): Promise<T> {
  const entries = Object.entries(columns).filter(([, v]) => v !== undefined);
  if (entries.length === 0) throw new HttpError(400, 'nothing_to_update');
  const sets = entries.map(([c], i) => `${c} = $${i + 3}`).join(', ');
  const r = await q.query<T>(
    `UPDATE ${table} SET ${sets} WHERE id = $1 AND org_id = $2 RETURNING ${returning}`,
    [id, orgId, ...entries.map(([, v]) => v)],
  );
  const row = r.rows[0];
  if (!row) throw new HttpError(404, 'not_found');
  return row;
}
