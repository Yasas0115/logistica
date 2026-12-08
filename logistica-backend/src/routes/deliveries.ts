import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { randomToken, sha256 } from '../auth/crypto.js';
import { HttpError, normalizePhone, uuid } from '../util.js';
import { VIEWER_PERMISSIONS, driverOnly, openShiftOf, type Row } from '../shifts/common.js';
import { publishShift } from '../realtime.js';
import {
  DELIVERY_SELECT, LINK_DAYS_AFTER_END, crewView, deliveryView, trackingView,
} from '../deliveries/common.js';
import { publishDelivery } from '../deliveries/publish.js';

const lat = z.number().min(-90).max(90);
const lng = z.number().min(-180).max(180);
const text = (max: number) => z.string().trim().max(max);
const phone = z
  .string()
  .trim()
  .transform((v, ctx) => {
    const p = normalizePhone(v);
    if (!p) ctx.addIssue({ code: 'custom', message: 'Not a valid phone number' });
    return p ?? v;
  });

const CreateBody = z
  .object({
    customerName: text(120).min(2),
    customerPhone: phone.optional(),
    items: text(300).optional(),
    address: text(200).optional(),
    lat: lat.optional(),
    lng: lng.optional(),
    driverNote: text(200).optional(),
  })
  .refine((b) => (b.lat == null) === (b.lng == null), { message: 'Give both latitude and longitude, or neither' });

const PatchBody = z
  .object({
    customerName: text(120).min(2),
    customerPhone: phone.nullable(),
    items: text(300).nullable(),
    address: text(200).nullable(),
    lat, lng,
    driverNote: text(200).nullable(),
  })
  .partial()
  .refine((b) => (b.lat == null) === (b.lng == null), { message: 'Give both latitude and longitude, or neither' });

const ListQuery = z.object({
  status: z.enum(['awaiting_location', 'unassigned', 'assigned', 'on_the_way', 'delivered', 'cancelled', 'open']).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(100),
});

const AssignBody = z.object({ shiftId: uuid });

const LocationBody = z.object({
  lat, lng,
  accuracyM: z.number().min(0).max(100_000).optional(),
  address: text(200).optional(),
  note: text(200).optional(),
});
const FeedbackBody = z.object({ rating: z.number().int().min(1).max(5), comment: text(500).optional() });

export async function deliveryRoutes(app: FastifyInstance) {
  const viewer = { preHandler: app.requirePermission(...VIEWER_PERMISSIONS) };
  const write = { preHandler: app.requirePermission('deliveries.manage') };
  const assigner = { preHandler: app.requirePermission('deliveries.manage', 'crew.assign') };
  const driver = { preHandler: driverOnly(app) };

  const linkOf = (token: string) => `${app.config.publicWebUrl}/t/${token}`;

  async function load(id: string, orgId: string): Promise<Row> {
    const d = (await app.db.query(`${DELIVERY_SELECT} WHERE d.id = $1 AND d.org_id = $2`, [id, orgId])).rows[0];
    if (!d) throw new HttpError(404, 'not_found');
    return d;
  }
  const idParam = (req: { params: unknown }) => z.object({ id: uuid }).parse(req.params).id;
  const isOpen = (d: Row) => d.status !== 'delivered' && d.status !== 'cancelled';

  // ---- Dispatch ----

  app.get('/deliveries', viewer, async (req) => {
    const q = ListQuery.parse(req.query);
    const where = q.status === 'open'
      ? "d.status NOT IN ('delivered', 'cancelled')"
      : q.status ? 'd.status = $2' : 'true';
    const r = await app.db.query(
      `${DELIVERY_SELECT} WHERE d.org_id = $1 AND ${where} ORDER BY d.created_at DESC, d.ref_no DESC LIMIT ${q.limit}`,
      q.status && q.status !== 'open' ? [req.authUser.orgId, q.status] : [req.authUser.orgId],
    );
    return { deliveries: r.rows.map(deliveryView) };
  });

  app.get('/deliveries/:id', viewer, async (req) => ({
    delivery: deliveryView(await load(idParam(req), req.authUser.orgId)),
  }));

  // The link is shown once, here. Only its hash is stored, so a lost link is replaced, not recovered.
  app.post('/deliveries', write, async (req, reply) => {
    const b = CreateBody.parse(req.body);
    const token = randomToken();
    const id = await app.db.tx(async (q) => {
      // Serialises numbering inside one organisation.
      await q.query('SELECT 1 FROM organizations WHERE id = $1 FOR UPDATE', [req.authUser.orgId]);
      const next = (await q.query<{ n: number }>(
        'SELECT COALESCE(MAX(ref_no), 2040) + 1 AS n FROM deliveries WHERE org_id = $1', [req.authUser.orgId],
      )).rows[0]!.n;
      const r = await q.query<{ id: string }>(
        `INSERT INTO deliveries (org_id, ref_no, customer_name, customer_phone, items, status, address, lat, lng,
           driver_note, token_hash, created_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12) RETURNING id`,
        [
          req.authUser.orgId, next, b.customerName, b.customerPhone ?? null, b.items ?? null,
          b.lat == null ? 'awaiting_location' : 'unassigned', b.address ?? null, b.lat ?? null, b.lng ?? null,
          b.driverNote ?? null, sha256(token), req.authUser.id,
        ],
      );
      return r.rows[0]!.id;
    });
    await publishDelivery(app, id, 'delivery:created');
    return reply.code(201).send({
      delivery: deliveryView(await load(id, req.authUser.orgId)),
      trackingUrl: linkOf(token),
    });
  });

  app.patch('/deliveries/:id', write, async (req) => {
    const id = idParam(req);
    const b = PatchBody.parse(req.body);
    await app.db.tx(async (q) => {
      const d = (await q.query('SELECT * FROM deliveries WHERE id = $1 AND org_id = $2 FOR UPDATE', [id, req.authUser.orgId])).rows[0];
      if (!d) throw new HttpError(404, 'not_found');
      if (!isOpen(d)) throw new HttpError(409, 'delivery_closed', 'This delivery is finished');
      if (b.lat != null && d.status === 'on_the_way') {
        throw new HttpError(409, 'on_the_way', 'The driver is already on the way. Cancel the stop first to move the drop-off');
      }
      const cols: Record<string, unknown> = {
        customer_name: b.customerName, customer_phone: b.customerPhone, items: b.items, address: b.address,
        lat: b.lat, lng: b.lng, driver_note: b.driverNote,
      };
      const entries = Object.entries(cols).filter(([, v]) => v !== undefined);
      if (entries.length === 0) throw new HttpError(400, 'nothing_to_update');
      if (b.lat != null && d.status === 'awaiting_location') {
        entries.push(['status', 'unassigned']);
      }
      await q.query(
        `UPDATE deliveries SET ${entries.map(([c], i) => `${c} = $${i + 2}`).join(', ')} WHERE id = $1`,
        [id, ...entries.map(([, v]) => v)],
      );
    });
    await publishDelivery(app, id);
    return { delivery: deliveryView(await load(id, req.authUser.orgId)) };
  });

  // The customer shared a point. Using it moves the drop-off there, and the driver's leg with it.
  app.post('/deliveries/:id/accept-location', write, async (req) => {
    const id = idParam(req);
    let shiftId: string | null = null;
    await app.db.tx(async (q) => {
      const d = (await q.query('SELECT * FROM deliveries WHERE id = $1 AND org_id = $2 FOR UPDATE', [id, req.authUser.orgId])).rows[0];
      if (!d) throw new HttpError(404, 'not_found');
      if (!isOpen(d)) throw new HttpError(409, 'delivery_closed', 'This delivery is finished');
      if (!d.proposed_at) throw new HttpError(409, 'no_proposal', 'The customer has not shared a location');
      await q.query(
        `UPDATE deliveries SET lat = proposed_lat, lng = proposed_lng,
           address = COALESCE(proposed_address, address), driver_note = COALESCE(proposed_note, driver_note),
           status = CASE WHEN status = 'awaiting_location' THEN 'unassigned' ELSE status END,
           proposed_lat = NULL, proposed_lng = NULL, proposed_accuracy_m = NULL, proposed_address = NULL,
           proposed_note = NULL, proposed_at = NULL
         WHERE id = $1`,
        [id],
      );
      if (d.status === 'on_the_way') {
        await q.query("UPDATE legs SET to_lat = $2, to_lng = $3 WHERE delivery_id = $1 AND status = 'active'", [id, d.proposed_lat, d.proposed_lng]);
        shiftId = d.shift_id;
      }
    });
    await publishDelivery(app, id);
    if (shiftId) await publishShift(app, shiftId);
    return { delivery: deliveryView(await load(id, req.authUser.orgId)) };
  });

  // "Ask again": drop what the customer shared and let them pick another point.
  app.post('/deliveries/:id/reject-location', write, async (req) => {
    const id = idParam(req);
    const r = await app.db.query(
      `UPDATE deliveries SET proposed_lat = NULL, proposed_lng = NULL, proposed_accuracy_m = NULL,
         proposed_address = NULL, proposed_note = NULL, proposed_at = NULL
       WHERE id = $1 AND org_id = $2 AND proposed_at IS NOT NULL RETURNING id`,
      [id, req.authUser.orgId],
    );
    if (!r.rows[0]) throw new HttpError(409, 'no_proposal', 'The customer has not shared a location');
    await publishDelivery(app, id);
    return { delivery: deliveryView(await load(id, req.authUser.orgId)) };
  });

  // Put the delivery on a driver's open shift, as the last stop. Dispatch decides the order by when it assigns.
  app.post('/deliveries/:id/assign', assigner, async (req) => {
    const id = idParam(req);
    const { shiftId } = AssignBody.parse(req.body);
    await app.db.tx(async (q) => {
      const d = (await q.query('SELECT * FROM deliveries WHERE id = $1 AND org_id = $2 FOR UPDATE', [id, req.authUser.orgId])).rows[0];
      if (!d) throw new HttpError(404, 'not_found');
      if (d.status === 'awaiting_location') throw new HttpError(409, 'no_location', 'Confirm the drop-off location first');
      if (d.status !== 'unassigned' && d.status !== 'assigned') {
        throw new HttpError(409, 'not_assignable', 'This delivery is already on the road or finished');
      }
      const s = (await q.query("SELECT id FROM shifts WHERE id = $1 AND org_id = $2 AND status = 'active'", [shiftId, req.authUser.orgId])).rows[0];
      if (!s) throw new HttpError(400, 'invalid_shift', 'That shift is not on the road');
      if (d.shift_id === shiftId) return;
      const seq = (await q.query<{ n: number }>('SELECT COALESCE(MAX(stop_seq), 0) + 1 AS n FROM deliveries WHERE shift_id = $1', [shiftId])).rows[0]!.n;
      await q.query("UPDATE deliveries SET status = 'assigned', shift_id = $2, stop_seq = $3 WHERE id = $1", [id, shiftId, seq]);
    });
    await publishDelivery(app, id);
    return { delivery: deliveryView(await load(id, req.authUser.orgId)) };
  });

  app.post('/deliveries/:id/unassign', assigner, async (req) => {
    const id = idParam(req);
    const r = await app.db.query(
      `UPDATE deliveries SET status = 'unassigned', shift_id = NULL, stop_seq = NULL
       WHERE id = $1 AND org_id = $2 AND status = 'assigned' RETURNING id`,
      [id, req.authUser.orgId],
    );
    if (!r.rows[0]) throw new HttpError(409, 'not_unassignable', 'Only a delivery waiting on a shift can be taken off it');
    await publishDelivery(app, id);
    return { delivery: deliveryView(await load(id, req.authUser.orgId)) };
  });

  app.post('/deliveries/:id/cancel', write, async (req) => {
    const id = idParam(req);
    let shiftId: string | null = null;
    await app.db.tx(async (q) => {
      const d = (await q.query('SELECT * FROM deliveries WHERE id = $1 AND org_id = $2 FOR UPDATE', [id, req.authUser.orgId])).rows[0];
      if (!d) throw new HttpError(404, 'not_found');
      if (!isOpen(d)) throw new HttpError(409, 'delivery_closed', 'This delivery is finished');
      if (d.status === 'on_the_way') {
        // The driver is heading there: end that leg so the app returns to choosing the next stop.
        await q.query("UPDATE legs SET status = 'cancelled', ended_at = now() WHERE delivery_id = $1 AND status = 'active'", [id]);
        shiftId = d.shift_id;
      }
      await q.query("UPDATE deliveries SET status = 'cancelled', cancelled_at = now(), shift_id = NULL, stop_seq = NULL WHERE id = $1", [id]);
    });
    await publishDelivery(app, id);
    if (shiftId) await publishShift(app, shiftId);
    return { delivery: deliveryView(await load(id, req.authUser.orgId)) };
  });

  // A new secret for a customer who lost their link. The old one stops working.
  app.post('/deliveries/:id/link', write, async (req) => {
    const id = idParam(req);
    const token = randomToken();
    const r = await app.db.query(
      "UPDATE deliveries SET token_hash = $3, link_opened_at = NULL WHERE id = $1 AND org_id = $2 AND status NOT IN ('delivered', 'cancelled') RETURNING id",
      [id, req.authUser.orgId, sha256(token)],
    );
    if (!r.rows[0]) throw new HttpError(409, 'delivery_closed', 'This delivery is finished');
    return { trackingUrl: linkOf(token) };
  });

  // ---- Driver ----

  // The stops dispatch put on this shift, in the order to drive them.
  app.get('/shifts/current/deliveries', driver, async (req) => {
    const s = await openShiftOf(app.db, req.authUser.id);
    const r = await app.db.query(
      "SELECT * FROM deliveries WHERE shift_id = $1 AND status IN ('assigned', 'on_the_way') ORDER BY stop_seq",
      [s.id],
    );
    return { deliveries: r.rows.map(crewView) };
  });

  // ---- Customer: no account, only the secret in the link ----

  const slow = { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } };
  const fast = { config: { rateLimit: { max: 120, timeWindow: '1 minute' } } };

  async function byToken(token: string): Promise<Row> {
    // Tokens are 43 URL-safe characters. Anything else cannot be one of ours.
    if (!/^[A-Za-z0-9_-]{43}$/.test(token)) throw new HttpError(404, 'link_ended', 'This tracking link has ended');
    const d = (
      await app.db.query(
        `SELECT * FROM deliveries WHERE token_hash = $1
           AND (status NOT IN ('delivered', 'cancelled')
                OR COALESCE(delivered_at, cancelled_at) > now() - interval '${LINK_DAYS_AFTER_END} days')`,
        [sha256(token)],
      )
    ).rows[0];
    if (!d) throw new HttpError(404, 'link_ended', 'This tracking link has ended');
    return d;
  }
  const tokenParam = (req: { params: unknown }) => z.object({ token: z.string().max(100) }).parse(req.params).token;

  app.get('/public/track/:token', fast, async (req, reply) => {
    const d = await byToken(tokenParam(req));
    if (!d.link_opened_at) {
      await app.db.query('UPDATE deliveries SET link_opened_at = now() WHERE id = $1', [d.id]);
      await publishDelivery(app, d.id);
    }
    void reply.header('cache-control', 'no-store');
    return trackingView(app.db, d);
  });

  // The customer's pin. It waits for dispatch to accept it, so a stranger with a link cannot redirect a vehicle.
  app.post('/public/track/:token/location', slow, async (req, reply) => {
    const d = await byToken(tokenParam(req));
    if (!isOpen(d)) throw new HttpError(409, 'delivery_closed', 'This delivery is finished');
    const b = LocationBody.parse(req.body);
    await app.db.query(
      `UPDATE deliveries SET proposed_lat = $2, proposed_lng = $3, proposed_accuracy_m = $4, proposed_address = $5,
         proposed_note = $6, proposed_at = now() WHERE id = $1`,
      [d.id, b.lat, b.lng, b.accuracyM ?? null, b.address ?? null, b.note ?? null],
    );
    await publishDelivery(app, d.id);
    const fresh = (await app.db.query('SELECT * FROM deliveries WHERE id = $1', [d.id])).rows[0]!;
    void reply.code(200).header('cache-control', 'no-store');
    return trackingView(app.db, fresh);
  });

  app.post('/public/track/:token/feedback', slow, async (req, reply) => {
    const d = await byToken(tokenParam(req));
    if (d.status !== 'delivered') throw new HttpError(409, 'not_delivered', 'You can rate a delivery once it has arrived');
    const b = FeedbackBody.parse(req.body);
    const r = await app.db.query(
      'UPDATE deliveries SET rating = $2, feedback = $3, feedback_at = now() WHERE id = $1 AND rating IS NULL RETURNING id',
      [d.id, b.rating, b.comment || null],
    );
    if (!r.rows[0]) throw new HttpError(409, 'already_sent', 'You have already sent feedback');
    await publishDelivery(app, d.id);
    const fresh = (await app.db.query('SELECT * FROM deliveries WHERE id = $1', [d.id])).rows[0]!;
    void reply.header('cache-control', 'no-store');
    return trackingView(app.db, fresh);
  });
}
