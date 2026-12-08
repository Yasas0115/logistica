import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { HttpError, uuid } from '../util.js';
import { updateRow } from './sql.js';

const KINDS = ['yard', 'warehouse', 'port', 'office', 'garage', 'fuel', 'customer', 'other'] as const;

const PlaceBody = z.object({
  name: z.string().trim().min(2).max(120),
  kind: z.enum(KINDS),
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
  radiusM: z.number().int().min(20).max(1000).default(100),
  address: z.string().trim().max(300).nullish(),
  notes: z.string().trim().max(1000).nullish(),
  canStartShift: z.boolean().default(false),
  canEndShift: z.boolean().default(false),
  quickPickup: z.boolean().default(false),
});
const PlacePatch = PlaceBody.partial().strict();
const IdParams = z.object({ id: uuid });

const COLUMNS = `id, name, kind, lat, lng, radius_m, address, notes, can_start_shift, can_end_shift, quick_pickup`;

type PlaceRow = {
  id: string; name: string; kind: string; lat: number; lng: number; radius_m: number;
  address: string | null; notes: string | null; can_start_shift: boolean; can_end_shift: boolean; quick_pickup: boolean;
};

const view = (p: PlaceRow) => ({
  id: p.id, name: p.name, kind: p.kind, lat: p.lat, lng: p.lng, radiusM: p.radius_m,
  address: p.address, notes: p.notes,
  canStartShift: p.can_start_shift, canEndShift: p.can_end_shift, quickPickup: p.quick_pickup,
});

export async function placeRoutes(app: FastifyInstance) {
  const write = { preHandler: app.requirePermission('places.manage') };

  // Every signed-in person can read places: drivers need them to start, park and hand over.
  app.get('/places', { preHandler: app.authenticate }, async (req) => {
    const r = await app.db.query<PlaceRow>(`SELECT ${COLUMNS} FROM places WHERE org_id = $1 ORDER BY name`, [req.authUser.orgId]);
    return { places: r.rows.map(view) };
  });

  app.post('/places', write, async (req, reply) => {
    const b = PlaceBody.parse(req.body);
    const r = await app.db.query<PlaceRow>(
      `INSERT INTO places (org_id, name, kind, lat, lng, radius_m, address, notes, can_start_shift, can_end_shift, quick_pickup)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) RETURNING ${COLUMNS}`,
      [req.authUser.orgId, b.name, b.kind, b.lat, b.lng, b.radiusM, b.address ?? null, b.notes ?? null,
       b.canStartShift, b.canEndShift, b.quickPickup],
    );
    return reply.code(201).send({ place: view(r.rows[0]!) });
  });

  app.get('/places/:id', { preHandler: app.authenticate }, async (req) => {
    const { id } = IdParams.parse(req.params);
    const r = await app.db.query<PlaceRow>(`SELECT ${COLUMNS} FROM places WHERE id = $1 AND org_id = $2`, [id, req.authUser.orgId]);
    if (!r.rows[0]) throw new HttpError(404, 'not_found');
    return { place: view(r.rows[0]) };
  });

  app.patch('/places/:id', write, async (req) => {
    const { id } = IdParams.parse(req.params);
    const b = PlacePatch.parse(req.body);
    const row = await updateRow<PlaceRow>(
      app.db, 'places', id, req.authUser.orgId,
      {
        name: b.name, kind: b.kind, lat: b.lat, lng: b.lng, radius_m: b.radiusM,
        address: b.address, notes: b.notes,
        can_start_shift: b.canStartShift, can_end_shift: b.canEndShift, quick_pickup: b.quickPickup,
      },
      COLUMNS,
    );
    return { place: view(row) };
  });

  app.delete('/places/:id', write, async (req, reply) => {
    const { id } = IdParams.parse(req.params);
    const r = await app.db.query('DELETE FROM places WHERE id = $1 AND org_id = $2 RETURNING id', [id, req.authUser.orgId]);
    if (!r.rows[0]) throw new HttpError(404, 'not_found');
    return reply.code(204).send();
  });
}
