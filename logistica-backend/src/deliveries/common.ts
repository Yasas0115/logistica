import type { Queryable } from '../db/types.js';
import { haversineM } from '../geo.js';
import type { Row } from '../shifts/common.js';

/** How long a finished (delivered or cancelled) tracking link keeps working. */
export const LINK_DAYS_AFTER_END = 7;
/** Inside this distance the customer is told the vehicle is arriving. */
export const ARRIVING_M = 500;
/** City driving: straight-line distance is stretched by this to approximate the road, then driven at this speed. */
const ROAD_FACTOR = 1.3;
const SPEED_MPS = 25_000 / 3600;
/** A position older than this is shown as out of date. */
export const STALE_MS = 5 * 60_000;
/** A "traffic delay" report counts as a delay for the customer for this long. */
const DELAY_REPORT_MS = 30 * 60_000;

export const referenceOf = (refNo: number) => `D-${refNo}`;

export const DELIVERY_SELECT = `
  SELECT d.*, du.name AS driver_name, v.plate, v.make_model
  FROM deliveries d
  LEFT JOIN shifts s ON s.id = d.shift_id
  LEFT JOIN users du ON du.id = s.driver_id
  LEFT JOIN vehicles v ON v.id = s.vehicle_id`;

/** What dispatchers see. Never includes the tracking secret. */
export function deliveryView(d: Row) {
  return {
    id: d.id,
    reference: referenceOf(d.ref_no),
    status: d.status,
    customerName: d.customer_name,
    customerPhone: d.customer_phone,
    items: d.items,
    address: d.address,
    location: d.lat == null ? null : { lat: d.lat, lng: d.lng },
    driverNote: d.driver_note,
    proposed: d.proposed_at
      ? {
          lat: d.proposed_lat, lng: d.proposed_lng, accuracyM: d.proposed_accuracy_m,
          address: d.proposed_address, note: d.proposed_note, at: d.proposed_at,
        }
      : null,
    shift: d.shift_id ? { id: d.shift_id, driverName: d.driver_name, plate: d.plate, makeModel: d.make_model } : null,
    stopSeq: d.stop_seq,
    linkOpenedAt: d.link_opened_at,
    onTheWayAt: d.on_the_way_at,
    deliveredAt: d.delivered_at,
    deliveredNote: d.delivered_note,
    rating: d.rating,
    feedback: d.feedback,
    createdAt: d.created_at,
  };
}

/** What the driver sees for a stop on their shift. */
export function crewView(d: Row) {
  return {
    id: d.id,
    reference: referenceOf(d.ref_no),
    status: d.status,
    customerName: d.customer_name,
    items: d.items,
    address: d.address,
    location: { lat: d.lat, lng: d.lng },
    note: d.driver_note,
    stopSeq: d.stop_seq,
  };
}

export type TrackState = 'awaiting_location' | 'scheduled' | 'on_the_way' | 'arriving' | 'delayed' | 'delivered' | 'cancelled';

/**
 * What a customer may see. Deliberately small: first name of the driver, the vehicle, and the
 * vehicle's position only while it is on its way to this customer.
 */
export async function trackingView(q: Queryable, d: Row, now = Date.now()) {
  const org = (await q.query<{ name: string }>('SELECT name FROM organizations WHERE id = $1', [d.org_id])).rows[0];

  const shift = d.shift_id
    ? (
        await q.query(
          `SELECT s.pos_lat, s.pos_lng, s.pos_at, du.name AS driver_name, v.plate, v.make_model,
             (SELECT e.kind FROM vehicle_events e
                WHERE e.shift_id = s.id AND e.kind IN ('breakdown', 'garage', 'rest', 'resume')
                ORDER BY e.created_at DESC, e.id DESC LIMIT 1) AS hold_kind,
             (SELECT max(e.created_at) FROM vehicle_events e WHERE e.shift_id = s.id AND e.kind = 'delay') AS last_delay_at
           FROM shifts s JOIN users du ON du.id = s.driver_id JOIN vehicles v ON v.id = s.vehicle_id
           WHERE s.id = $1`,
          [d.shift_id],
        )
      ).rows[0]
    : undefined;

  const live = d.status === 'on_the_way' && shift?.pos_lat != null;
  const distanceM = live ? haversineM(shift!.pos_lat, shift!.pos_lng, d.lat, d.lng) : null;
  const hold = shift?.hold_kind && shift.hold_kind !== 'resume' ? (shift.hold_kind as string) : null;
  const delayReported =
    shift?.last_delay_at != null &&
    d.on_the_way_at != null &&
    new Date(shift.last_delay_at).getTime() >= new Date(d.on_the_way_at).getTime() &&
    now - new Date(shift.last_delay_at).getTime() < DELAY_REPORT_MS;
  const delayed = d.status === 'on_the_way' && (hold === 'breakdown' || hold === 'garage' || delayReported);
  const onBreak = d.status === 'on_the_way' && hold === 'rest';

  let state: TrackState;
  if (d.status === 'cancelled') state = 'cancelled';
  else if (d.status === 'delivered') state = 'delivered';
  else if (d.status === 'awaiting_location') state = 'awaiting_location';
  else if (d.status === 'on_the_way') state = delayed ? 'delayed' : distanceM != null && distanceM <= ARRIVING_M ? 'arriving' : 'on_the_way';
  else state = 'scheduled';

  const step = { awaiting_location: -1, scheduled: d.shift_id ? 0 : -1, on_the_way: 1, delayed: 1, arriving: 2, delivered: 3, cancelled: -1 }[state];

  // No time while the vehicle is stopped for a breakdown or a break: any number would be a guess.
  let etaMinutes: number | null = null;
  let etaAt: string | null = null;
  if (distanceM != null && !delayed && !onBreak) {
    etaMinutes = Math.max(1, Math.ceil((distanceM * ROAD_FACTOR) / SPEED_MPS / 60));
    etaAt = new Date(now + etaMinutes * 60_000).toISOString();
  }

  let stopsBefore: number | null = null;
  if (d.shift_id && (d.status === 'assigned' || d.status === 'on_the_way') && d.stop_seq != null) {
    const r = await q.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM deliveries
       WHERE shift_id = $1 AND status IN ('assigned', 'on_the_way') AND stop_seq < $2`,
      [d.shift_id, d.stop_seq],
    );
    stopsBefore = r.rows[0]?.n ?? 0;
  }

  const posAt = shift?.pos_at ? new Date(shift.pos_at).getTime() : null;
  const first = (shift?.driver_name as string | undefined)?.trim().split(/\s+/)[0] ?? null;

  return {
    reference: referenceOf(d.ref_no),
    organization: org?.name ?? '',
    customerName: d.customer_name,
    state,
    step,
    onBreak,
    etaMinutes,
    etaAt,
    stopsBefore,
    destination: d.lat == null ? null : { lat: d.lat, lng: d.lng, address: d.address, note: d.driver_note },
    proposed: d.proposed_at
      ? { lat: d.proposed_lat, lng: d.proposed_lng, address: d.proposed_address, note: d.proposed_note, at: d.proposed_at }
      : null,
    vehicle: shift ? { plate: shift.plate, makeModel: shift.make_model } : null,
    driver: first ? { firstName: first, initials: first.slice(0, 1).toUpperCase() + (shift!.driver_name.trim().split(/\s+/)[1]?.[0]?.toUpperCase() ?? '') } : null,
    position: live ? { lat: shift!.pos_lat, lng: shift!.pos_lng, at: shift!.pos_at, stale: posAt == null || now - posAt > STALE_MS } : null,
    updatedAt: new Date(now).toISOString(),
    deliveredAt: d.delivered_at,
    deliveredNote: d.delivered_note,
    feedback: d.rating ? { rating: d.rating, comment: d.feedback } : null,
  };
}

/** When a shift closes, deliveries that were never made go back to the pool so they can be given to someone else. */
export async function releaseOpenDeliveries(q: Queryable, shiftId: string): Promise<string[]> {
  const r = await q.query<{ id: string }>(
    `UPDATE deliveries SET status = 'unassigned', shift_id = NULL, stop_seq = NULL, on_the_way_at = NULL
     WHERE shift_id = $1 AND status IN ('assigned', 'on_the_way') RETURNING id`,
    [shiftId],
  );
  return r.rows.map((x) => x.id);
}
