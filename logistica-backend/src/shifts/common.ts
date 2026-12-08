import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { Queryable } from '../db/types.js';
import { HttpError } from '../util.js';
import { releaseOpenDeliveries } from '../deliveries/common.js';

export type Row = Record<string, any>;

/** Who can watch the live board and read any shift of the organisation. */
export const VIEWER_PERMISSIONS = ['crew.assign', 'deliveries.manage', 'reports.view'] as const;

/** Only drivers drive. Owners and managers watch and accept handovers. */
export function driverOnly(app: FastifyInstance) {
  return async (req: FastifyRequest) => {
    await app.authenticate(req);
    if (req.authUser.role !== 'driver') throw new HttpError(403, 'forbidden', 'Only drivers can do this');
  };
}

export const SHIFT_SELECT = `
  SELECT s.*, d.name AS driver_name, h.name AS helper_name, v.plate, v.make_model,
    (SELECT l.from_label FROM legs l WHERE l.shift_id = s.id AND l.status = 'active') AS leg_from,
    (SELECT l.to_label FROM legs l WHERE l.shift_id = s.id AND l.status = 'active') AS leg_to,
    (SELECT l.purpose FROM legs l WHERE l.shift_id = s.id AND l.status = 'active') AS leg_purpose,
    (SELECT count(*)::int FROM legs l WHERE l.shift_id = s.id AND l.status = 'done') AS legs_done,
    (SELECT e.kind FROM vehicle_events e
       WHERE e.shift_id = s.id AND e.kind IN ('breakdown', 'garage', 'rest', 'resume')
       ORDER BY e.created_at DESC, e.id DESC LIMIT 1) AS last_hold_kind
  FROM shifts s
  JOIN users d ON d.id = s.driver_id
  LEFT JOIN users h ON h.id = s.helper_id
  JOIN vehicles v ON v.id = s.vehicle_id`;

/** The driver's open shift, locked for the rest of the transaction when `lock` is set. */
export async function openShiftOf(q: Queryable, driverId: string, lock = false): Promise<Row> {
  const r = await q.query(
    `SELECT * FROM shifts WHERE driver_id = $1 AND status <> 'closed' ${lock ? 'FOR UPDATE' : ''}`,
    [driverId],
  );
  const s = r.rows[0];
  if (!s) throw new HttpError(404, 'no_open_shift', 'You do not have a shift in progress');
  return s;
}

/** Most actions need a shift that is still on the road, not one waiting for a manager. */
export function mustBeActive(s: Row) {
  if (s.status !== 'active') {
    throw new HttpError(409, 'shift_not_active', 'Your handover is waiting for a manager to accept it');
  }
}

export const round1 = (n: number) => Math.round(n * 10) / 10;

export function shiftView(s: Row) {
  return {
    id: s.id,
    status: s.status,
    driver: { id: s.driver_id, name: s.driver_name },
    helper: s.helper_id ? { id: s.helper_id, name: s.helper_name } : null,
    vehicle: { id: s.vehicle_id, plate: s.plate, makeModel: s.make_model },
    startedAt: s.started_at,
    startPlaceId: s.start_place_id,
    startOdometerKm: s.start_odometer_km,
    startFuelPct: s.start_fuel_pct,
    distanceM: Math.round(s.distance_m),
    distanceKm: round1(s.distance_m / 1000),
    // Summary for the live board, so a list of shifts needs no extra requests.
    currentLeg: s.leg_to ? { from: s.leg_from, to: s.leg_to, purpose: s.leg_purpose } : null,
    legsDone: s.legs_done ?? 0,
    onHold: s.last_hold_kind && s.last_hold_kind !== 'resume' ? s.last_hold_kind : null,
    position: s.pos_lat == null ? null : { lat: s.pos_lat, lng: s.pos_lng, at: s.pos_at },
    handover: s.handover_at
      ? {
          at: s.handover_at,
          lat: s.end_lat,
          lng: s.end_lng,
          odometerKm: s.end_odometer_km,
          fuelPct: s.end_fuel_pct,
          bay: s.bay,
          keysHandedOver: s.keys_handed_over,
          notes: s.handover_notes,
          parkedPlaceId: s.parked_place_id,
          parkedInYard: s.parked_place_id != null,
          acceptedBy: s.accepted_by,
          acceptedAt: s.accepted_at,
        }
      : null,
    rejectReason: s.reject_reason,
    closedAt: s.closed_at,
  };
}

export function legView(l: Row) {
  return {
    id: l.id,
    seq: l.seq,
    purpose: l.purpose,
    status: l.status,
    deliveryId: l.delivery_id ?? null,
    from: { placeId: l.from_place_id, label: l.from_label, lat: l.from_lat, lng: l.from_lng },
    to: { placeId: l.to_place_id, label: l.to_label, lat: l.to_lat, lng: l.to_lng },
    startedAt: l.started_at,
    endedAt: l.ended_at,
    arrivedInside: l.arrived_inside,
    distanceM: Math.round(l.distance_m),
    distanceKm: round1(l.distance_m / 1000),
  };
}

export function eventView(e: Row) {
  return {
    id: e.id,
    kind: e.kind,
    at: e.created_at,
    lat: e.lat,
    lng: e.lng,
    liters: e.liters == null ? null : Number(e.liters),
    amount: e.amount == null ? null : Number(e.amount),
    odometerKm: e.odometer_km,
    note: e.note,
  };
}

/** Breakdown, garage and rest put the shift on hold until a resume event. */
export function holdOf(events: Row[]): string | null {
  const last = [...events].reverse().find((e) => ['breakdown', 'garage', 'rest', 'resume'].includes(e.kind));
  return last && last.kind !== 'resume' ? last.kind : null;
}

export async function shiftDetail(q: Queryable, shiftId: string) {
  const s = (await q.query(`${SHIFT_SELECT} WHERE s.id = $1`, [shiftId])).rows[0];
  if (!s) throw new HttpError(404, 'not_found');
  const legs = (await q.query('SELECT * FROM legs WHERE shift_id = $1 ORDER BY seq', [shiftId])).rows;
  const events = (await q.query('SELECT * FROM vehicle_events WHERE shift_id = $1 ORDER BY created_at, id', [shiftId])).rows;
  return {
    shift: shiftView(s),
    legs: legs.map(legView),
    events: events.map(eventView),
    onHold: holdOf(events),
  };
}

/** Close a shift and carry its final odometer reading to the vehicle. */
/** Returns the ids of deliveries that went back to the pool, so the caller can tell the board. */
export async function closeShift(q: Queryable, shift: Row, acceptedBy: string | null): Promise<string[]> {
  await q.query(
    `UPDATE shifts SET status = 'closed', closed_at = now(), reject_reason = NULL,
       accepted_by = $2, accepted_at = CASE WHEN $2::uuid IS NULL THEN NULL ELSE now() END
     WHERE id = $1`,
    [shift.id, acceptedBy],
  );
  await q.query('UPDATE vehicles SET odometer_km = GREATEST(odometer_km, $2) WHERE id = $1', [
    shift.vehicle_id,
    shift.end_odometer_km ?? 0,
  ]);
  // Stops the driver never reached go back to the pool for dispatch to give to someone else.
  return releaseOpenDeliveries(q, shift.id);
}
