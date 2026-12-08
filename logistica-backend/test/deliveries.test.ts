import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { YARD, north, resetClock, startBody, startTestApp, walk, world, type Json } from './helpers.js';

let t: Awaited<ReturnType<typeof startTestApp>>;
before(async () => { t = await startTestApp(); });
after(async () => { await t.close(); });

const tokenOf = (url: string) => url.split('/t/')[1]!;
const DROP = { lat: north(10), lng: YARD.lng };

async function createDelivery(owner: string, body: Json = {}) {
  const r = await t.call('POST', '/deliveries', { token: owner, body: { customerName: 'Greenfield Supermarket', ...body } });
  assert.equal(r.status, 201, JSON.stringify(r.json));
  return { id: r.json.delivery.id as string, token: tokenOf(r.json.trackingUrl as string), json: r.json };
}
const track = (token: string) => t.call('GET', `/public/track/${token}`);

describe('deliveries and the customer link', () => {
  it('follows one delivery from a customer pin to a delivered stop', async () => {
    resetClock();
    const w = await world(t, 'trk');
    const o = w.owner;
    const d = w.driver.token;

    // No location yet: the customer is asked for one.
    const a = await createDelivery(o, { customerPhone: '+94 77 123 4567', items: '12 cartons' });
    assert.equal(a.json.delivery.reference, 'D-2041');
    assert.equal(a.json.delivery.status, 'awaiting_location');
    assert.match(a.json.trackingUrl, /\/t\/[A-Za-z0-9_-]{43}$/);
    assert.equal(JSON.stringify(a.json).includes('token_hash'), false);
    const first = await track(a.token);
    assert.equal(first.status, 200);
    assert.equal(first.json.state, 'awaiting_location');
    assert.equal(first.json.reference, 'D-2041');

    // The customer drops a pin. It does not move anything until dispatch accepts it.
    const pin = await t.call('POST', `/public/track/${a.token}/location`, {
      body: { ...DROP, accuracyM: 6, address: '14 Mill Road', note: 'Back door, ring twice' },
    });
    assert.equal(pin.status, 200, JSON.stringify(pin.json));
    assert.equal(pin.json.proposed.address, '14 Mill Road');
    const seen = (await t.call('GET', `/deliveries/${a.id}`, { token: o })).json.delivery;
    assert.equal(seen.status, 'awaiting_location');
    assert.equal(seen.location, null);
    assert.equal(seen.proposed.note, 'Back door, ring twice');
    assert.ok(seen.linkOpenedAt);
    // Cannot be put on a shift before it has a drop-off point.
    const started = await t.call('POST', '/shifts', { token: d, body: startBody(w.vehicleId) });
    const shiftId = started.json.shift.id as string;
    assert.equal((await t.call('POST', `/deliveries/${a.id}/assign`, { token: o, body: { shiftId } })).status, 409);

    const acc = await t.call('POST', `/deliveries/${a.id}/accept-location`, { token: o });
    assert.equal(acc.status, 200, JSON.stringify(acc.json));
    assert.equal(acc.json.delivery.status, 'unassigned');
    assert.equal(acc.json.delivery.location.lat, DROP.lat);
    assert.equal(acc.json.delivery.driverNote, 'Back door, ring twice');
    assert.equal(acc.json.delivery.proposed, null);

    // A second delivery with a pin set by the owner, assigned after the first.
    const b = await createDelivery(o, { customerName: 'Harbour Pharmacy', ...DROP, lat: north(14), address: '3 Harbour Rd' });
    assert.equal(b.json.delivery.reference, 'D-2042');
    assert.equal(b.json.delivery.status, 'unassigned');
    assert.equal((await t.call('POST', `/deliveries/${a.id}/assign`, { token: o, body: { shiftId } })).status, 200);
    assert.equal((await t.call('POST', `/deliveries/${b.id}/assign`, { token: o, body: { shiftId } })).status, 200);

    const sched = (await track(b.token)).json;
    assert.equal(sched.state, 'scheduled');
    assert.equal(sched.step, 0);
    assert.equal(sched.stopsBefore, 1);
    assert.equal(sched.etaAt, null);
    assert.equal(sched.vehicle.plate, 'TRK-1');
    assert.equal(sched.driver.firstName, 'Nimal');
    assert.equal(sched.position, null, 'no position before the vehicle is on its way to this customer');

    // The driver sees both stops in order and starts the first one.
    const mine = await t.call('GET', '/shifts/current/deliveries', { token: d });
    assert.deepEqual(mine.json.deliveries.map((x: Json) => x.reference), ['D-2041', 'D-2042']);
    // A delivery on another shift's list, or a made-up id, cannot be started.
    assert.equal((await t.call('POST', '/shifts/current/legs', { token: d, body: { deliveryId: '00000000-0000-4000-8000-000000000000' } })).status, 400);
    const leg = await t.call('POST', '/shifts/current/legs', { token: d, body: { deliveryId: a.id } });
    assert.equal(leg.status, 201, JSON.stringify(leg.json));
    assert.equal(leg.json.leg.purpose, 'delivery');
    assert.equal(leg.json.leg.deliveryId, a.id);
    assert.equal(leg.json.leg.to.label, 'Greenfield Supermarket');
    assert.equal((await t.call('POST', '/shifts/current/legs', { token: d, body: { deliveryId: a.id } })).status, 409);

    // Straight after leaving, the position is still the yard: 10 steps (about 1.1 km) from the drop-off.
    const wait = (await track(a.token)).json;
    assert.equal(wait.state, 'on_the_way');
    assert.equal(wait.step, 1);
    assert.ok(wait.etaMinutes >= 3 && wait.etaMinutes <= 5, `eta ${wait.etaMinutes}`);

    await t.call('POST', '/shifts/current/pings', { token: d, body: { pings: walk(0, 3) } });
    const road = (await track(a.token)).json;
    assert.equal(road.state, 'on_the_way');
    assert.equal(road.stopsBefore, 0);
    assert.ok(road.position && !road.position.stale);
    assert.ok(road.etaMinutes >= 2 && road.etaMinutes <= 5, `eta ${road.etaMinutes}`);
    assert.ok(Date.parse(road.etaAt) > Date.now());
    assert.equal((await track(b.token)).json.stopsBefore, 1);

    // Close to the address the customer is told the vehicle is arriving.
    await t.call('POST', '/shifts/current/pings', { token: d, body: { pings: walk(3, 8) } });
    const near = (await track(a.token)).json;
    assert.equal(near.state, 'arriving');
    assert.equal(near.step, 2);

    // A breakdown is a delay with no promised time, and clears when the driver is moving again.
    await t.call('POST', '/shifts/current/events', { token: d, body: { kind: 'breakdown', note: 'Flat tyre' } });
    const broke = (await track(a.token)).json;
    assert.equal(broke.state, 'delayed');
    assert.equal(broke.etaAt, null);
    await t.call('POST', '/shifts/current/events', { token: d, body: { kind: 'resume' } });
    assert.equal((await track(a.token)).json.state, 'arriving');

    // A break pauses the clock without calling it a delay.
    await t.call('POST', '/shifts/current/events', { token: d, body: { kind: 'rest' } });
    const rest = (await track(a.token)).json;
    assert.equal(rest.onBreak, true);
    assert.equal(rest.etaAt, null);
    await t.call('POST', '/shifts/current/events', { token: d, body: { kind: 'resume' } });

    // Arriving is the delivery.
    await t.call('POST', '/shifts/current/pings', { token: d, body: { pings: walk(8, 10) } });
    const arr = await t.call('POST', '/shifts/current/legs/current/arrive', { token: d, body: { ...DROP, accuracyM: 5, note: 'Left with Rita, back door' } });
    assert.equal(arr.status, 200, JSON.stringify(arr.json));
    const done = (await track(a.token)).json;
    assert.equal(done.state, 'delivered');
    assert.equal(done.step, 3);
    assert.equal(done.deliveredNote, 'Left with Rita, back door');
    assert.equal(done.position, null, 'the driver stops being visible once delivered');
    assert.equal(done.etaAt, null);

    // Feedback, once.
    assert.equal((await t.call('POST', `/public/track/${b.token}/feedback`, { body: { rating: 5 } })).status, 409);
    assert.equal((await t.call('POST', `/public/track/${a.token}/feedback`, { body: { rating: 6 } })).status, 400);
    const fb = await t.call('POST', `/public/track/${a.token}/feedback`, { body: { rating: 4, comment: 'Arrived earlier than expected' } });
    assert.equal(fb.status, 200);
    assert.deepEqual(fb.json.feedback, { rating: 4, comment: 'Arrived earlier than expected' });
    assert.equal((await t.call('POST', `/public/track/${a.token}/feedback`, { body: { rating: 1 } })).status, 409);
    assert.equal((await t.call('GET', `/deliveries/${a.id}`, { token: o })).json.delivery.rating, 4);

    // The second stop is next on the same shift.
    assert.equal((await track(b.token)).json.stopsBefore, 0);
  });

  it('shows a customer nothing they should not see', async () => {
    const w = await world(t, 'priv');
    const a = await createDelivery(w.owner, { ...DROP, customerPhone: '+94771234567', items: 'Secret cargo' });
    const body = JSON.stringify((await track(a.token)).json);
    for (const leak of ['+94771234567', 'Secret cargo', w.driver.id, w.vehicleId, 'driver-priv@example.com', 'Perera', a.id, 'org_id', 'token']) {
      assert.equal(body.includes(leak), false, `public view leaks ${leak}`);
    }
  });

  it('rejects unknown, malformed and replaced links, and keeps organisations apart', async () => {
    const w = await world(t, 'lnk');
    const other = await world(t, 'oth');
    const a = await createDelivery(w.owner, DROP);

    assert.equal((await track('x'.repeat(43))).status, 404);
    assert.equal((await track('short')).status, 404);
    assert.equal((await t.call('POST', `/public/track/${'y'.repeat(43)}/location`, { body: DROP })).status, 404);
    assert.equal((await track(a.token)).json.reference.startsWith('D-'), true);

    // Another organisation cannot read, assign or cancel it.
    assert.equal((await t.call('GET', `/deliveries/${a.id}`, { token: other.owner })).status, 404);
    assert.equal((await t.call('POST', `/deliveries/${a.id}/cancel`, { token: other.owner })).status, 404);
    assert.equal((await t.call('GET', '/deliveries', { token: other.owner })).json.deliveries.length, 0);

    // A new link replaces the old one.
    const fresh = await t.call('POST', `/deliveries/${a.id}/link`, { token: w.owner });
    assert.equal(fresh.status, 200);
    assert.equal((await track(a.token)).status, 404);
    assert.equal((await track(tokenOf(fresh.json.trackingUrl))).status, 200);
  });

  it('keeps dispatch actions to people with the permission', async () => {
    const w = await world(t, 'perm');
    const a = await createDelivery(w.owner, DROP);
    assert.equal((await t.call('POST', '/deliveries', { token: w.driver.token, body: { customerName: 'Nope' } })).status, 403);
    assert.equal((await t.call('GET', '/deliveries', { token: w.driver.token })).status, 403);
    assert.equal((await t.call('POST', '/deliveries', { body: { customerName: 'Nope' } })).status, 401);

    const viewer = await t.addPerson(w.owner, {
      role: 'manager', name: 'Reports Only', identifier: 'reports-perm@example.com', permissions: ['reports.view'],
    });
    assert.equal((await t.call('GET', '/deliveries', { token: viewer.token })).status, 200);
    assert.equal((await t.call('POST', '/deliveries', { token: viewer.token, body: { customerName: 'Nope' } })).status, 403);
    assert.equal((await t.call('POST', `/deliveries/${a.id}/cancel`, { token: viewer.token })).status, 403);

    // Bad input.
    assert.equal((await t.call('POST', '/deliveries', { token: w.owner, body: { customerName: 'X' } })).status, 400);
    assert.equal((await t.call('POST', '/deliveries', { token: w.owner, body: { customerName: 'Half Pin', lat: 6.9 } })).status, 400);
    assert.equal((await t.call('POST', '/deliveries', { token: w.owner, body: { customerName: 'Bad Phone', customerPhone: 'call me' } })).status, 400);
  });

  it('cancelling a stop on the way ends the driver leg, and a closed shift releases what was not delivered', async () => {
    const w = await world(t, 'rel');
    const d = w.driver.token;
    const a = await createDelivery(w.owner, DROP);
    const b = await createDelivery(w.owner, { customerName: 'Second Stop', lat: north(12), lng: YARD.lng });
    const shiftId = (await t.call('POST', '/shifts', { token: d, body: startBody(w.vehicleId) })).json.shift.id as string;
    await t.call('POST', `/deliveries/${a.id}/assign`, { token: w.owner, body: { shiftId } });
    await t.call('POST', `/deliveries/${b.id}/assign`, { token: w.owner, body: { shiftId } });

    await t.call('POST', '/shifts/current/legs', { token: d, body: { deliveryId: a.id } });
    const cancel = await t.call('POST', `/deliveries/${a.id}/cancel`, { token: w.owner });
    assert.equal(cancel.status, 200);
    assert.equal(cancel.json.delivery.status, 'cancelled');
    assert.equal((await t.call('GET', '/shifts/current', { token: d })).json.legs.at(-1).status, 'cancelled');
    assert.equal((await track(a.token)).json.state, 'cancelled');
    // Cancelled deliveries cannot be changed or started.
    assert.equal((await t.call('PATCH', `/deliveries/${a.id}`, { token: w.owner, body: { items: 'x' } })).status, 409);
    assert.equal((await t.call('POST', `/public/track/${a.token}/location`, { body: DROP })).status, 409);

    // A cancelled leg on the driver side returns the stop to the shift.
    const l = await t.call('POST', '/shifts/current/legs', { token: d, body: { deliveryId: b.id } });
    assert.equal(l.status, 201);
    assert.equal((await t.call('GET', `/deliveries/${b.id}`, { token: w.owner })).json.delivery.status, 'on_the_way');
    await t.call('POST', '/shifts/current/legs/current/cancel', { token: d });
    assert.equal((await t.call('GET', `/deliveries/${b.id}`, { token: w.owner })).json.delivery.status, 'assigned');
    assert.equal((await track(b.token)).json.state, 'scheduled');

    // Handing the vehicle over in the yard closes the shift, and the stop goes back to the pool.
    const ho = await t.call('POST', '/shifts/current/handover', {
      token: d, body: { ...YARD, accuracyM: 5, odometerKm: 1001, fuelPct: 70, keysHandedOver: true, bay: 'Bay 1' },
    });
    assert.equal(ho.status, 200, JSON.stringify(ho.json));
    const back = (await t.call('GET', `/deliveries/${b.id}`, { token: w.owner })).json.delivery;
    assert.equal(back.status, 'unassigned');
    assert.equal(back.shift, null);
    const view = (await track(b.token)).json;
    assert.equal(view.state, 'scheduled');
    assert.equal(view.vehicle, null);
  });

  it('lets a customer change their pin while the driver is on the way, and only dispatch applies it', async () => {
    const w = await world(t, 'mov');
    const d = w.driver.token;
    const a = await createDelivery(w.owner, DROP);
    const shiftId = (await t.call('POST', '/shifts', { token: d, body: startBody(w.vehicleId) })).json.shift.id as string;
    await t.call('POST', `/deliveries/${a.id}/assign`, { token: w.owner, body: { shiftId } });
    await t.call('POST', '/shifts/current/legs', { token: d, body: { deliveryId: a.id } });

    const moved = { lat: north(12), lng: YARD.lng };
    assert.equal((await t.call('POST', `/public/track/${a.token}/location`, { body: moved })).status, 200);
    assert.equal((await track(a.token)).json.destination.lat, DROP.lat, 'unchanged until dispatch accepts');
    // Dispatch cannot edit the pin directly while on the way, but can accept the customer's.
    assert.equal((await t.call('PATCH', `/deliveries/${a.id}`, { token: w.owner, body: { ...moved } })).status, 409);
    assert.equal((await t.call('POST', `/deliveries/${a.id}/accept-location`, { token: w.owner })).status, 200);
    assert.equal((await track(a.token)).json.destination.lat, moved.lat);
    const cur = (await t.call('GET', '/shifts/current', { token: d })).json;
    assert.equal(cur.legs.at(-1).to.lat, moved.lat, "the driver's leg follows the new pin");

    // "Ask again" drops a proposal.
    await t.call('POST', `/public/track/${a.token}/location`, { body: { ...DROP } });
    assert.equal((await t.call('POST', `/deliveries/${a.id}/reject-location`, { token: w.owner })).status, 200);
    assert.equal((await track(a.token)).json.proposed, null);
    assert.equal((await t.call('POST', `/deliveries/${a.id}/reject-location`, { token: w.owner })).status, 409);
  });
});
