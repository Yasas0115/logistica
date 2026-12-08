import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { boardReducer, initialBoard, sortedShifts, summarize, urgencyOf } from './reducer.js';
import type { BoardShift } from './types.js';

const NOW = Date.parse('2027-01-10T10:00:00Z');
const shift = (id: string, extra: Partial<BoardShift> = {}): BoardShift => ({
  id, status: 'active', driver: { id: `d-${id}`, name: `Driver ${id}` }, helper: null,
  vehicle: { id: `v-${id}`, plate: `P-${id}`, makeModel: 'Truck' },
  startedAt: new Date(NOW - 3_600_000).toISOString(), startPlaceId: null, startOdometerKm: 1000, startFuelPct: 80,
  distanceM: 0, distanceKm: 0, currentLeg: null, legsDone: 0, onHold: null,
  position: { lat: 6.9, lng: 79.8, at: new Date(NOW - 10_000).toISOString() },
  handover: null, rejectReason: null, closedAt: null, ...extra,
});

describe('boardReducer', () => {
  it('replaces the board from a snapshot and ignores closed shifts', () => {
    const s = boardReducer(initialBoard, { type: 'snapshot', shifts: [shift('a'), shift('b', { status: 'closed' })] });
    assert.deepEqual(Object.keys(s.shifts), ['a']);
    assert.equal(s.loaded, true);
  });

  it('adds started shifts and removes closed ones with their trail', () => {
    let s = boardReducer(initialBoard, { type: 'shift', shift: shift('a') });
    s = boardReducer(s, { type: 'position', shiftId: 'a', lat: 1, lng: 2, at: new Date(NOW).toISOString(), distanceM: 50 });
    assert.equal(s.trails['a']?.length, 1);
    s = boardReducer(s, { type: 'shift', shift: shift('a', { status: 'closed' }) });
    assert.deepEqual(s.shifts, {});
    assert.deepEqual(s.trails, {});
  });

  it('applies positions and ignores older ones', () => {
    let s = boardReducer(initialBoard, { type: 'shift', shift: shift('a') });
    s = boardReducer(s, { type: 'position', shiftId: 'a', lat: 7, lng: 80, at: new Date(NOW).toISOString(), distanceM: 1234 });
    assert.equal(s.shifts['a']?.position?.lat, 7);
    assert.equal(s.shifts['a']?.distanceKm, 1.2);
    const stale = boardReducer(s, { type: 'position', shiftId: 'a', lat: 0, lng: 0, at: new Date(NOW - 60_000).toISOString(), distanceM: 5 });
    assert.equal(stale, s);
    assert.equal(boardReducer(s, { type: 'position', shiftId: 'zzz', lat: 0, lng: 0, at: new Date(NOW).toISOString(), distanceM: 5 }), s);
  });

  it('keeps a newer live position when an older shift payload arrives', () => {
    let s = boardReducer(initialBoard, { type: 'shift', shift: shift('a') });
    s = boardReducer(s, { type: 'position', shiftId: 'a', lat: 7, lng: 80, at: new Date(NOW).toISOString(), distanceM: 900 });
    s = boardReducer(s, { type: 'shift', shift: shift('a', { onHold: 'breakdown', distanceM: 400 }) });
    assert.equal(s.shifts['a']?.position?.lat, 7);
    assert.equal(s.shifts['a']?.distanceM, 900);
    assert.equal(s.shifts['a']?.onHold, 'breakdown');
  });

  it('tracks the current leg and hold from live events', () => {
    let s = boardReducer(initialBoard, { type: 'shift', shift: shift('a') });
    const place = { placeId: null, lat: 0, lng: 0 };
    s = boardReducer(s, { type: 'leg', shiftId: 'a', leg: { id: 'l1', status: 'active', purpose: 'delivery', from: { ...place, label: 'Yard' }, to: { ...place, label: 'Port' } } });
    assert.deepEqual(s.shifts['a']?.currentLeg, { from: 'Yard', to: 'Port', purpose: 'delivery' });
    s = boardReducer(s, { type: 'leg', shiftId: 'a', leg: { id: 'l1', status: 'done', purpose: 'delivery', from: { ...place, label: 'Yard' }, to: { ...place, label: 'Port' } } });
    assert.equal(s.shifts['a']?.currentLeg, null);
    assert.equal(s.shifts['a']?.legsDone, 1);
    s = boardReducer(s, { type: 'hold', shiftId: 'a', onHold: 'garage' });
    assert.equal(s.shifts['a']?.onHold, 'garage');
  });

  it('puts loaded history before live points in the trail', () => {
    let s = boardReducer(initialBoard, { type: 'shift', shift: shift('a') });
    s = boardReducer(s, { type: 'position', shiftId: 'a', lat: 3, lng: 3, at: new Date(NOW).toISOString(), distanceM: 1 });
    s = boardReducer(s, { type: 'trail', shiftId: 'a', points: [[1, 1], [2, 2]] });
    assert.deepEqual(s.trails['a'], [[1, 1], [2, 2], [3, 3]]);
  });
});

describe('urgency', () => {
  it('ranks handovers, holds and silent vehicles above healthy ones', () => {
    const stale = new Date(NOW - 5 * 60_000).toISOString();
    const shifts = [
      shift('ok'),
      shift('silent', { position: { lat: 1, lng: 1, at: stale } }),
      shift('hold', { onHold: 'breakdown' }),
      shift('wait', { status: 'pending_acceptance' }),
    ];
    let s = initialBoard;
    for (const x of shifts) s = boardReducer(s, { type: 'shift', shift: x });
    assert.deepEqual(sortedShifts(s, NOW).map((x) => x.id), ['wait', 'hold', 'silent', 'ok']);
    assert.equal(urgencyOf(shift('n', { position: null }), NOW), 'silent');
    assert.deepEqual(summarize(shifts, NOW), { total: 4, onRoad: 2, hold: 1, handover: 1, silent: 1, km: 0 });
  });
});
