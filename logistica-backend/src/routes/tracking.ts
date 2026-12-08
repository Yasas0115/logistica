import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { HttpError } from '../util.js';
import { applyPing, type TrackState } from '../tracking/distance.js';
import {
  driverOnly, eventView, holdOf, mustBeActive, openShiftOf, round1,
} from '../shifts/common.js';

const lat = z.number().min(-90).max(90);
const lng = z.number().min(-180).max(180);

const PingsBody = z.object({
  pings: z
    .array(
      z.object({
        lat, lng,
        recordedAt: z.iso.datetime({ offset: true }),
        accuracyM: z.number().min(0).max(100_000).nullish(),
        speedMps: z.number().min(0).max(500).nullish(),
      }),
    )
    .min(1)
    .max(100),
});

const EventBody = z.object({
  kind: z.enum(['fuel', 'breakdown', 'garage', 'delay', 'rest', 'resume']),
  lat: lat.nullish(),
  lng: lng.nullish(),
  liters: z.number().positive().max(2000).nullish(),
  amount: z.number().positive().max(100_000_000).nullish(),
  odometerKm: z.number().int().min(0).max(5_000_000).nullish(),
  note: z.string().trim().max(500).nullish(),
});

export async function trackingRoutes(app: FastifyInstance) {
  const driver = { preHandler: driverOnly(app) };

  // The app sends pings in batches, including ones buffered while offline.
  // Tracking continues while a handover waits for acceptance, so this allows both open states.
  app.post('/shifts/current/pings', { ...driver, config: { rateLimit: { max: 600, timeWindow: '1 minute' } } }, async (req) => {
    const { pings } = PingsBody.parse(req.body);
    const sorted = pings
      .map((p) => ({ ...p, at: Date.parse(p.recordedAt) }))
      .sort((a, b) => a.at - b.at);

    const out = await app.db.tx(async (q) => {
      const s = await openShiftOf(q, req.authUser.id, true);
      const leg = (await q.query<{ id: string }>("SELECT id FROM legs WHERE shift_id = $1 AND status = 'active'", [s.id])).rows[0];

      let state: TrackState = {
        anchor: { lat: s.anchor_lat, lng: s.anchor_lng, at: new Date(s.anchor_at).getTime() },
        lastAt: s.last_ping_at ? new Date(s.last_ping_at).getTime() : null,
      };
      const ctx = { now: Date.now(), shiftStart: new Date(s.started_at).getTime() };
      let total = 0;
      let accepted = 0;
      let jitter = 0;
      let rejected = 0;
      let pos: { lat: number; lng: number; at: number } | null = null;

      for (const p of sorted) {
        const r = applyPing(state, { lat: p.lat, lng: p.lng, at: p.at, accuracyM: p.accuracyM }, ctx);
        state = r.state;
        const v = r.verdict;
        total += v.deltaM;
        if (v.status === 'accepted') accepted++;
        else if (v.status === 'jitter') jitter++;
        else rejected++;
        if (v.status !== 'rejected' && (!pos || p.at > pos.at)) pos = { lat: p.lat, lng: p.lng, at: p.at };
        await q.query(
          `INSERT INTO location_pings (shift_id, leg_id, lat, lng, accuracy_m, speed_mps, recorded_at, verdict, delta_m)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
          [
            s.id, leg?.id ?? null, p.lat, p.lng, p.accuracyM ?? null, p.speedMps ?? null, new Date(p.at).toISOString(),
            v.status === 'rejected' ? `rejected:${v.reason}` : v.status, v.deltaM,
          ],
        );
      }

      await q.query(
        `UPDATE shifts SET distance_m = distance_m + $2, anchor_lat = $3, anchor_lng = $4, anchor_at = $5,
           last_ping_at = $6, pos_lat = COALESCE($7, pos_lat), pos_lng = COALESCE($8, pos_lng), pos_at = COALESCE($9, pos_at)
         WHERE id = $1`,
        [
          s.id, total, state.anchor.lat, state.anchor.lng, new Date(state.anchor.at).toISOString(),
          state.lastAt === null ? null : new Date(state.lastAt).toISOString(),
          pos?.lat ?? null, pos?.lng ?? null, pos ? new Date(pos.at).toISOString() : null,
        ],
      );
      if (leg && total > 0) await q.query('UPDATE legs SET distance_m = distance_m + $2 WHERE id = $1', [leg.id, total]);

      const shiftTotal = s.distance_m + total;
      return {
        orgId: s.org_id as string,
        shiftId: s.id as string,
        pos,
        shiftTotal,
        result: {
          accepted, jitter, rejected,
          addedM: Math.round(total),
          shiftDistanceM: Math.round(shiftTotal),
          shiftDistanceKm: round1(shiftTotal / 1000),
        },
      };
    });
    // One live position per batch, after the data is saved.
    if (out.pos) {
      app.realtime.toBoard(out.orgId, 'shift:position', {
        shiftId: out.shiftId,
        lat: out.pos.lat,
        lng: out.pos.lng,
        at: new Date(out.pos.at).toISOString(),
        distanceM: Math.round(out.shiftTotal),
      });
    }
    return out.result;
  });

  // Fuel stops, breakdowns, garage visits, delays and rests. Breakdown, garage and rest hold the
  // shift until the driver sends resume.
  app.post('/shifts/current/events', driver, async (req, reply) => {
    const b = EventBody.parse(req.body);
    if (b.kind === 'fuel' && !b.liters) throw new HttpError(400, 'liters_required', 'Enter the litres filled');
    const e = await app.db.tx(async (q) => {
      const s = await openShiftOf(q, req.authUser.id, true);
      mustBeActive(s);
      if (b.odometerKm != null && b.odometerKm < s.start_odometer_km) {
        throw new HttpError(400, 'odometer_too_low', `The shift started at ${s.start_odometer_km} km`);
      }
      const prior = (await q.query('SELECT kind FROM vehicle_events WHERE shift_id = $1 ORDER BY created_at, id', [s.id])).rows;
      if (b.kind === 'resume' && !holdOf(prior)) throw new HttpError(409, 'not_on_hold', 'Nothing to resume from');
      const r = await q.query(
        `INSERT INTO vehicle_events (shift_id, vehicle_id, kind, lat, lng, liters, amount, odometer_km, note)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING *`,
        [s.id, s.vehicle_id, b.kind, b.lat ?? null, b.lng ?? null, b.liters ?? null, b.amount ?? null, b.odometerKm ?? null, b.note ?? null],
      );
      if (b.odometerKm != null) {
        await q.query('UPDATE vehicles SET odometer_km = GREATEST(odometer_km, $2) WHERE id = $1', [s.vehicle_id, b.odometerKm]);
      }
      return { row: r.rows[0]!, orgId: s.org_id as string, hold: holdOf([...prior, { kind: b.kind }]) };
    });
    app.realtime.toBoard(e.orgId, 'vehicle:event', { shiftId: e.row.shift_id, event: eventView(e.row), onHold: e.hold });
    return reply.code(201).send({ event: eventView(e.row) });
  });
}
