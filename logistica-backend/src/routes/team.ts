import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { inviteCode, sha256 } from '../auth/crypto.js';
import { PRESETS, resolvePermissions } from '../auth/rbac.js';
import { revokeAllTokens } from '../auth/tokens.js';
import { HttpError, parseIdentifier, uuid } from '../util.js';
import { userView } from './auth.js';
import { updateRow } from './sql.js';

const InviteBody = z.object({
  role: z.enum(['manager', 'driver', 'helper']),
  name: z.string().trim().min(2).max(120),
  identifier: z.string().min(3).max(200),
  preset: z.enum(Object.keys(PRESETS) as [string, ...string[]]).optional(),
  permissions: z.array(z.string()).max(20).optional(),
});

const PatchBody = z
  .object({
    name: z.string().trim().min(2).max(120).optional(),
    status: z.enum(['active', 'disabled']).optional(),
    preset: z.enum(Object.keys(PRESETS) as [string, ...string[]]).optional(),
    permissions: z.array(z.string()).max(20).optional(),
  })
  .strict();

const IdParams = z.object({ id: uuid });

export async function teamRoutes(app: FastifyInstance) {
  // The owner manages the whole team. A manager with crew.assign manages drivers and helpers only.
  const teamAccess = { preHandler: app.requirePermission('crew.assign') };

  app.get('/team', teamAccess, async (req) => {
    const orgId = req.authUser.orgId;
    const members = await app.db.query(
      `SELECT id, org_id, role, name, email, phone, status, permissions
       FROM users WHERE org_id = $1 ORDER BY created_at`,
      [orgId],
    );
    const invites = await app.db.query<{
      id: string; role: string; name: string; email: string | null; phone: string | null; expires_at: Date;
    }>(
      `SELECT id, role, name, email, phone, expires_at FROM invites
       WHERE org_id = $1 AND accepted_at IS NULL AND expires_at > now() ORDER BY created_at DESC`,
      [orgId],
    );
    return {
      members: members.rows.map((m) => userView(m as never)),
      invites: invites.rows.map((i) => ({
        id: i.id, role: i.role, name: i.name, email: i.email, phone: i.phone, expiresAt: i.expires_at,
      })),
    };
  });

  app.post('/team/invites', teamAccess, async (req, reply) => {
    const body = InviteBody.parse(req.body);
    const actor = req.authUser;
    if (body.role === 'manager' && actor.role !== 'owner') {
      throw new HttpError(403, 'forbidden', 'Only the owner can invite managers');
    }
    let permissions: string[] = [];
    if (body.role === 'manager') {
      const resolved = resolvePermissions(body.preset, body.permissions);
      if (!resolved || resolved.length === 0) {
        throw new HttpError(400, 'invalid_permissions', 'Pick a permission preset or a list of valid permissions');
      }
      permissions = resolved;
    }
    const id = parseIdentifier(body.identifier);
    if (!id) throw new HttpError(400, 'invalid_identifier', 'Enter a valid email or phone number');
    const email = 'email' in id ? id.email : null;
    const phone = 'phone' in id ? id.phone : null;

    const taken = await app.db.query(`SELECT 1 FROM users WHERE ${email ? 'lower(email) = $1' : 'phone = $1'}`, [email ?? phone]);
    if (taken.rows.length) throw new HttpError(409, 'identifier_taken', 'This person already has an account');

    const code = inviteCode();
    const invite = await app.db.tx(async (q) => {
      // A new invite replaces any earlier open one for the same person.
      await q.query(
        `DELETE FROM invites WHERE org_id = $1 AND accepted_at IS NULL AND ${email ? 'lower(email) = $2' : 'phone = $2'}`,
        [actor.orgId, email ?? phone],
      );
      const r = await q.query<{ id: string; expires_at: Date }>(
        `INSERT INTO invites (org_id, role, name, email, phone, permissions, code_hash, expires_at, created_by)
         VALUES ($1, $2, $3, $4, $5, $6::text[], $7, now() + make_interval(hours => $8::int), $9)
         RETURNING id, expires_at`,
        [actor.orgId, body.role, body.name, email, phone, permissions, sha256(code), app.config.inviteHours, actor.id],
      );
      return r.rows[0]!;
    });
    // Delivering the code (SMS or email) comes later. Until then it is only returned outside production.
    return reply.code(201).send({
      id: invite.id,
      role: body.role,
      name: body.name,
      email,
      phone,
      permissions,
      expiresAt: invite.expires_at,
      ...(app.config.returnInviteCodes ? { code } : {}),
    });
  });

  app.delete('/team/invites/:id', teamAccess, async (req, reply) => {
    const { id } = IdParams.parse(req.params);
    const inv = (
      await app.db.query<{ role: string }>('SELECT role FROM invites WHERE id = $1 AND org_id = $2 AND accepted_at IS NULL', [
        id,
        req.authUser.orgId,
      ])
    ).rows[0];
    if (!inv) throw new HttpError(404, 'not_found');
    if (inv.role === 'manager' && req.authUser.role !== 'owner') throw new HttpError(403, 'forbidden');
    await app.db.query('DELETE FROM invites WHERE id = $1', [id]);
    return reply.code(204).send();
  });

  app.patch('/team/:id', teamAccess, async (req) => {
    const { id } = IdParams.parse(req.params);
    const body = PatchBody.parse(req.body);
    const actor = req.authUser;
    if (id === actor.id) throw new HttpError(400, 'cannot_edit_self', 'You cannot change your own access');

    const target = (
      await app.db.query<{ role: string }>('SELECT role FROM users WHERE id = $1 AND org_id = $2', [id, actor.orgId])
    ).rows[0];
    if (!target) throw new HttpError(404, 'not_found');
    if (target.role === 'owner') throw new HttpError(403, 'forbidden', 'The owner account cannot be changed');
    if (actor.role !== 'owner' && target.role === 'manager') {
      throw new HttpError(403, 'forbidden', 'Only the owner can change managers');
    }

    let permissions: string[] | undefined;
    if (body.preset || body.permissions) {
      if (target.role !== 'manager') throw new HttpError(400, 'invalid_permissions', 'Only managers have permissions');
      const resolved = resolvePermissions(body.preset, body.permissions);
      if (!resolved || resolved.length === 0) throw new HttpError(400, 'invalid_permissions');
      permissions = resolved;
    }

    const updated = await app.db.tx(async (q) => {
      const row = await updateRow(
        q,
        'users',
        id,
        actor.orgId,
        { name: body.name, status: body.status, permissions },
        'id, org_id, role, name, email, phone, status, permissions',
      );
      if (body.status === 'disabled') await revokeAllTokens(q, id);
      return row;
    });
    // Sockets keep the rights they connected with, so make them reconnect with the new ones.
    if (body.status === 'disabled' || permissions) app.realtime.disconnectUser(id);
    return { member: userView(updated as never) };
  });
}
