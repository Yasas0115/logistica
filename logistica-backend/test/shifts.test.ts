import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { YARD, STEP_M, north, resetClock, startBody, startTestApp, walk, world, type Json } from './helpers.js';

let t: Awaited<ReturnType<typeof startTestApp>>;
before(async () => { t = await startTestApp(); });
after(async () => { await t.close(); });

describe('a full working day', () => {
  it('chains legs between any places, measures distance, and closes in the yard', async () => {
    resetClock();
    const w = await world(t, 'day');
    const { call } = t;
    const d = w.driver.token;

    const started = await call('POST', '/shifts', { token: d, body: startBody(w.vehicleId) });
    assert.equal(started.status, 201, JSON.stringify(started.json));
    assert.equal(started.json.shift.status, 'active');
    assert.equal(started.json.shift.startPlaceId, w.yardId);

    // Leg 1: yard to the warehouse, which is 10 steps north.
    const leg1 = await call('POST', '/shifts/current/legs', { token: d, body: { toPlaceId: w.warehouseId, purpose: 'pickup' } });
    assert.equal(leg1.status, 201);
    assert.equal(leg1.json.leg.from.label, 'Main Yard');
    assert.equal(leg1.json.leg.to.label, 'Port Warehouse');

    // Only one leg at a time.
    const dup = await call('POST', '/shifts/current/legs', { token: d, body: { toPlaceId: w.yardId } });
    assert.equal(dup.status, 409);

    const p1 = await call('POST', '/shifts/current/pings', { token: d, body: { pings: walk(0, 10) } });
    assert.equal(p1.status, 200, JSON.stringify(p1.json));
    assert.equal(p1.json.accepted, 10);
    assert.ok(Math.abs(p1.json.addedM - 10 * STEP_M) < 20, `added ${p1.json.addedM}`);

    const arrive1 = await call('POST', '/shifts/current/legs/current/arrive', { token: d, body: { lat: north(10), lng: YARD.lng, accuracyM: 5 } });
    assert.equal(arrive1.status, 200);
    assert.equal(arrive1.json.leg.status, 'done');
    assert.equal(arrive1.json.leg.arrivedInside, true);
    assert.ok(Math.abs(arrive1.json.leg.distanceM - 10 * STEP_M) < 20);

    // Leg 2: not from the office or yard, but from the warehouse to a free point (a harbour gate).
    const leg2 = await call('POST', '/shifts/current/legs', {
      token: d, body: { toLat: north(15), toLng: YARD.lng, toLabel: 'Harbour gate 4', purpose: 'transfer' },
    });
    assert.equal(leg2.json.leg.from.label, 'Port Warehouse');
    assert.equal(leg2.json.leg.to.placeId, null);
    await call('POST', '/shifts/current/pings', { token: d, body: { pings: walk(10, 15) } });

    // A fuel stop and a short breakdown on the way.
    const fuel = await call('POST', '/shifts/current/events', { token: d, body: { kind: 'fuel', liters: 40, amount: 18000, odometerKm: 1004 } });
    assert.equal(fuel.status, 201);
    assert.equal((await call('POST', '/shifts/current/events', { token: d, body: { kind: 'fuel' } })).status, 400);
    assert.equal((await call('POST', '/shifts/current/events', { token: d, body: { kind: 'resume' } })).status, 409);
    await call('POST', '/shifts/current/events', { token: d, body: { kind: 'breakdown', note: 'Flat tyre' } });
    assert.equal((await call('GET', '/shifts/current', { token: d })).json.onHold, 'breakdown');
    await call('POST', '/shifts/current/events', { token: d, body: { kind: 'resume' } });
    assert.equal((await call('GET', '/shifts/current', { token: d })).json.onHold, null);

    await call('POST', '/shifts/current/legs/current/arrive', { token: d, body: { lat: north(15), lng: YARD.lng } });

    // Leg 3: back to the yard.
    const leg3 = await call('POST', '/shifts/current/legs', { token: d, body: { toPlaceId: w.yardId, purpose: 'return' } });
    assert.equal(leg3.json.leg.from.label, 'Harbour gate 4');
    await call('POST', '/shifts/current/pings', { token: d, body: { pings: walk(15, 0) } });

    // Cannot hand over while still on a leg.
    const early = await call('POST', '/shifts/current/handover', {
      token: d, body: { ...YARD, odometerKm: 1008, fuelPct: 55, keysHandedOver: true },
    });
    assert.equal(early.status, 409);

    await call('POST', '/shifts/current/legs/current/arrive', { token: d, body: { ...YARD, accuracyM: 5 } });

    const detail = await call('GET', '/shifts/current', { token: d });
    assert.equal(detail.json.legs.length, 3);
    const total = 30 * STEP_M;
    assert.ok(Math.abs(detail.json.shift.distanceM - total) < 40, `shift distance ${detail.json.shift.distanceM}`);
    const legSum = detail.json.legs.reduce((n: number, l: Json) => n + l.distanceM, 0);
    assert.ok(Math.abs(legSum - detail.json.shift.distanceM) < 5);

    const done = await call('POST', '/shifts/current/handover', {
      token: d, body: { ...YARD, accuracyM: 6, odometerKm: 1008, fuelPct: 55, keysHandedOver: true, bay: 'B3' },
    });
    assert.equal(done.status, 200, JSON.stringify(done.json));
    assert.equal(done.json.shift.status, 'closed');
    assert.equal(done.json.shift.handover.parkedInYard, true);
    assert.equal(done.json.shift.handover.bay, 'B3');

    // Responsibility has ended: no open shift, and the vehicle carries the new odometer.
    assert.equal((await call('GET', '/shifts/current', { token: d })).status, 404);
    const veh = await call('GET', `/vehicles/${w.vehicleId}`, { token: w.owner });
    assert.equal(veh.json.vehicle.odometerKm, 1008);

    // The daily report gets the figures without anyone typing them in.
    const report = await call('GET', '/reports/daily-distance', { token: w.owner });
    assert.equal(report.status, 200);
    assert.equal(report.json.days.length, 1);
    const row = report.json.days[0].shifts[0];
    assert.ok(Math.abs(row.gpsKm - 3.3) < 0.1, `gpsKm ${row.gpsKm}`);
    assert.equal(row.odometerKm, 8);
    assert.equal(row.legsDone, 3);
    assert.equal(report.json.days[0].totalKm, row.gpsKm);

    const track = await call('GET', `/shifts/${started.json.shift.id}/track`, { token: w.owner });
    assert.ok(track.json.points.length >= 30);
  });
});

describe('starting a shift', () => {
  it('enforces start places, one shift per driver and per vehicle, and the odometer', async () => {
    resetClock();
    const w = await world(t, 'start');
    const { call } = t;
    const d = w.driver.token;

    const far = await call('POST', '/shifts', { token: d, body: startBody(w.vehicleId, { lat: north(40), accuracyM: 5 }) });
    assert.equal(far.status, 400);
    assert.equal(far.json.error, 'not_at_start_place');

    const low = await call('POST', '/shifts', { token: d, body: startBody(w.vehicleId, { odometerKm: 900 }) });
    assert.equal(low.json.error, 'odometer_too_low');

    assert.equal((await call('POST', '/shifts', { token: w.owner, body: startBody(w.vehicleId) })).status, 403);

    assert.equal((await call('POST', '/shifts', { token: d, body: startBody(w.vehicleId) })).status, 201);
    const again = await call('POST', '/shifts', { token: d, body: startBody(w.vehicleId) });
    assert.equal(again.json.error, 'shift_already_open');

    const other = await t.addPerson(w.owner, { role: 'driver', name: 'Other Driver', identifier: '0773334444' });
    const clash = await call('POST', '/shifts', { token: other.token, body: startBody(w.vehicleId) });
    assert.equal(clash.json.error, 'vehicle_in_use');
  });

  it('allows any start location until the company has a start place', async () => {
    const { call, newOrg, addPerson } = t;
    const { token: owner } = await newOrg('nostart');
    const v = await call('POST', '/vehicles', { token: owner, body: { plate: 'NS-1', makeModel: 'Van', type: 'van', fuelType: 'petrol' } });
    const driver = await addPerson(owner, { role: 'driver', name: 'Free Driver', identifier: '0775556666' });
    const r = await call('POST', '/shifts', { token: driver.token, body: startBody(v.json.vehicle.id, { odometerKm: 0 }) });
    assert.equal(r.status, 201);
    assert.equal(r.json.shift.startPlaceId, null);
  });
});

describe('start options', () => {
  it('lists only free vehicles and helpers, for drivers only', async () => {
    const w = await world(t, 'opts');
    const { call } = t;
    const spare = await call('POST', '/vehicles', {
      token: w.owner, body: { plate: 'SPARE-1', makeModel: 'Van', type: 'van', fuelType: 'petrol', odometerKm: 50 },
    });
    await call('POST', '/vehicles', {
      token: w.owner, body: { plate: 'RETIRED-1', makeModel: 'Van', type: 'van', fuelType: 'petrol' },
    }).then((r) => call('PATCH', `/vehicles/${r.json.vehicle.id}`, { token: w.owner, body: { active: false } }));
    await t.addPerson(w.owner, { role: 'helper', name: 'Tomas Reyes', identifier: 'tomas@example.com' });

    const before = await call('GET', '/shifts/start-options', { token: w.driver.token });
    assert.equal(before.status, 200);
    assert.deepEqual(before.json.vehicles.map((v: Json) => v.plate).sort(), [`${'opts'.toUpperCase()}-1`, 'SPARE-1']);
    assert.deepEqual(before.json.helpers.map((h: Json) => h.name), ['Tomas Reyes']);

    await call('POST', '/shifts', { token: w.driver.token, body: startBody(w.vehicleId, { helperId: before.json.helpers[0].id }) });
    const other = await t.addPerson(w.owner, { role: 'driver', name: 'Second Driver', identifier: 'second@example.com' });
    const after = await call('GET', '/shifts/start-options', { token: other.token });
    assert.deepEqual(after.json.vehicles.map((v: Json) => v.plate), ['SPARE-1']);
    assert.deepEqual(after.json.helpers, []);
    assert.equal(spare.status, 201);

    assert.equal((await call('GET', '/shifts/start-options', { token: w.owner })).status, 403);
  });
});

describe('handover away from a yard', () => {
  it('stays tracked and open until a manager accepts, and can be rejected', async () => {
    resetClock();
    const w = await world(t, 'away');
    const { call } = t;
    const d = w.driver.token;
    const started = await call('POST', '/shifts', { token: d, body: startBody(w.vehicleId) });
    const shiftId = started.json.shift.id;

    await call('POST', '/shifts/current/legs', { token: d, body: { toLat: north(20), toLng: YARD.lng, toLabel: 'Customer site' } });
    await call('POST', '/shifts/current/pings', { token: d, body: { pings: walk(0, 20) } });
    await call('POST', '/shifts/current/legs/current/arrive', { token: d, body: { lat: north(20), lng: YARD.lng } });

    const handover = { lat: north(20), lng: YARD.lng, accuracyM: 5, odometerKm: 1003, fuelPct: 40, keysHandedOver: false, notes: 'Parked at the customer' };
    const away = await call('POST', '/shifts/current/handover', { token: d, body: handover });
    assert.equal(away.status, 200);
    assert.equal(away.json.shift.status, 'pending_acceptance');
    assert.equal(away.json.shift.handover.parkedInYard, false);

    // The driver is still responsible: tracking continues, but no new legs or events.
    const more = await call('POST', '/shifts/current/pings', { token: d, body: { pings: walk(20, 21) } });
    assert.equal(more.status, 200);
    assert.equal(more.json.accepted, 1);
    assert.equal((await call('POST', '/shifts/current/legs', { token: d, body: { toPlaceId: w.yardId } })).json.error, 'shift_not_active');
    assert.equal((await call('POST', '/shifts/current/handover', { token: d, body: handover })).json.error, 'shift_not_active');

    // A driver cannot accept their own handover. A dispatcher can reject it.
    assert.equal((await call('POST', `/shifts/${shiftId}/handover/accept`, { token: d })).status, 403);
    const dispatcher = await t.addPerson(w.owner, { role: 'manager', name: 'Dee Dispatch', identifier: 'dee@example.com', preset: 'dispatcher' });
    const rej = await call('POST', `/shifts/${shiftId}/handover/reject`, { token: dispatcher.token, body: { reason: 'Park it inside the yard' } });
    assert.equal(rej.status, 200);
    assert.equal(rej.json.shift.status, 'active');
    assert.equal(rej.json.shift.rejectReason, 'Park it inside the yard');
    assert.equal(rej.json.shift.handover, null);

    // Back on the road, they return to the yard and hand over there.
    await call('POST', '/shifts/current/legs', { token: d, body: { toPlaceId: w.yardId, purpose: 'return' } });
    await call('POST', '/shifts/current/pings', { token: d, body: { pings: walk(21, 0) } });
    await call('POST', '/shifts/current/legs/current/arrive', { token: d, body: { ...YARD } });
    const home = await call('POST', '/shifts/current/handover', { token: d, body: { ...YARD, accuracyM: 5, odometerKm: 1008, fuelPct: 35, keysHandedOver: true } });
    assert.equal(home.json.shift.status, 'closed');
    assert.equal((await call('POST', `/shifts/${shiftId}/handover/accept`, { token: dispatcher.token })).json.error, 'not_pending');
  });

  it('a manager accepting closes the shift and records who accepted', async () => {
    resetClock();
    const w = await world(t, 'accept');
    const { call } = t;
    const d = w.driver.token;
    const started = await call('POST', '/shifts', { token: d, body: startBody(w.vehicleId) });
    const shiftId = started.json.shift.id;
    const body = { lat: north(30), lng: YARD.lng, accuracyM: 5, odometerKm: 1010, fuelPct: 50, keysHandedOver: true, bay: 'street' };
    assert.equal((await call('POST', '/shifts/current/handover', { token: d, body })).json.shift.status, 'pending_acceptance');

    const open = await call('GET', '/shifts?status=open', { token: w.owner });
    assert.equal(open.json.shifts.length, 1);
    assert.equal(open.json.shifts[0].status, 'pending_acceptance');

    const ok = await call('POST', `/shifts/${shiftId}/handover/accept`, { token: w.owner });
    assert.equal(ok.status, 200);
    assert.equal(ok.json.shift.status, 'closed');
    assert.ok(ok.json.shift.handover.acceptedBy);
    assert.equal((await call('GET', `/vehicles/${w.vehicleId}`, { token: w.owner })).json.vehicle.odometerKm, 1010);
    assert.equal((await call('GET', '/shifts?status=open', { token: w.owner })).json.shifts.length, 0);
    assert.equal((await call('GET', '/shifts?status=closed', { token: w.owner })).json.shifts.length, 1);
  });
});

describe('GPS pings', () => {
  it('drops bad fixes, jumps and repeats, and keeps the rest', async () => {
    resetClock();
    const w = await world(t, 'ping');
    const { call } = t;
    const d = w.driver.token;
    await call('POST', '/shifts', { token: d, body: startBody(w.vehicleId) });

    const good = walk(0, 5);
    const bad = [
      { ...walk(5, 6)[0], accuracyM: 200 },
      { lat: north(900), lng: YARD.lng, recordedAt: new Date(Date.now() + 90_000).toISOString(), accuracyM: 5 },
    ];
    const r = await call('POST', '/shifts/current/pings', { token: d, body: { pings: [...good, ...bad] } });
    assert.equal(r.status, 200, JSON.stringify(r.json));
    assert.equal(r.json.accepted, 5);
    assert.equal(r.json.rejected, 2);
    assert.ok(Math.abs(r.json.addedM - 5 * STEP_M) < 15);

    const again = await call('POST', '/shifts/current/pings', { token: d, body: { pings: good } });
    assert.equal(again.json.accepted, 0);
    assert.equal(again.json.rejected, 5);
    assert.equal(again.json.addedM, 0);

    assert.equal((await call('POST', '/shifts/current/pings', { token: d, body: { pings: [] } })).status, 400);
    assert.equal((await call('POST', '/shifts/current/pings', { token: d, body: { pings: [{ lat: 95, lng: 0, recordedAt: new Date().toISOString() }] } })).status, 400);
  });
});

describe('who can see what', () => {
  it('keeps shifts private to the driver, the viewers and the organisation', async () => {
    resetClock();
    const w = await world(t, 'see');
    const other = await world(t, 'seeb');
    const { call } = t;
    const started = await call('POST', '/shifts', { token: w.driver.token, body: startBody(w.vehicleId) });
    const id = started.json.shift.id;

    const colleague = await t.addPerson(w.owner, { role: 'driver', name: 'Colleague', identifier: '0779998888' });
    assert.equal((await call('GET', `/shifts/${id}`, { token: colleague.token })).status, 404);
    assert.equal((await call('GET', '/shifts', { token: colleague.token })).status, 403);
    assert.equal((await call('GET', `/shifts/${id}`, { token: w.driver.token })).status, 200);
    assert.equal((await call('GET', `/shifts/${id}`, { token: w.owner })).status, 200);
    assert.equal((await call('GET', `/shifts/${id}`, { token: other.owner })).status, 404);
    assert.equal((await call('GET', `/shifts/${id}/track`, { token: other.owner })).status, 404);
    assert.equal((await call('POST', `/shifts/${id}/handover/accept`, { token: other.owner })).status, 404);

    const mine = await call('GET', '/shifts/mine', { token: w.driver.token });
    assert.equal(mine.json.shifts.length, 1);
  });

  it('daily distance needs the reports permission and a sane range', async () => {
    const w = await world(t, 'rep');
    const { call } = t;
    const dispatcher = await t.addPerson(w.owner, { role: 'manager', name: 'No Reports', identifier: 'noreports@example.com', preset: 'dispatcher' });
    const fleet = await t.addPerson(w.owner, { role: 'manager', name: 'Fleet Boss', identifier: 'fleetboss@example.com', preset: 'fleet' });
    assert.equal((await call('GET', '/reports/daily-distance', { token: dispatcher.token })).status, 403);
    assert.equal((await call('GET', '/reports/daily-distance', { token: w.driver.token })).status, 403);
    const ok = await call('GET', '/reports/daily-distance', { token: fleet.token });
    assert.equal(ok.status, 200);
    assert.deepEqual(ok.json.days, []);
    assert.equal((await call('GET', '/reports/daily-distance?from=2027-02-10&to=2027-02-01', { token: fleet.token })).status, 400);
    assert.equal((await call('GET', '/reports/daily-distance?from=2027-01-01&to=2027-12-31', { token: fleet.token })).status, 400);
  });
});
