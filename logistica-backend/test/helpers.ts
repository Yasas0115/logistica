import assert from 'node:assert/strict';
import type { FastifyInstance } from 'fastify';
import { loadConfig } from '../src/config.js';
import { openDb } from '../src/db/open.js';
import { migrate } from '../src/db/migrate.js';
import { buildApp } from '../src/app.js';

export type Json = Record<string, any>;
type Method = 'GET' | 'POST' | 'PATCH' | 'DELETE';

export async function startTestApp() {
  const config = loadConfig({ NODE_ENV: 'test', BCRYPT_ROUNDS: '4' } as NodeJS.ProcessEnv);
  const db = await openDb(config);
  await migrate(db);
  const app: FastifyInstance = await buildApp(config, db);

  async function call(method: Method, url: string, opts: { token?: string; body?: unknown } = {}) {
    const res = await app.inject({
      method,
      url: `/api/v1${url}`,
      headers: opts.token ? { authorization: `Bearer ${opts.token}` } : {},
      ...(opts.body !== undefined ? { payload: opts.body as object } : {}),
    });
    const json: Json = res.body ? JSON.parse(res.body) : {};
    return { status: res.statusCode, json };
  }

  async function newOrg(tag: string) {
    const r = await call('POST', '/auth/register-owner', {
      body: { orgName: `${tag} Logistics`, name: `${tag} Owner`, identifier: `${tag}@example.com`, password: 'correct-horse-1' },
    });
    assert.equal(r.status, 201, JSON.stringify(r.json));
    return { token: r.json.accessToken as string };
  }

  async function addPerson(owner: string, body: Json, password = 'driver-pass-1') {
    const inv = await call('POST', '/team/invites', { token: owner, body });
    assert.equal(inv.status, 201, JSON.stringify(inv.json));
    const r = await call('POST', '/auth/accept-invite', { body: { identifier: body.identifier, code: inv.json.code, password } });
    assert.equal(r.status, 201, JSON.stringify(r.json));
    return { token: r.json.accessToken as string, id: r.json.user.id as string };
  }

  /** Listen on a free port so socket clients can connect. */
  async function listen() {
    await app.listen({ port: 0, host: '127.0.0.1' });
    const addr = app.server.address();
    return `http://127.0.0.1:${typeof addr === 'object' && addr ? addr.port : 0}`;
  }

  return { app, call, newOrg, addPerson, listen, close: async () => { await app.close(); await db.close(); } };
}

export const YARD = { lat: 6.9271, lng: 79.8612 };
/** About 111.2 m per 0.001 degree of latitude. */
export const north = (steps: number) => YARD.lat + steps * 0.001;
export const STEP_M = 111.195;

/** An organisation with a yard, a warehouse, a vehicle and one driver, ready for shifts. */
export async function world(t: Awaited<ReturnType<typeof startTestApp>>, tag: string) {
  const { token: owner } = await t.newOrg(tag);
  const yard = await t.call('POST', '/places', {
    token: owner,
    body: { name: 'Main Yard', kind: 'yard', ...YARD, radiusM: 150, canStartShift: true, canEndShift: true },
  });
  const warehouse = await t.call('POST', '/places', {
    token: owner,
    body: { name: 'Port Warehouse', kind: 'warehouse', lat: north(10), lng: YARD.lng, radiusM: 100 },
  });
  const vehicle = await t.call('POST', '/vehicles', {
    token: owner,
    body: { plate: `${tag.toUpperCase()}-1`, makeModel: 'Isuzu NPR', type: 'truck', fuelType: 'diesel', odometerKm: 1000, homePlaceId: yard.json.place.id },
  });
  const driver = await t.addPerson(owner, { role: 'driver', name: 'Nimal Perera', identifier: `driver-${tag}@example.com` });
  return {
    owner,
    driver,
    yardId: yard.json.place.id as string,
    warehouseId: warehouse.json.place.id as string,
    vehicleId: vehicle.json.vehicle.id as string,
  };
}

export const startBody = (vehicleId: string, extra: Json = {}) => ({
  vehicleId, ...YARD, accuracyM: 8, odometerKm: 1000, fuelPct: 80, ...extra,
});

/** Pings walking north, one step every `everyMs`, starting after `fromStep`. */
let clock = Date.now() + 1000;
export function walk(fromStep: number, toStep: number, everyMs = 8000, accuracyM = 6) {
  const out: Json[] = [];
  const dir = toStep >= fromStep ? 1 : -1;
  for (let s = fromStep + dir; dir > 0 ? s <= toStep : s >= toStep; s += dir) {
    clock += everyMs;
    out.push({ lat: north(s), lng: YARD.lng, recordedAt: new Date(clock).toISOString(), accuracyM });
  }
  return out;
}
export const resetClock = () => { clock = Date.now() + 1000; };
