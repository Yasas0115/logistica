import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { HttpError, isoDate, uuid } from '../util.js';
import { isUniqueViolation, updateRow } from './sql.js';

const VehicleBody = z.object({
  plate: z.string().trim().min(2).max(20),
  makeModel: z.string().trim().min(2).max(120),
  type: z.enum(['pickup', 'van', 'truck', 'heavy']),
  loadKg: z.number().int().positive().max(100_000).nullish(),
  pallets: z.number().int().positive().max(200).nullish(),
  fuelType: z.enum(['diesel', 'petrol', 'electric']),
  tankL: z.number().int().positive().max(2000).nullish(),
  odometerKm: z.number().int().min(0).max(5_000_000).default(0),
  homePlaceId: uuid.nullish(),
  insuranceEnds: isoDate.nullish(),
  registrationEnds: isoDate.nullish(),
  nextServiceDate: isoDate.nullish(),
  nextServiceKm: z.number().int().min(0).max(5_000_000).nullish(),
});
const VehiclePatch = VehicleBody.partial().extend({ active: z.boolean().optional() }).strict();
const IdParams = z.object({ id: uuid });
const ListQuery = z.object({ all: z.enum(['true', 'false']).optional() });

const COLUMNS = `id, plate, make_model, type, load_kg, pallets, fuel_type, tank_l, odometer_km, home_place_id,
  insurance_ends::text AS insurance_ends, registration_ends::text AS registration_ends,
  next_service_date::text AS next_service_date, next_service_km, active`;

type VehicleRow = {
  id: string; plate: string; make_model: string; type: string; load_kg: number | null; pallets: number | null;
  fuel_type: string; tank_l: number | null; odometer_km: number; home_place_id: string | null;
  insurance_ends: string | null; registration_ends: string | null; next_service_date: string | null;
  next_service_km: number | null; active: boolean;
};

const view = (v: VehicleRow) => ({
  id: v.id, plate: v.plate, makeModel: v.make_model, type: v.type, loadKg: v.load_kg, pallets: v.pallets,
  fuelType: v.fuel_type, tankL: v.tank_l, odometerKm: v.odometer_km, homePlaceId: v.home_place_id,
  insuranceEnds: v.insurance_ends, registrationEnds: v.registration_ends,
  nextServiceDate: v.next_service_date, nextServiceKm: v.next_service_km, active: v.active,
});

export async function vehicleRoutes(app: FastifyInstance) {
  const write = { preHandler: app.requirePermission('fleet.manage') };
  // Dispatchers and report viewers see the fleet, drivers do not.
  const read = { preHandler: app.requirePermission('fleet.manage', 'crew.assign', 'deliveries.manage', 'reports.view') };

  async function checkHome(orgId: string, placeId: string | null | undefined) {
    if (!placeId) return;
    const r = await app.db.query('SELECT 1 FROM places WHERE id = $1 AND org_id = $2', [placeId, orgId]);
    if (!r.rows[0]) throw new HttpError(400, 'invalid_home_place', 'That home place does not exist');
  }

  app.get('/vehicles', read, async (req) => {
    const { all } = ListQuery.parse(req.query);
    const r = await app.db.query<VehicleRow>(
      `SELECT ${COLUMNS} FROM vehicles WHERE org_id = $1 ${all === 'true' ? '' : 'AND active'} ORDER BY plate`,
      [req.authUser.orgId],
    );
    return { vehicles: r.rows.map(view) };
  });

  app.post('/vehicles', write, async (req, reply) => {
    const b = VehicleBody.parse(req.body);
    await checkHome(req.authUser.orgId, b.homePlaceId);
    try {
      const r = await app.db.query<VehicleRow>(
        `INSERT INTO vehicles (org_id, plate, make_model, type, load_kg, pallets, fuel_type, tank_l, odometer_km,
           home_place_id, insurance_ends, registration_ends, next_service_date, next_service_km)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14) RETURNING ${COLUMNS}`,
        [req.authUser.orgId, b.plate.toUpperCase(), b.makeModel, b.type, b.loadKg ?? null, b.pallets ?? null,
         b.fuelType, b.tankL ?? null, b.odometerKm, b.homePlaceId ?? null, b.insuranceEnds ?? null,
         b.registrationEnds ?? null, b.nextServiceDate ?? null, b.nextServiceKm ?? null],
      );
      return reply.code(201).send({ vehicle: view(r.rows[0]!) });
    } catch (err) {
      if (isUniqueViolation(err)) throw new HttpError(409, 'plate_taken', 'A vehicle with this plate already exists');
      throw err;
    }
  });

  app.get('/vehicles/:id', read, async (req) => {
    const { id } = IdParams.parse(req.params);
    const r = await app.db.query<VehicleRow>(`SELECT ${COLUMNS} FROM vehicles WHERE id = $1 AND org_id = $2`, [id, req.authUser.orgId]);
    if (!r.rows[0]) throw new HttpError(404, 'not_found');
    return { vehicle: view(r.rows[0]) };
  });

  // Vehicles are never deleted: they keep their history. Set active to false to retire one.
  app.patch('/vehicles/:id', write, async (req) => {
    const { id } = IdParams.parse(req.params);
    const b = VehiclePatch.parse(req.body);
    await checkHome(req.authUser.orgId, b.homePlaceId);
    try {
      const row = await updateRow<VehicleRow>(
        app.db, 'vehicles', id, req.authUser.orgId,
        {
          plate: b.plate?.toUpperCase(), make_model: b.makeModel, type: b.type, load_kg: b.loadKg, pallets: b.pallets,
          fuel_type: b.fuelType, tank_l: b.tankL, odometer_km: b.odometerKm, home_place_id: b.homePlaceId,
          insurance_ends: b.insuranceEnds, registration_ends: b.registrationEnds,
          next_service_date: b.nextServiceDate, next_service_km: b.nextServiceKm, active: b.active,
        },
        COLUMNS,
      );
      return { vehicle: view(row) };
    } catch (err) {
      if (isUniqueViolation(err)) throw new HttpError(409, 'plate_taken', 'A vehicle with this plate already exists');
      throw err;
    }
  });
}
