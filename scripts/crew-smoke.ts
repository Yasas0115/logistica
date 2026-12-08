/**
 * Drives a whole shift through the same client code the crew app uses (lib/api, lib/queue,
 * lib/pingSender) against a running API, so the calls and payload shapes are checked for real.
 *
 *   (in logistica-backend)  npm run dev
 *   npx tsx scripts/crew-smoke.ts
 */
import assert from 'node:assert/strict';
import { ApiClient, type KV } from '../lib/api';
import { makePingSender } from '../lib/pingSender';
import { PingQueue } from '../lib/queue';
import { insideCircle } from '../lib/geo';
import type { Place, ShiftDetail, StartOptions } from '../lib/types';

const BASE = process.env.SMOKE_API ?? 'http://localhost:4000';
const tag = Math.random().toString(36).slice(2, 8);
const memory = (): KV => { const m = new Map<string, string>(); return { get: async (k) => m.get(k) ?? null, set: async (k, v) => { m.set(k, v); }, remove: async (k) => { m.delete(k); } }; };

const YARD = { lat: 6.9344, lng: 79.8428 };
const north = (m: number) => YARD.lat + m / 111_195;

async function main() {
  // Company set-up, as the owner would do in the console.
  const owner = new ApiClient(BASE, memory());
  const reg = await fetch(`${BASE}/api/v1/auth/register-owner`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ orgName: `Smoke ${tag}`, name: 'Smoke Owner', identifier: `owner-${tag}@smoke.test`, password: 'smoke-pass-1234' }),
  });
  assert.equal(reg.status, 201);
  await owner.login(`owner-${tag}@smoke.test`, 'smoke-pass-1234');
  const yard = (await owner.post('/places', { name: 'Smoke Yard', kind: 'yard', ...YARD, radiusM: 150, canStartShift: true, canEndShift: true })).place;
  const depot = (await owner.post('/places', { name: 'Smoke Depot', kind: 'warehouse', lat: north(1500), lng: YARD.lng, radiusM: 100 })).place;
  await owner.post('/vehicles', { plate: `SM-${tag.toUpperCase()}`, makeModel: 'Isuzu NPR', type: 'truck', fuelType: 'diesel', odometerKm: 5000 });
  const inv = await owner.post('/team/invites', { role: 'driver', name: 'Smoke Driver', identifier: `driver-${tag}@smoke.test` });

  // The driver's phone.
  const kv = memory();
  const phone = new ApiClient(BASE, kv);
  await phone.join(`driver-${tag}@smoke.test`, inv.code, 'driver-pass-1');
  assert.equal(phone.user?.role, 'driver');
  const queue = new PingQueue(memory(), makePingSender(phone));

  const opts = await phone.get<StartOptions>('/shifts/start-options');
  assert.equal(opts.vehicles.length, 1);
  const places = (await phone.get<{ places: Place[] }>('/places')).places;
  assert.equal(places.filter((p) => p.canEndShift).length, 1);
  assert.ok(insideCircle(YARD.lat, YARD.lng, places.find((p) => p.name === 'Smoke Yard')!, 6));

  // Start screen.
  const started = await phone.post<ShiftDetail>('/shifts', {
    vehicleId: opts.vehicles[0]!.id, helperId: null, lat: YARD.lat, lng: YARD.lng, accuracyM: 6, odometerKm: opts.vehicles[0]!.odometerKm, fuelPct: 75,
  });
  assert.equal(started.shift.status, 'active');

  // Next stop screen, then drive with pings that go through the offline queue.
  await phone.post('/shifts/current/legs', { toPlaceId: depot.id, purpose: 'pickup' });
  const t0 = Date.now();
  for (let i = 1; i <= 30; i++) {
    await queue.add({ lat: north(i * 50), lng: YARD.lng, accuracyM: 6, speedMps: 12, recordedAt: new Date(t0 + i * 4000).toISOString() });
  }
  const r = await queue.flush();
  assert.deepEqual(r, { sent: 30, left: 0 });
  const arrived = await phone.post('/shifts/current/legs/current/arrive', { lat: north(1500), lng: YARD.lng, accuracyM: 6 });
  assert.equal(arrived.leg.arrivedInside, true);

  // A stop that is not a saved place, then status updates.
  await phone.post('/shifts/current/legs', { toLat: north(1700), toLng: YARD.lng, toLabel: 'Customer gate', purpose: 'delivery' });
  await phone.post('/shifts/current/events', { kind: 'fuel', lat: north(1600), lng: YARD.lng, liters: 35.5, amount: 16000, odometerKm: 5002 });
  await phone.post('/shifts/current/events', { kind: 'breakdown', note: 'Flat tyre' });
  assert.equal((await phone.get<ShiftDetail>('/shifts/current')).onHold, 'breakdown');
  await phone.post('/shifts/current/events', { kind: 'resume' });
  await phone.post('/shifts/current/legs/current/cancel');

  // A customer delivery from dispatch: it appears on the phone, the driver starts it, arriving delivers it.
  const order = await owner.post('/deliveries', { customerName: 'Smoke Customer', address: '1 Test Lane', lat: north(1800), lng: YARD.lng });
  const link = (order.trackingUrl as string).split('/t/')[1]!;
  await owner.post(`/deliveries/${order.delivery.id}/assign`, { shiftId: started.shift.id });
  const mine0 = await phone.get<{ deliveries: { id: string; status: string; customerName: string }[] }>('/shifts/current/deliveries');
  assert.deepEqual(mine0.deliveries.map((d) => [d.id, d.status]), [[order.delivery.id, 'assigned']]);
  await phone.post('/shifts/current/legs', { deliveryId: order.delivery.id, purpose: 'delivery' });
  const track = async () => (await (await fetch(`${BASE}/api/v1/public/track/${link}`)).json()) as { state: string; deliveredNote: string | null };
  assert.ok(['on_the_way', 'arriving'].includes((await track()).state)); // 300 m from the stop
  await phone.post('/shifts/current/legs/current/arrive', { lat: north(1800), lng: YARD.lng, accuracyM: 6, note: 'Left at the gate' });
  const delivered = await track();
  assert.equal(delivered.state, 'delivered');
  assert.equal(delivered.deliveredNote, 'Left at the gate');
  assert.deepEqual((await phone.get<{ deliveries: unknown[] }>('/shifts/current/deliveries')).deliveries, []);

  // Handover away from the yard waits for a manager.
  const away = await phone.post<ShiftDetail>('/shifts/current/handover', {
    lat: north(1700), lng: YARD.lng, accuracyM: 6, odometerKm: 5003, fuelPct: 50, keysHandedOver: true, bay: 'Street', notes: 'Gate was closed',
  });
  assert.equal(away.shift.status, 'pending_acceptance');
  await owner.post(`/shifts/${away.shift.id}/handover/reject`, { reason: 'Park it in the yard' });
  const back = await phone.get<ShiftDetail>('/shifts/current');
  assert.equal(back.shift.status, 'active');
  assert.equal(back.shift.rejectReason, 'Park it in the yard');

  // Back to the yard and hand over there.
  await phone.post('/shifts/current/legs', { toPlaceId: yard.id, purpose: 'return' });
  await phone.post('/shifts/current/legs/current/arrive', { ...YARD, accuracyM: 6 });
  await queue.flush();
  const home = await phone.post<ShiftDetail>('/shifts/current/handover', {
    ...YARD, accuracyM: 6, odometerKm: 5004, fuelPct: 50, keysHandedOver: true, bay: 'Bay 3',
  });
  assert.equal(home.shift.status, 'closed');
  assert.equal(home.shift.handover?.parkedInYard, true);
  await assert.rejects(phone.get('/shifts/current'), (e: { status: number }) => e.status === 404);
  const mine = await phone.get<{ shifts: { status: string; legsDone: number }[] }>('/shifts/mine?limit=1');
  assert.equal(mine.shifts[0]?.status, 'closed');
  assert.equal(mine.shifts[0]?.legsDone, 3); // the cancelled stop does not count

  console.log(`Smoke test passed. Driven ${home.shift.distanceKm} km, ${mine.shifts[0]!.legsDone} stops, closed in the yard.`);
}

main().catch((e) => { console.error('Smoke test FAILED:', e); process.exit(1); });
