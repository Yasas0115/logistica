import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { counts, filterDeliveries, needsAttention, parseCoordinates, upsert, whenOf, type Delivery } from './model.js';

let n = 0;
const make = (over: Partial<Delivery> = {}): Delivery => {
  n++;
  return {
    id: `id-${n}`, reference: `D-${2040 + n}`, status: 'assigned', customerName: 'Greenfield Supermarket', customerPhone: null,
    items: null, address: '14 Mill Road', location: { lat: 6.92, lng: 79.86 }, driverNote: null, proposed: null,
    shift: { id: 's1', driverName: 'Nimal Perera', plate: 'LX-4821', makeModel: 'Isuzu' }, stopSeq: 1, linkOpenedAt: null,
    onTheWayAt: null, deliveredAt: null, deliveredNote: null, rating: null, feedback: null,
    createdAt: `2026-12-04T0${n % 10}:00:00Z`, ...over,
  };
};

describe('deliveries list', () => {
  const list = [
    make({ status: 'awaiting_location', location: null, shift: null, customerName: 'Rita' }),
    make({ status: 'unassigned', shift: null }),
    make({ status: 'assigned' }),
    make({ status: 'on_the_way', customerName: 'Harbour Pharmacy', shift: { id: 's2', driverName: 'Kamal Silva', plate: 'LX-2210', makeModel: 'Isuzu' } }),
    make({ status: 'assigned', proposed: { lat: 1, lng: 2, accuracyM: null, address: null, note: null, at: '2026-12-04T09:00:00Z' } }),
    make({ status: 'delivered', deliveredAt: '2026-12-04T10:41:00Z' }),
    make({ status: 'cancelled', shift: null }),
  ];

  it('counts each filter', () => {
    assert.deepEqual(counts(list), { open: 5, attention: 3, road: 3, delivered: 1, cancelled: 1 });
  });

  it('flags what dispatch has to act on, but never a finished delivery', () => {
    assert.equal(needsAttention(list[0]!), true);
    assert.equal(needsAttention(list[1]!), true);
    assert.equal(needsAttention(list[2]!), false);
    assert.equal(needsAttention(list[4]!), true, 'a customer pin waiting for a decision');
    assert.equal(needsAttention(make({ status: 'delivered', proposed: list[4]!.proposed })), false);
  });

  it('searches reference, customer, driver, plate and address', () => {
    const find = (q: string) => filterDeliveries(list, 'open', q).map((d) => d.customerName);
    assert.deepEqual(find('harbour'), ['Harbour Pharmacy']);
    assert.deepEqual(find('  KAMAL '), ['Harbour Pharmacy']);
    assert.deepEqual(find('lx-2210'), ['Harbour Pharmacy']);
    assert.equal(find('mill').length, 5, 'every open delivery is at Mill Road; finished ones are not listed');
    assert.equal(filterDeliveries(list, 'delivered', 'rita').length, 0);
    assert.equal(filterDeliveries(list, 'open', list[3]!.reference.toLowerCase()).length, 1);
  });

  it('replaces by id and keeps newest first', () => {
    const a = make({ createdAt: '2026-12-05T08:00:00Z' });
    const b = make({ createdAt: '2026-12-06T08:00:00Z' });
    let l = upsert(upsert([], a), b);
    assert.deepEqual(l.map((d) => d.id), [b.id, a.id]);
    l = upsert(l, { ...a, status: 'delivered' });
    assert.equal(l.length, 2);
    assert.equal(l.find((d) => d.id === a.id)!.status, 'delivered');
  });

  it('shows the most useful time', () => {
    assert.equal(whenOf(list[5]!).label, 'Delivered');
    assert.equal(whenOf(make({ status: 'on_the_way', onTheWayAt: '2026-12-04T10:20:00Z' })).label, 'Left');
    assert.equal(whenOf(list[2]!).label, 'Created');
  });
});

describe('pasted locations', () => {
  it('reads plain coordinates', () => {
    assert.deepEqual(parseCoordinates('6.9201, 79.8673'), { lat: 6.9201, lng: 79.8673 });
    assert.deepEqual(parseCoordinates(' 6.9201 79.8673 '), { lat: 6.9201, lng: 79.8673 });
    assert.deepEqual(parseCoordinates('-33.86,151.21'), { lat: -33.86, lng: 151.21 });
  });

  it('reads Google Maps links', () => {
    assert.deepEqual(parseCoordinates('https://www.google.com/maps/place/Foo/@6.9201,79.8673,17z/data=!3m1'), { lat: 6.9201, lng: 79.8673 });
    assert.deepEqual(parseCoordinates('https://maps.google.com/?q=6.9201,79.8673'), { lat: 6.9201, lng: 79.8673 });
    assert.deepEqual(parseCoordinates('https://www.google.com/maps/place/X/data=!4m6!3d6.9201!4d79.8673'), { lat: 6.9201, lng: 79.8673 });
    assert.deepEqual(parseCoordinates('https://www.google.com/maps/search/?api=1&query=6.9201%2C79.8673'), { lat: 6.9201, lng: 79.8673 });
  });

  it('refuses anything that is not clearly a point', () => {
    for (const bad of ['', 'Mill Road', '95, 10', '10, 200', '1234', 'https://example.com', '6.9201']) {
      assert.equal(parseCoordinates(bad), null, bad);
    }
  });
});
