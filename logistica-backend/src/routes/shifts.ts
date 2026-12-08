import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { insideCircle } from '../geo.js';
import { HttpError, isoDate, uuid } from '../util.js';
import { isUniqueViolation } from './sql.js';
import { publishShift } from '../realtime.js';
import { publishDelivery } from '../deliveries/publish.js';
import {
  SHIFT_SELECT, VIEWER_PERMISSIONS, closeShift, driverOnly, mustBeActive, openShiftOf, shiftDetail, shiftView,
} from '../shifts/common.js';

const lat = z.number().min(-90).max(90);
const lng = z.number().min(-180).max(180);
const accuracy = z.number().min(0).max(10_000).optional();
const pct = z.number().int().min(0).max(100);

const StartBody = z.object({
  vehicleId: uuid,
  helperId: uuid.nullish(),
  lat, lng, accuracyM: accuracy,
  odometerKm: z.number().int().min(0).max(5_000_000),
  fuelPct: pct,
});

const HandoverBody = z.object({
  lat, lng, accuracyM: accuracy,
  odometerKm: z.number().int().min(0).max(5_000_000),
  fuelPct: pct,
  keysHandedOver: z.boolean(),
  bay: z.string().trim().max(40).nullish(),
  notes: z.string().trim().max(1000).nullish(),
});

const RejectBody = z.object({ reason: z.string().trim().min(3).max(500) });
const IdParams = z.object({ id: uuid });
const ListQuery = z.object({
  status: z.enum(['open', 'closed', 'all']).default('open'),
  date: isoDate.optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
});

export async function shiftRoutes(app: FastifyInstance) {
  const driver = { preHandler: driverOnly(app) };
  const viewer = { preHandler: app.requirePermission(...VIEWER_PERMISSIONS) };
  const acceptor = { preHandler: app.requirePermission('crew.assign') };

  // ---- Driver ----

  app.post('/shifts', driver, async (req, reply) => {
    const b = StartBody.parse(req.body);
    const me = req.authUser;

    const vehicle = (
      await app.db.query<{ id: string; active: boolean; odometer_km: number }>(
        'SELECT id, active, odometer_km FROM vehicles WHERE id = $1 AND org_id = $2',
        [b.vehicleId, me.orgId],
      )
    ).rows[0];
    if (!vehicle) throw new HttpError(404, 'vehicle_not_found');
    if (!vehicle.active) throw new HttpError(409, 'vehicle_inactive', 'This vehicle is not in service');
    if (b.odometerKm < vehicle.odometer_km) {
      throw new HttpError(400, 'odometer_too_low', `The vehicle was last recorded at ${vehicle.odometer_km} km`);
    }

    if (b.helperId) {
      const h = await app.db.query("SELECT 1 FROM users WHERE id = $1 AND org_id = $2 AND role = 'helper' AND status = 'active'", [
        b.helperId, me.orgId,
      ]);
      if (!h.rows[0]) throw new HttpError(400, 'invalid_helper', 'That helper does not exist');
    }

    // A shift starts at a start place. Until the company has set one up, any location works.
    const starts = (
      await app.db.query<{ id: string; name: string; lat: number; lng: number; radius_m: number }>(
        'SELECT id, name, lat, lng, radius_m FROM places WHERE org_id = $1 AND can_start_shift',
        [me.orgId],
      )
    ).rows;
    const startPlace = starts.find((p) => insideCircle(b.lat, b.lng, p, b.accuracyM));
    if (starts.length > 0 && !startPlace) {
      throw new HttpError(400, 'not_at_start_place', `Start your shift at: ${starts.map((p) => p.name).join(', ')}`);
    }

    try {
      const id = await app.db.tx(async (q) => {
        const r = await q.query<{ id: string }>(
          `INSERT INTO shifts (org_id, driver_id, helper_id, vehicle_id, start_place_id, start_lat, start_lng,
             start_odometer_km, start_fuel_pct, anchor_lat, anchor_lng, anchor_at, pos_lat, pos_lng, pos_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $6, $7, now(), $6, $7, now())
           RETURNING id`,
          [me.orgId, me.id, b.helperId ?? null, b.vehicleId, startPlace?.id ?? null, b.lat, b.lng, b.odometerKm, b.fuelPct],
        );
        return r.rows[0]!.id;
      });
      await publishShift(app, id, 'shift:started');
      return reply.code(201).send(await shiftDetail(app.db, id));
    } catch (err) {
      if (isUniqueViolation(err)) {
        const mine = await app.db.query("SELECT 1 FROM shifts WHERE driver_id = $1 AND status <> 'closed'", [me.id]);
        throw new HttpError(
          409,
          mine.rows[0] ? 'shift_already_open' : 'vehicle_in_use',
          mine.rows[0] ? 'You already have a shift in progress' : 'This vehicle is on another shift',
        );
      }
      throw err;
    }
  });

  // What the start-shift screen offers: vehicles and helpers that are free right now.
  app.get('/shifts/start-options', driver, async (req) => {
    const orgId = req.authUser.orgId;
    const vehicles = await app.db.query(
      `SELECT v.id, v.plate, v.make_model, v.type, v.odometer_km, v.fuel_type
       FROM vehicles v
       WHERE v.org_id = $1 AND v.active
         AND NOT EXISTS (SELECT 1 FROM shifts s WHERE s.vehicle_id = v.id AND s.status <> 'closed')
       ORDER BY v.plate`,
      [orgId],
    );
    const helpers = await app.db.query(
      `SELECT u.id, u.name FROM users u
       WHERE u.org_id = $1 AND u.role = 'helper' AND u.status = 'active'
         AND NOT EXISTS (SELECT 1 FROM shifts s WHERE s.helper_id = u.id AND s.status <> 'closed')
       ORDER BY u.name`,
      [orgId],
    );
    return {
      vehicles: vehicles.rows.map((v) => ({
        id: v.id, plate: v.plate, makeModel: v.make_model, type: v.type, fuelType: v.fuel_type, odometerKm: v.odometer_km,
      })),
      helpers: helpers.rows.map((h) => ({ id: h.id, name: h.name })),
    };
  });

  app.get('/shifts/current', driver, async (req) => {
    const s = await openShiftOf(app.db, req.authUser.id);
    return shiftDetail(app.db, s.id);
  });

  app.get('/shifts/mine', driver, async (req) => {
    const { limit } = ListQuery.parse(req.query);
    const r = await app.db.query(`${SHIFT_SELECT} WHERE s.driver_id = $1 ORDER BY s.started_at DESC LIMIT $2`, [req.authUser.id, limit]);
    return { shifts: r.rows.map(shiftView) };
  });

  // Handing over ends the driver's responsibility, but only once the vehicle is parked in a yard.
  // Parked anywhere else, the shift stays open and tracked until a manager accepts it.
  app.post('/shifts/current/handover', driver, async (req) => {
    const b = HandoverBody.parse(req.body);
    let released: string[] = [];
    const out = await app.db.tx(async (q) => {
      const s = await openShiftOf(q, req.authUser.id, true);
      mustBeActive(s);
      const active = await q.query("SELECT 1 FROM legs WHERE shift_id = $1 AND status = 'active'", [s.id]);
      if (active.rows[0]) throw new HttpError(409, 'leg_active', 'Finish the current leg (arrive) before handing over');
      if (b.odometerKm < s.start_odometer_km) {
        throw new HttpError(400, 'odometer_too_low', `The shift started at ${s.start_odometer_km} km`);
      }

      const yards = (
        await q.query<{ id: string; lat: number; lng: number; radius_m: number }>(
          'SELECT id, lat, lng, radius_m FROM places WHERE org_id = $1 AND can_end_shift',
          [s.org_id],
        )
      ).rows;
      const yard = yards.find((p) => insideCircle(b.lat, b.lng, p, b.accuracyM));

      await q.query(
        `UPDATE shifts SET handover_at = now(), end_lat = $2, end_lng = $3, end_odometer_km = $4, end_fuel_pct = $5,
           keys_handed_over = $6, bay = $7, handover_notes = $8, parked_place_id = $9, reject_reason = NULL
         WHERE id = $1`,
        [s.id, b.lat, b.lng, b.odometerKm, b.fuelPct, b.keysHandedOver, b.bay ?? null, b.notes ?? null, yard?.id ?? null],
      );
      const updated = { ...s, end_odometer_km: b.odometerKm };
      if (yard) released = await closeShift(q, updated, null);
      else await q.query("UPDATE shifts SET status = 'pending_acceptance' WHERE id = $1", [s.id]);
      return s.id as string;
    });
    await publishShift(app, out);
    for (const d of released) await publishDelivery(app, d);
    return shiftDetail(app.db, out);
  });

  // ---- Managers ----

  app.get('/shifts', viewer, async (req) => {
    const q = ListQuery.parse(req.query);
    const params: unknown[] = [req.authUser.orgId];
    let where = 's.org_id = $1';
    if (q.status === 'open') where += " AND s.status <> 'closed'";
    if (q.status === 'closed') where += " AND s.status = 'closed'";
    if (q.date) {
      params.push(q.date);
      where += ` AND (s.started_at AT TIME ZONE (SELECT timezone FROM organizations WHERE id = s.org_id))::date = $${params.length}::date`;
    }
    params.push(q.limit);
    const r = await app.db.query(`${SHIFT_SELECT} WHERE ${where} ORDER BY s.started_at DESC LIMIT $${params.length}`, params);
    return { shifts: r.rows.map(shiftView) };
  });

  async function readableShift(req: { authUser: { id: string; orgId: string; permissions: string[] } }, id: string) {
    const s = (await app.db.query('SELECT org_id, driver_id FROM shifts WHERE id = $1', [id])).rows[0];
    if (!s || s.org_id !== req.authUser.orgId) throw new HttpError(404, 'not_found');
    const isViewer = VIEWER_PERMISSIONS.some((p) => req.authUser.permissions.includes(p));
    if (!isViewer && s.driver_id !== req.authUser.id) throw new HttpError(404, 'not_found');
  }

  app.get('/shifts/:id', { preHandler: app.authenticate }, async (req) => {
    const { id } = IdParams.parse(req.params);
    await readableShift(req, id);
    return shiftDetail(app.db, id);
  });

  app.get('/shifts/:id/track', { preHandler: app.authenticate }, async (req) => {
    const { id } = IdParams.parse(req.params);
    await readableShift(req, id);
    const r = await app.db.query<{ lat: number; lng: number; recorded_at: Date; leg_id: string | null }>(
      `SELECT lat, lng, recorded_at, leg_id FROM location_pings
       WHERE shift_id = $1 AND verdict = 'accepted' ORDER BY recorded_at, id LIMIT 20000`,
      [id],
    );
    return { points: r.rows.map((p) => ({ lat: p.lat, lng: p.lng, at: p.recorded_at, legId: p.leg_id })) };
  });

  app.post('/shifts/:id/handover/accept', acceptor, async (req) => {
    const { id } = IdParams.parse(req.params);
    let released: string[] = [];
    const driverId = await app.db.tx(async (q) => {
      const s = (await q.query('SELECT * FROM shifts WHERE id = $1 AND org_id = $2 FOR UPDATE', [id, req.authUser.orgId])).rows[0];
      if (!s) throw new HttpError(404, 'not_found');
      if (s.status !== 'pending_acceptance') throw new HttpError(409, 'not_pending', 'This shift is not waiting for acceptance');
      released = await closeShift(q, s, req.authUser.id);
      return s.driver_id as string;
    });
    await publishShift(app, id);
    for (const d of released) await publishDelivery(app, d);
    app.realtime.toUser(driverId, 'handover:accepted', { shiftId: id });
    return shiftDetail(app.db, id);
  });

  // Sends the driver back on the clock, for example when the vehicle was parked somewhere unsafe.
  app.post('/shifts/:id/handover/reject', acceptor, async (req) => {
    const { id } = IdParams.parse(req.params);
    const { reason } = RejectBody.parse(req.body);
    const driverId = await app.db.tx(async (q) => {
      const s = (await q.query('SELECT * FROM shifts WHERE id = $1 AND org_id = $2 FOR UPDATE', [id, req.authUser.orgId])).rows[0];
      if (!s) throw new HttpError(404, 'not_found');
      if (s.status !== 'pending_acceptance') throw new HttpError(409, 'not_pending', 'This shift is not waiting for acceptance');
      await q.query(
        `UPDATE shifts SET status = 'active', handover_at = NULL, end_lat = NULL, end_lng = NULL, end_odometer_km = NULL,
           end_fuel_pct = NULL, keys_handed_over = NULL, bay = NULL, handover_notes = NULL, parked_place_id = NULL,
           reject_reason = $2 WHERE id = $1`,
        [id, reason],
      );
      return s.driver_id as string;
    });
    await publishShift(app, id);
    app.realtime.toUser(driverId, 'handover:rejected', { shiftId: id, reason });
    return shiftDetail(app.db, id);
  });
}
