import 'fastify';
import type { Config } from './config.js';
import type { Db } from './db/types.js';
import type { Realtime } from './realtime.js';

export interface AuthUser {
  id: string;
  orgId: string;
  role: 'owner' | 'manager' | 'driver' | 'helper';
  name: string;
  /** Effective permissions. The owner always has all of them. */
  permissions: string[];
}

declare module 'fastify' {
  interface FastifyInstance {
    db: Db;
    config: Config;
    realtime: Realtime;
    authenticate: (req: FastifyRequest) => Promise<void>;
    /** Passes when the user holds at least one of the listed permissions. */
    requirePermission: (...perms: string[]) => (req: FastifyRequest) => Promise<void>;
    requireOwner: (req: FastifyRequest) => Promise<void>;
  }
  interface FastifyRequest {
    authUser: AuthUser;
  }
}

declare module '@fastify/jwt' {
  interface FastifyJWT {
    payload: { sub: string };
    user: { sub: string };
  }
}
