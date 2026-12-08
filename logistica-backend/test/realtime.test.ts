import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { io, type Socket } from 'socket.io-client';
import { YARD, STEP_M, north, resetClock, startBody, startTestApp, walk, world } from './helpers.js';

let t: Awaited<ReturnType<typeof startTestApp>>;
let url: string;
const sockets: Socket[] = [];

before(async () => {
  t = await startTestApp();
  url = await t.listen();
});
after(async () => {
  sockets.forEach((s) => s.close());
  await t.close();
});

/** Connect and start recording every event, so none is missed between connecting and listening. */
function connect(token: string | undefined) {
  const socket = io(url, { auth: token ? { token } : {}, transports: ['websocket'], reconnection: false, forceNew: true });
  sockets.push(socket);
  const seen: { event: string; payload: any }[] = [];
  socket.onAny((event, payload) => seen.push({ event, payload }));
  const opened = new Promise<void>((resolve, reject) => {
    socket.on('connect', () => resolve());
    socket.on('connect_error', (e) => reject(e));
  });
  return { socket, seen, opened };
}

async function waitFor(seen: { event: string; payload: any }[], event: string, ms = 2000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const hit = seen.find((e) => e.event === event);
    if (hit) return hit.payload;
    await new Promise((r) => setTimeout(r, 15));
  }
  throw new Error(`no ${event} within ${ms} ms, saw: ${seen.map((e) => e.event).join(', ') || 'nothing'}`);
}
/** The socket event can land a moment after the HTTP reply, so poll for the latest one. */
async function waitLast(seen: { event: string; payload: any }[], event: string, ok: (p: any) => boolean, ms = 2000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const hit = seen.filter((e) => e.event === event).map((e) => e.payload).reverse().find(ok);
    if (hit) return hit;
    await new Promise((r) => setTimeout(r, 15));
  }
  throw new Error(`no matching ${event} within ${ms} ms`);
}
const quiet = (ms = 300) => new Promise((r) => setTimeout(r, ms));

describe('socket access', () => {
  it('refuses a connection without a valid token', async () => {
    await assert.rejects(connect(undefined).opened, /unauthorized/);
    await assert.rejects(connect('not-a-token').opened, /unauthorized/);
  });

  it('drops a person the moment they are disabled', async () => {
    const w = await world(t, 'rtdis');
    const c = connect(w.driver.token);
    await c.opened;
    const gone = new Promise<string>((resolve) => c.socket.on('disconnect', resolve));
    const team = await t.call('GET', '/team', { token: w.owner });
    const member = team.json.members.find((m: any) => m.role === 'driver');
    await t.call('PATCH', `/team/${member.id}`, { token: w.owner, body: { status: 'disabled' } });
    assert.equal(await gone, 'io server disconnect');
    await assert.rejects(connect(w.driver.token).opened, /unauthorized/);
  });

  it('disconnects when the access token runs out', async () => {
    const w = await world(t, 'rtexp');
    const me = await t.call('GET', '/me', { token: w.owner });
    const shortToken = t.app.jwt.sign({ sub: me.json.user.id }, { expiresIn: 2 });
    const c = connect(shortToken);
    await c.opened;
    const started = Date.now();
    await new Promise<void>((resolve) => c.socket.on('disconnect', () => resolve()));
    assert.ok(Date.now() - started < 4000);
  });
});

describe('live board', () => {
  it('shows a day as it happens, and tells the driver the handover decision', async () => {
    resetClock();
    const w = await world(t, 'rtday');
    const { call } = t;
    const d = w.driver.token;

    const board = connect(w.owner);
    const driverSock = connect(d);
    await Promise.all([board.opened, driverSock.opened]);
    const empty = await waitFor(board.seen, 'board:snapshot');
    assert.deepEqual(empty.shifts, []);

    const started = await call('POST', '/shifts', { token: d, body: startBody(w.vehicleId) });
    const shiftId = started.json.shift.id;
    const s1 = await waitFor(board.seen, 'shift:started');
    assert.equal(s1.shift.id, shiftId);
    assert.equal(s1.shift.driver.name, 'Nimal Perera');

    await call('POST', '/shifts/current/legs', { token: d, body: { toPlaceId: w.warehouseId } });
    const leg = await waitFor(board.seen, 'leg:updated');
    assert.equal(leg.leg.to.label, 'Port Warehouse');
    assert.equal(leg.leg.status, 'active');

    await call('POST', '/shifts/current/pings', { token: d, body: { pings: walk(0, 10) } });
    const pos = await waitFor(board.seen, 'shift:position');
    assert.equal(pos.shiftId, shiftId);
    assert.ok(Math.abs(pos.lat - north(10)) < 1e-6);
    assert.ok(Math.abs(pos.distanceM - 10 * STEP_M) < 20);

    await call('POST', '/shifts/current/events', { token: d, body: { kind: 'breakdown', note: 'Engine light' } });
    const ev = await waitFor(board.seen, 'vehicle:event');
    assert.equal(ev.event.kind, 'breakdown');
    assert.equal(ev.onHold, 'breakdown');
    await call('POST', '/shifts/current/events', { token: d, body: { kind: 'resume' } });

    await call('POST', '/shifts/current/legs/current/arrive', { token: d, body: { lat: north(10), lng: YARD.lng } });
    await waitLast(board.seen, 'leg:updated', (p) => p.leg.status === 'done');

    // Parked away from the yard: the board sees it waiting, and the driver is told the decision.
    await call('POST', '/shifts/current/handover', {
      token: d, body: { lat: north(10), lng: YARD.lng, accuracyM: 5, odometerKm: 1003, fuelPct: 50, keysHandedOver: true },
    });
    await waitLast(board.seen, 'shift:updated', (p) => p.shift.status === 'pending_acceptance');

    await call('POST', `/shifts/${shiftId}/handover/reject`, { token: w.owner, body: { reason: 'Park in the yard' } });
    const rejected = await waitFor(driverSock.seen, 'handover:rejected');
    assert.equal(rejected.reason, 'Park in the yard');

    await call('POST', '/shifts/current/handover', {
      token: d, body: { lat: north(10), lng: YARD.lng, accuracyM: 5, odometerKm: 1003, fuelPct: 50, keysHandedOver: true },
    });
    await call('POST', `/shifts/${shiftId}/handover/accept`, { token: w.owner });
    await waitFor(driverSock.seen, 'handover:accepted');
    await waitLast(board.seen, 'shift:updated', (p) => p.shift.status === 'closed');

    // Drivers are not on the board.
    assert.ok(!driverSock.seen.some((e) => e.event === 'board:snapshot' || e.event === 'shift:position' || e.event === 'shift:started'));
  });

  it('sends a snapshot of open shifts to a board that connects late', async () => {
    resetClock();
    const w = await world(t, 'rtlate');
    await t.call('POST', '/shifts', { token: w.driver.token, body: startBody(w.vehicleId) });
    const board = connect(w.owner);
    await board.opened;
    const snap = await waitFor(board.seen, 'board:snapshot');
    assert.equal(snap.shifts.length, 1);
    assert.equal(snap.shifts[0].vehicle.plate, 'RTLATE-1');
  });

  it('never leaks one organisation to another, or to people without board rights', async () => {
    resetClock();
    const a = await world(t, 'rtiso');
    const b = await world(t, 'rtisob');
    const fleetOnly = await t.addPerson(a.owner, { role: 'manager', name: 'Fleet', identifier: 'rtfleet@example.com', preset: 'fleet' });
    const dispatcher = await t.addPerson(a.owner, { role: 'manager', name: 'Dispatch', identifier: 'rtdisp@example.com', preset: 'dispatcher' });

    const other = connect(b.owner);
    const noAccess = connect(await (async () => {
      // A manager with no viewer permission: build one with only fleet.manage.
      const r = await t.call('POST', '/team/invites', {
        token: a.owner, body: { role: 'manager', name: 'Only Fleet', identifier: 'onlyfleet@example.com', permissions: ['fleet.manage'] },
      });
      const acc = await t.call('POST', '/auth/accept-invite', {
        body: { identifier: 'onlyfleet@example.com', code: r.json.code, password: 'driver-pass-1' },
      });
      return acc.json.accessToken as string;
    })());
    const ok = connect(dispatcher.token);
    const reports = connect(fleetOnly.token);
    await Promise.all([other.opened, noAccess.opened, ok.opened, reports.opened]);

    await t.call('POST', '/shifts', { token: a.driver.token, body: startBody(a.vehicleId) });
    await waitFor(ok.seen, 'shift:started');
    await waitFor(reports.seen, 'shift:started');
    await quiet();
    assert.deepEqual(other.seen.filter((e) => e.event !== 'board:snapshot'), []);
    assert.deepEqual(noAccess.seen, []);
  });
});

describe('delivery events', () => {
  it('reach dispatch of the same organisation only, with no secret in them', async () => {
    resetClock();
    const w = await world(t, 'rtdel');
    const other = await world(t, 'rtdel2');
    const dispatch = connect(w.owner);
    const outsider = connect(other.owner);
    const driver = connect(w.driver.token);
    await Promise.all([dispatch.opened, outsider.opened, driver.opened]);

    const made = await t.call('POST', '/deliveries', { token: w.owner, body: { customerName: 'Live Customer', lat: north(5), lng: YARD.lng } });
    const created = await waitFor(dispatch.seen, 'delivery:created');
    assert.equal(created.delivery.customerName, 'Live Customer');
    assert.equal(JSON.stringify(created).includes('token'), false);
    assert.equal(JSON.stringify(created).includes(made.json.trackingUrl.split('/t/')[1]), false);

    // A customer's pin and a feedback reach dispatch without anyone refreshing.
    const token = made.json.trackingUrl.split('/t/')[1] as string;
    await t.call('POST', `/public/track/${token}/location`, { body: { lat: north(6), lng: YARD.lng, address: 'New spot' } });
    const proposed = await waitLast(dispatch.seen, 'delivery:updated', (p) => p.delivery.proposed?.address === 'New spot');
    assert.equal(proposed.delivery.id, made.json.delivery.id);

    // Putting it on a shift, and the shift closing without delivering it, both show up.
    const shiftId = (await t.call('POST', '/shifts', { token: w.driver.token, body: startBody(w.vehicleId) })).json.shift.id as string;
    await t.call('POST', `/deliveries/${made.json.delivery.id}/assign`, { token: w.owner, body: { shiftId } });
    await waitLast(dispatch.seen, 'delivery:updated', (p) => p.delivery.status === 'assigned');
    await t.call('POST', '/shifts/current/handover', {
      token: w.driver.token, body: { ...YARD, accuracyM: 5, odometerKm: 1001, fuelPct: 70, keysHandedOver: true },
    });
    await waitLast(dispatch.seen, 'delivery:updated', (p) => p.delivery.status === 'unassigned' && p.delivery.shift === null);

    await quiet();
    assert.equal(outsider.seen.some((e) => e.event.startsWith('delivery:')), false, 'another organisation heard about it');
    assert.equal(driver.seen.some((e) => e.event.startsWith('delivery:')), false, 'a driver heard about it');
  });
});
