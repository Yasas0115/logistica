import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { insideCircle } from '../geo.js';
import { HttpError, uuid } from '../util.js';
import { driverOnly, legView, mustBeActive, openShiftOf, type Row } from '../shifts/common.js';
import { publishDelivery } from '../deliveries/publish.js';

const lat = z.number().min(-90).max(90);
const lng = z.number().min(-180).max(180);

// A leg goes to a saved place, to any point with a label (a customer's gate, a roadside stop),
// or to a delivery that dispatch put on this shift.
const LegBody = z
  .object({
    deliveryId: uuid.optional(),
    toPlaceId: uuid.optional(),
    toLat: lat.optional(),
    toLng: lng.optional(),
    toLabel: z.string().trim().min(2).max(120).optional(),
    purpose: z.enum(['delivery', 'pickup', 'transfer', 'return', 'other']).default('other'),
  })
  .refine((b) => b.deliveryId || b.toPlaceId || (b.toLat != null && b.toLng != null && b.toLabel), {
    message: 'Give a delivery, a place, or a latitude, longitude and label',
  });

const ArriveBody = z.object({
  lat, lng,
  accuracyM: z.number().min(0).max(10_000).optional(),
  // Shown to the customer when this leg was a delivery, for example "Left with Rita, back door".
  note: z.string().trim().max(200).optional(),
});

export async function legRoutes(app: FastifyInstance) {
  const driver = { preHandler: driverOnly(app) };

  // Legs form a chain: each one starts where the previous one ended, so a day can go
  // yard, warehouse, port, company, another company, yard, in any order.
  app.post('/shifts/current/legs', driver, async (req, reply) => {
    const b = LegBody.parse(req.body);
    const leg = await app.db.tx(async (q) => {
      const s = await openShiftOf(q, req.authUser.id, true);
      mustBeActive(s);
      const active = await q.query("SELECT 1 FROM legs WHERE shift_id = $1 AND status = 'active'", [s.id]);
      if (active.rows[0]) throw new HttpError(409, 'leg_active', 'Arrive at the current stop before starting the next leg');

      let to: { placeId: string | null; label: string; lat: number; lng: number };
      let purpose = b.purpose;
      let deliveryId: string | null = null;
      if (b.deliveryId) {
        const d = (await q.query('SELECT * FROM deliveries WHERE id = $1 AND org_id = $2 FOR UPDATE', [b.deliveryId, s.org_id])).rows[0];
        if (!d || d.shift_id !== s.id) throw new HttpError(400, 'invalid_delivery', 'That delivery is not on your shift');
        if (d.status !== 'assigned') throw new HttpError(409, 'delivery_not_ready', 'That delivery is already on its way or finished');
        to = { placeId: null, label: d.customer_name, lat: d.lat, lng: d.lng };
        purpose = 'delivery';
        deliveryId = d.id;
      } else if (b.toPlaceId) {
        const p = (await q.query('SELECT id, name, lat, lng FROM places WHERE id = $1 AND org_id = $2', [b.toPlaceId, s.org_id])).rows[0];
        if (!p) throw new HttpError(400, 'invalid_place', 'That place does not exist');
        to = { placeId: p.id, label: p.name, lat: p.lat, lng: p.lng };
      } else {
        to = { placeId: null, label: b.toLabel!, lat: b.toLat!, lng: b.toLng! };
      }

      // The chain continues from where the last finished leg ended, or from the start place.
      const last = (await q.query("SELECT * FROM legs WHERE shift_id = $1 AND status = 'done' ORDER BY seq DESC LIMIT 1", [s.id])).rows[0];
      let from: { placeId: string | null; label: string; lat: number; lng: number };
      if (last) {
        from = { placeId: last.to_place_id, label: last.to_label, lat: last.to_lat, lng: last.to_lng };
      } else {
        const sp = s.start_place_id
          ? (await q.query('SELECT name FROM places WHERE id = $1', [s.start_place_id])).rows[0]
          : null;
        from = { placeId: s.start_place_id, label: sp?.name ?? 'Start', lat: s.start_lat, lng: s.start_lng };
      }

      const seq = ((await q.query('SELECT COALESCE(MAX(seq), 0) + 1 AS n FROM legs WHERE shift_id = $1', [s.id])).rows[0] as Row).n;
      const r = await q.query(
        `INSERT INTO legs (shift_id, seq, purpose, from_place_id, from_label, from_lat, from_lng,
           to_place_id, to_label, to_lat, to_lng, delivery_id)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12) RETURNING *`,
        [s.id, seq, purpose, from.placeId, from.label, from.lat, from.lng, to.placeId, to.label, to.lat, to.lng, deliveryId],
      );
      if (deliveryId) {
        await q.query("UPDATE deliveries SET status = 'on_the_way', on_the_way_at = now() WHERE id = $1", [deliveryId]);
      }
      return { row: r.rows[0]!, orgId: s.org_id as string, shiftId: s.id as string, deliveryId };
    });
    app.realtime.toBoard(leg.orgId, 'leg:updated', { shiftId: leg.shiftId, leg: legView(leg.row) });
    if (leg.deliveryId) await publishDelivery(app, leg.deliveryId);
    return reply.code(201).send({ leg: legView(leg.row) });
  });

  app.post('/shifts/current/legs/current/arrive', driver, async (req) => {
    const b = ArriveBody.parse(req.body);
    const leg = await app.db.tx(async (q) => {
      const s = await openShiftOf(q, req.authUser.id, true);
      mustBeActive(s);
      const l = (await q.query("SELECT * FROM legs WHERE shift_id = $1 AND status = 'active' FOR UPDATE", [s.id])).rows[0];
      if (!l) throw new HttpError(404, 'no_active_leg', 'You are not on a leg right now');
      // Arriving is never blocked by GPS. We only record whether the driver was really at the place.
      const inside = insideCircle(b.lat, b.lng, { lat: l.to_lat, lng: l.to_lng, radius_m: await radiusOf(q, l) }, b.accuracyM);
      const r = await q.query(
        `UPDATE legs SET status = 'done', ended_at = now(), arrive_lat = $2, arrive_lng = $3, arrived_inside = $4
         WHERE id = $1 RETURNING *`,
        [l.id, b.lat, b.lng, inside],
      );
      // Arriving at a customer's stop is the delivery.
      if (l.delivery_id) {
        await q.query(
          "UPDATE deliveries SET status = 'delivered', delivered_at = now(), delivered_note = $2 WHERE id = $1 AND status = 'on_the_way'",
          [l.delivery_id, b.note ?? null],
        );
      }
      return { row: r.rows[0]!, orgId: s.org_id as string, shiftId: s.id as string, deliveryId: (l.delivery_id as string | null) ?? null };
    });
    app.realtime.toBoard(leg.orgId, 'leg:updated', { shiftId: leg.shiftId, leg: legView(leg.row) });
    if (leg.deliveryId) await publishDelivery(app, leg.deliveryId);
    return { leg: legView(leg.row) };
  });

  // Cancelled legs keep the distance already driven. The next leg continues from the last completed stop.
  app.post('/shifts/current/legs/current/cancel', driver, async (req) => {
    const leg = await app.db.tx(async (q) => {
      const s = await openShiftOf(q, req.authUser.id, true);
      mustBeActive(s);
      const r = await q.query(
        "UPDATE legs SET status = 'cancelled', ended_at = now() WHERE shift_id = $1 AND status = 'active' RETURNING *",
        [s.id],
      );
      if (!r.rows[0]) throw new HttpError(404, 'no_active_leg', 'You are not on a leg right now');
      // A cancelled stop goes back to waiting on this shift, still in the same order.
      const deliveryId = (r.rows[0].delivery_id as string | null) ?? null;
      if (deliveryId) {
        await q.query("UPDATE deliveries SET status = 'assigned', on_the_way_at = NULL WHERE id = $1 AND status = 'on_the_way'", [deliveryId]);
      }
      return { row: r.rows[0]!, orgId: s.org_id as string, shiftId: s.id as string, deliveryId };
    });
    app.realtime.toBoard(leg.orgId, 'leg:updated', { shiftId: leg.shiftId, leg: legView(leg.row) });
    if (leg.deliveryId) await publishDelivery(app, leg.deliveryId);
    return { leg: legView(leg.row) };
  });

  async function radiusOf(q: { query: typeof app.db.query }, leg: Row): Promise<number> {
    if (!leg.to_place_id) return 100;
    const p = (await q.query<{ radius_m: number }>('SELECT radius_m FROM places WHERE id = $1', [leg.to_place_id])).rows[0];
    return p?.radius_m ?? 100;
  }
}
