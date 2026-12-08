import type { FastifyInstance } from 'fastify';
import { Server } from 'socket.io';
import { PERMISSIONS } from './auth/rbac.js';
import { SHIFT_SELECT, VIEWER_PERMISSIONS, shiftView } from './shifts/common.js';

/**
 * What the REST routes use to push changes out. Sockets only listen: drivers still send
 * pings and actions over HTTP, so a dropped connection never loses data.
 */
export interface Realtime {
  /** Everyone in the organisation who may watch the live board. */
  toBoard(orgId: string, event: string, payload: unknown): void;
  /** One person, on every device they are signed in on. */
  toUser(userId: string, event: string, payload: unknown): void;
  /** Used when someone is disabled or their access changes, so they reconnect with fresh rights. */
  disconnectUser(userId: string): void;
}

const boardRoom = (orgId: string) => `board:${orgId}`;
const userRoom = (userId: string) => `user:${userId}`;

export function attachRealtime(app: FastifyInstance): Realtime {
  const cfg = app.config;
  const io = new Server(app.server, {
    cors: { origin: cfg.corsOrigins },
    maxHttpBufferSize: 10_000,
    serveClient: false,
  });

  // Same checks as the REST API: a valid access token, and a user who is still active.
  io.use(async (socket, next) => {
    try {
      const token = socket.handshake.auth?.token;
      if (typeof token !== 'string') return next(new Error('unauthorized'));
      const claims = app.jwt.verify<{ sub: string; exp?: number }>(token);
      const r = await app.db.query<{ id: string; org_id: string; role: string; status: string; permissions: string[] }>(
        'SELECT id, org_id, role, status, permissions FROM users WHERE id = $1',
        [claims.sub],
      );
      const u = r.rows[0];
      if (!u || u.status !== 'active') return next(new Error('unauthorized'));
      socket.data.userId = u.id;
      socket.data.orgId = u.org_id;
      socket.data.role = u.role;
      socket.data.permissions = u.role === 'owner' ? [...PERMISSIONS] : u.permissions;
      socket.data.exp = claims.exp;
      next();
    } catch {
      next(new Error('unauthorized'));
    }
  });

  io.on('connection', async (socket) => {
    const { userId, orgId, permissions, exp } = socket.data as {
      userId: string; orgId: string; permissions: string[]; exp?: number;
    };
    await socket.join(userRoom(userId));

    // The access token is short lived. When it ends the client refreshes it and reconnects.
    if (exp) {
      const timer = setTimeout(() => socket.disconnect(true), Math.max(0, exp * 1000 - Date.now()));
      timer.unref();
      socket.on('disconnect', () => clearTimeout(timer));
    }

    if (VIEWER_PERMISSIONS.some((p) => permissions.includes(p))) {
      await socket.join(boardRoom(orgId));
      // Snapshot after joining the room, so nothing that changes in between is missed.
      const open = await app.db.query(`${SHIFT_SELECT} WHERE s.org_id = $1 AND s.status <> 'closed' ORDER BY s.started_at`, [orgId]);
      socket.emit('board:snapshot', { shifts: open.rows.map(shiftView) });
    }
  });

  app.addHook('onClose', (_instance, done) => {
    void io.close().finally(() => done());
  });

  return {
    toBoard: (orgId, event, payload) => void io.to(boardRoom(orgId)).emit(event, payload),
    toUser: (userId, event, payload) => void io.to(userRoom(userId)).emit(event, payload),
    disconnectUser: (userId) => io.in(userRoom(userId)).disconnectSockets(true),
  };
}

/** Load one shift and push it to the board as `event`. */
export async function publishShift(app: FastifyInstance, shiftId: string, event = 'shift:updated') {
  const s = (await app.db.query(`${SHIFT_SELECT} WHERE s.id = $1`, [shiftId])).rows[0];
  if (!s) return;
  app.realtime.toBoard(s.org_id, event, { shift: shiftView(s) });
}
