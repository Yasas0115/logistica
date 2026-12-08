import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { PERMISSIONS } from '../auth/rbac.js';
import { hashSecret, safeEqualHex, sha256, verifySecret } from '../auth/crypto.js';
import { issueTokens, revokeAllTokens } from '../auth/tokens.js';
import { HttpError, parseIdentifier, type Identifier } from '../util.js';
import { isUniqueViolation } from './sql.js';

const password = z.string().min(8, 'Use at least 8 characters').max(200);
const identifier = z.string().min(3).max(200);

const RegisterBody = z.object({
  orgName: z.string().trim().min(2).max(120),
  name: z.string().trim().min(2).max(120),
  identifier,
  password,
});
const LoginBody = z.object({ identifier, password: z.string().min(1).max(200) });
const RefreshBody = z.object({ refreshToken: z.string().min(20).max(200) });
const AcceptBody = z.object({ identifier, code: z.string().trim().min(4).max(32), password });

const MAX_INVITE_ATTEMPTS = 5;

function idParts(id: Identifier) {
  return 'email' in id ? { email: id.email, phone: null } : { email: null, phone: id.phone };
}

type UserRow = {
  id: string; org_id: string; role: string; name: string;
  email: string | null; phone: string | null; status: string; permissions: string[];
};

export function userView(u: UserRow) {
  return {
    id: u.id,
    orgId: u.org_id,
    role: u.role,
    name: u.name,
    email: u.email,
    phone: u.phone,
    status: u.status,
    permissions: u.role === 'owner' ? [...PERMISSIONS] : u.permissions,
  };
}

export async function authRoutes(app: FastifyInstance, opts: { dummyHash: string }) {
  const limit = (max: number) => ({
    rateLimit: { max: app.config.env === 'test' ? 10_000 : max, timeWindow: '1 minute' },
  });

  app.post('/auth/register-owner', { config: limit(10) }, async (req, reply) => {
    const body = RegisterBody.parse(req.body);
    const id = parseIdentifier(body.identifier);
    if (!id) throw new HttpError(400, 'invalid_identifier', 'Enter a valid email or phone number');
    const { email, phone } = idParts(id);
    const hash = await hashSecret(body.password, app.config.bcryptRounds);
    try {
      const out = await app.db.tx(async (q) => {
        const org = await q.query<{ id: string }>('INSERT INTO organizations (name) VALUES ($1) RETURNING id', [body.orgName]);
        const u = await q.query<UserRow>(
          `INSERT INTO users (org_id, role, name, email, phone, password_hash)
           VALUES ($1, 'owner', $2, $3, $4, $5)
           RETURNING id, org_id, role, name, email, phone, status, permissions`,
          [org.rows[0]!.id, body.name, email, phone, hash],
        );
        const user = u.rows[0]!;
        return { user, tokens: await issueTokens(app, q, user.id) };
      });
      return reply.code(201).send({ ...out.tokens, user: userView(out.user) });
    } catch (err) {
      if (isUniqueViolation(err)) throw new HttpError(409, 'identifier_taken', 'That email or phone is already registered');
      throw err;
    }
  });

  app.post('/auth/login', { config: limit(10) }, async (req) => {
    const body = LoginBody.parse(req.body);
    const id = parseIdentifier(body.identifier);
    const row = id
      ? (
          await app.db.query<UserRow & { password_hash: string }>(
            `SELECT id, org_id, role, name, email, phone, status, permissions, password_hash
             FROM users WHERE ${'email' in id ? 'lower(email) = $1' : 'phone = $1'}`,
            ['email' in id ? id.email : id.phone],
          )
        ).rows[0]
      : undefined;
    const ok = await verifySecret(body.password, row?.password_hash ?? opts.dummyHash);
    if (!row || !ok) throw new HttpError(401, 'invalid_credentials', 'Wrong email/phone or password');
    if (row.status !== 'active') throw new HttpError(403, 'account_disabled', 'This account has been disabled');
    const tokens = await issueTokens(app, app.db, row.id);
    return { ...tokens, user: userView(row) };
  });

  // Refresh tokens are single use. Presenting one that was already used means it may have
  // been stolen, so every session of that user is signed out.
  app.post('/auth/refresh', { config: limit(30) }, async (req) => {
    const { refreshToken } = RefreshBody.parse(req.body);
    const result = await app.db.tx(async (q) => {
      const t = (
        await q.query<{ id: string; user_id: string; revoked: boolean; expired: boolean }>(
          `SELECT id, user_id, revoked_at IS NOT NULL AS revoked, expires_at < now() AS expired
           FROM refresh_tokens WHERE token_hash = $1 FOR UPDATE`,
          [sha256(refreshToken)],
        )
      ).rows[0];
      if (!t) return null;
      if (t.revoked) {
        await revokeAllTokens(q, t.user_id);
        return null;
      }
      if (t.expired) return null;
      const u = (
        await q.query<UserRow>(
          'SELECT id, org_id, role, name, email, phone, status, permissions FROM users WHERE id = $1',
          [t.user_id],
        )
      ).rows[0];
      if (!u || u.status !== 'active') return null;
      await q.query('UPDATE refresh_tokens SET revoked_at = now() WHERE id = $1', [t.id]);
      return { user: u, tokens: await issueTokens(app, q, u.id) };
    });
    if (!result) throw new HttpError(401, 'invalid_refresh_token', 'Sign in again');
    return { ...result.tokens, user: userView(result.user) };
  });

  app.post('/auth/logout', { config: limit(30) }, async (req, reply) => {
    const { refreshToken } = RefreshBody.parse(req.body);
    await app.db.query('UPDATE refresh_tokens SET revoked_at = now() WHERE token_hash = $1 AND revoked_at IS NULL', [
      sha256(refreshToken),
    ]);
    return reply.code(204).send();
  });

  app.post('/auth/accept-invite', { config: limit(10) }, async (req, reply) => {
    const body = AcceptBody.parse(req.body);
    const id = parseIdentifier(body.identifier);
    const bad = () => new HttpError(400, 'invalid_invite', 'That invite code is not valid or has expired');
    if (!id) throw bad();
    const { email, phone } = idParts(id);
    const hash = await hashSecret(body.password, app.config.bcryptRounds);
    try {
      const out = await app.db.tx(async (q) => {
        const inv = (
          await q.query<{
            id: string; org_id: string; role: string; name: string; email: string | null; phone: string | null;
            permissions: string[]; code_hash: string; attempts: number;
          }>(
            `SELECT id, org_id, role, name, email, phone, permissions, code_hash, attempts
             FROM invites
             WHERE ${email ? 'lower(email) = $1' : 'phone = $1'}
               AND accepted_at IS NULL AND expires_at > now()
             ORDER BY created_at DESC LIMIT 1 FOR UPDATE`,
            [email ?? phone],
          )
        ).rows[0];
        if (!inv || inv.attempts >= MAX_INVITE_ATTEMPTS) return null;
        if (!safeEqualHex(sha256(body.code.toUpperCase()), inv.code_hash)) {
          await q.query('UPDATE invites SET attempts = attempts + 1 WHERE id = $1', [inv.id]);
          return null;
        }
        const u = await q.query<UserRow>(
          `INSERT INTO users (org_id, role, name, email, phone, password_hash, permissions)
           VALUES ($1, $2, $3, $4, $5, $6, $7::text[])
           RETURNING id, org_id, role, name, email, phone, status, permissions`,
          [inv.org_id, inv.role, inv.name, inv.email, inv.phone, hash, inv.permissions],
        );
        await q.query('UPDATE invites SET accepted_at = now() WHERE id = $1', [inv.id]);
        const user = u.rows[0]!;
        return { user, tokens: await issueTokens(app, q, user.id) };
      });
      if (!out) throw bad();
      return reply.code(201).send({ ...out.tokens, user: userView(out.user) });
    } catch (err) {
      if (isUniqueViolation(err)) throw new HttpError(409, 'identifier_taken', 'An account with this email or phone already exists');
      throw err;
    }
  });

  app.get('/me', { preHandler: app.authenticate }, async (req) => {
    const u = (
      await app.db.query<UserRow>(
        'SELECT id, org_id, role, name, email, phone, status, permissions FROM users WHERE id = $1',
        [req.authUser.id],
      )
    ).rows[0]!;
    const org = (await app.db.query<{ name: string }>('SELECT name FROM organizations WHERE id = $1', [u.org_id])).rows[0];
    return { user: userView(u), organization: { id: u.org_id, name: org?.name ?? '' } };
  });
}
