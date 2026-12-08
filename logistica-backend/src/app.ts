import Fastify, { type FastifyInstance } from 'fastify';
import cors from '@fastify/cors';
import helmet from '@fastify/helmet';
import jwt from '@fastify/jwt';
import rateLimit from '@fastify/rate-limit';
import { ZodError } from 'zod';
import type { Config } from './config.js';
import type { Db } from './db/types.js';
import { PERMISSIONS } from './auth/rbac.js';
import { hashSecret } from './auth/crypto.js';
import { HttpError } from './util.js';
import { healthRoutes } from './routes/health.js';
import { authRoutes } from './routes/auth.js';
import { teamRoutes } from './routes/team.js';
import { vehicleRoutes } from './routes/vehicles.js';
import { placeRoutes } from './routes/places.js';
import { shiftRoutes } from './routes/shifts.js';
import { legRoutes } from './routes/legs.js';
import { trackingRoutes } from './routes/tracking.js';
import { reportRoutes } from './routes/reports.js';
import { deliveryRoutes } from './routes/deliveries.js';
import { attachRealtime } from './realtime.js';

export async function buildApp(config: Config, db: Db): Promise<FastifyInstance> {
  const app = Fastify({
    logger: config.env === 'test' ? false : { level: config.env === 'production' ? 'info' : 'debug' },
    bodyLimit: 256 * 1024,
    trustProxy: config.env === 'production',
  });

  app.decorate('db', db);
  app.decorate('config', config);
  app.decorateRequest('authUser', undefined as never);

  await app.register(helmet);
  await app.register(cors, {
    origin: config.corsOrigins,
    methods: ['GET', 'POST', 'PATCH', 'DELETE', 'OPTIONS'],
  });
  await app.register(rateLimit, { global: false });
  await app.register(jwt, { secret: config.jwtSecret });

  // The user is loaded from the database on every request, so disabling someone
  // or changing their permissions takes effect immediately, not when a token expires.
  app.decorate('authenticate', async (req) => {
    try {
      await req.jwtVerify();
    } catch {
      throw new HttpError(401, 'unauthorized', 'Sign in again');
    }
    const r = await db.query<{
      id: string; org_id: string; role: 'owner' | 'manager' | 'driver' | 'helper';
      name: string; status: string; permissions: string[];
    }>('SELECT id, org_id, role, name, status, permissions FROM users WHERE id = $1', [req.user.sub]);
    const u = r.rows[0];
    if (!u || u.status !== 'active') throw new HttpError(401, 'unauthorized', 'Sign in again');
    req.authUser = {
      id: u.id,
      orgId: u.org_id,
      role: u.role,
      name: u.name,
      permissions: u.role === 'owner' ? [...PERMISSIONS] : u.permissions,
    };
  });

  app.decorate('requirePermission', (...perms: string[]) => async (req) => {
    await app.authenticate(req);
    if (!perms.some((p) => req.authUser.permissions.includes(p))) {
      throw new HttpError(403, 'forbidden', 'You do not have access to this');
    }
  });

  app.decorate('requireOwner', async (req) => {
    await app.authenticate(req);
    if (req.authUser.role !== 'owner') throw new HttpError(403, 'forbidden', 'Only the owner can do this');
  });

  app.decorate('realtime', attachRealtime(app));

  app.setErrorHandler((err: unknown, req, reply) => {
    if (err instanceof ZodError) {
      return reply.code(400).send({
        error: 'validation_error',
        message: 'Some fields are not valid',
        issues: err.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
      });
    }
    if (err instanceof HttpError) {
      return reply.code(err.status).send({ error: err.code, message: err.message });
    }
    const e = err as { statusCode?: number; code?: string; message?: string };
    if (e.statusCode && e.statusCode >= 400 && e.statusCode < 500) {
      return reply.code(e.statusCode).send({ error: e.code ?? 'bad_request', message: e.message });
    }
    req.log.error(err);
    return reply.code(500).send({ error: 'internal_error', message: 'Something went wrong' });
  });

  app.setNotFoundHandler((_req, reply) => reply.code(404).send({ error: 'not_found', message: 'No such route' }));

  // Compared against when the sign-in name is unknown, so timing does not reveal which names exist.
  const dummyHash = await hashSecret('not-a-real-password', config.bcryptRounds);

  await app.register(healthRoutes);
  await app.register(
    async (api) => {
      await api.register(authRoutes, { dummyHash });
      await api.register(teamRoutes);
      await api.register(vehicleRoutes);
      await api.register(placeRoutes);
      await api.register(shiftRoutes);
      await api.register(legRoutes);
      await api.register(trackingRoutes);
      await api.register(reportRoutes);
      await api.register(deliveryRoutes);
    },
    { prefix: '/api/v1' },
  );

  return app;
}
