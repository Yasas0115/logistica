import type { FastifyInstance } from 'fastify';
import type { Queryable } from '../db/types.js';
import { randomToken, sha256 } from './crypto.js';

export interface TokenPair {
  accessToken: string;
  refreshToken: string;
  expiresIn: number;
}

export async function issueTokens(app: FastifyInstance, q: Queryable, userId: string): Promise<TokenPair> {
  const cfg = app.config;
  const refreshToken = randomToken();
  await q.query(
    `INSERT INTO refresh_tokens (user_id, token_hash, expires_at)
     VALUES ($1, $2, now() + make_interval(days => $3::int))`,
    [userId, sha256(refreshToken), cfg.refreshTokenDays],
  );
  const expiresIn = cfg.accessTokenMinutes * 60;
  const accessToken = app.jwt.sign({ sub: userId }, { expiresIn });
  return { accessToken, refreshToken, expiresIn };
}

export async function revokeAllTokens(q: Queryable, userId: string): Promise<void> {
  await q.query('UPDATE refresh_tokens SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL', [userId]);
}
