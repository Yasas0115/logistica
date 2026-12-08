import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { HttpError, isoDate } from '../util.js';
import { round1 } from '../shifts/common.js';

const Query = z.object({ from: isoDate.optional(), to: isoDate.optional() });

export async function reportRoutes(app: FastifyInstance) {
  // Distance per day, worked out automatically from GPS. A shift counts on the day it started,
  // in the organisation's time zone, even if it runs past midnight.
  app.get('/reports/daily-distance', { preHandler: app.requirePermission('reports.view') }, async (req) => {
    const q = Query.parse(req.query);
    const today = (
      await app.db.query<{ d: string }>(
        'SELECT (now() AT TIME ZONE timezone)::date::text AS d FROM organizations WHERE id = $1',
        [req.authUser.orgId],
      )
    ).rows[0]!.d;
    const from = q.from ?? q.to ?? today;
    const to = q.to ?? from;
    if (from > to) throw new HttpError(400, 'invalid_range', 'from must be on or before to');
    const days = (Date.parse(to) - Date.parse(from)) / 86_400_000 + 1;
    if (days > 93) throw new HttpError(400, 'range_too_long', 'Choose at most 93 days');

    const r = await app.db.query<{
      day: string; shift_id: string; status: string; driver_id: string; driver_name: string; vehicle_id: string; plate: string;
      started_at: Date; closed_at: Date | null; distance_m: number; odometer_km: number | null; legs: number;
    }>(
      `SELECT (s.started_at AT TIME ZONE o.timezone)::date::text AS day, s.id AS shift_id, s.status,
         s.driver_id, d.name AS driver_name, s.vehicle_id, v.plate, s.started_at, s.closed_at, s.distance_m,
         CASE WHEN s.end_odometer_km IS NULL THEN NULL ELSE s.end_odometer_km - s.start_odometer_km END AS odometer_km,
         (SELECT count(*)::int FROM legs l WHERE l.shift_id = s.id AND l.status = 'done') AS legs
       FROM shifts s
       JOIN organizations o ON o.id = s.org_id
       JOIN users d ON d.id = s.driver_id
       JOIN vehicles v ON v.id = s.vehicle_id
       WHERE s.org_id = $1
         AND (s.started_at AT TIME ZONE o.timezone)::date BETWEEN $2::date AND $3::date
       ORDER BY s.started_at`,
      [req.authUser.orgId, from, to],
    );

    const byDay = new Map<string, typeof r.rows>();
    for (const row of r.rows) byDay.set(row.day, [...(byDay.get(row.day) ?? []), row]);
    return {
      from,
      to,
      days: [...byDay.entries()].map(([date, rows]) => ({
        date,
        totalKm: round1(rows.reduce((n, x) => n + x.distance_m, 0) / 1000),
        shifts: rows.map((x) => ({
          shiftId: x.shift_id,
          status: x.status,
          driver: { id: x.driver_id, name: x.driver_name },
          vehicle: { id: x.vehicle_id, plate: x.plate },
          startedAt: x.started_at,
          closedAt: x.closed_at,
          gpsKm: round1(x.distance_m / 1000),
          // The driver's own odometer readings, shown next to GPS so differences are easy to spot.
          odometerKm: x.odometer_km,
          legsDone: x.legs,
        })),
      })),
    };
  });
}
