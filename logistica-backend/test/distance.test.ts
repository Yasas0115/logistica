import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { applyPing, type TrackState } from '../src/tracking/distance.js';
import { haversineM, insideCircle } from '../src/geo.js';

const T0 = Date.UTC(2027, 0, 10, 4, 0, 0);
const fresh = (): TrackState => ({ anchor: { lat: 6.9271, lng: 79.8612, at: T0 }, lastAt: null });
const ctx = { now: T0 + 3_600_000, shiftStart: T0 };
const north = (m: number) => 6.9271 + m / 111_195;

describe('geo', () => {
  it('measures distance and circles', () => {
    assert.ok(Math.abs(haversineM(6.9271, 79.8612, 6.9281, 79.8612) - 111.2) < 1);
    const yard = { lat: 6.9271, lng: 79.8612, radius_m: 100 };
    assert.equal(insideCircle(north(90), 79.8612, yard), true);
    assert.equal(insideCircle(north(130), 79.8612, yard), false);
    // Poor accuracy widens the circle, but only up to 100 m.
    assert.equal(insideCircle(north(130), 79.8612, yard, 40), true);
    assert.equal(insideCircle(north(250), 79.8612, yard, 500), false);
  });
});

describe('applyPing', () => {
  it('counts real movement', () => {
    const r = applyPing(fresh(), { lat: north(200), lng: 79.8612, at: T0 + 20_000, accuracyM: 8 }, ctx);
    assert.equal(r.verdict.status, 'accepted');
    assert.ok(Math.abs(r.verdict.deltaM - 200) < 2);
    assert.ok(Math.abs(r.state.anchor.lat - north(200)) < 1e-9);
  });

  it('ignores parked jitter and does not move the anchor', () => {
    const s = fresh();
    const r = applyPing(s, { lat: north(6), lng: 79.8612, at: T0 + 10_000, accuracyM: 5 }, ctx);
    assert.equal(r.verdict.status, 'jitter');
    assert.deepEqual(r.state.anchor, s.anchor);
  });

  it('adds up slow drift once it passes the threshold', () => {
    let s = fresh();
    let total = 0;
    for (let i = 1; i <= 10; i++) {
      const r = applyPing(s, { lat: north(i * 4), lng: 79.8612, at: T0 + i * 10_000, accuracyM: 5 }, ctx);
      total += r.verdict.deltaM;
      s = r.state;
    }
    assert.ok(total > 30 && total < 45, `total ${total}`);
  });

  it('rejects poor accuracy, jumps, stale, future and early pings', () => {
    const s = fresh();
    const at = T0 + 10_000;
    assert.deepEqual(applyPing(s, { lat: north(100), lng: 79.8612, at, accuracyM: 120 }, ctx).verdict, {
      status: 'rejected', reason: 'low_accuracy', deltaM: 0,
    });
    const jump = applyPing(s, { lat: north(50_000), lng: 79.8612, at, accuracyM: 5 }, ctx);
    assert.equal(jump.verdict.status === 'rejected' && jump.verdict.reason, 'jump');
    assert.equal(applyPing(s, { lat: north(100), lng: 79.8612, at: ctx.now + 10 * 60_000 }, ctx).verdict.status, 'rejected');
    assert.equal(applyPing(s, { lat: north(100), lng: 79.8612, at: T0 - 10 * 60_000 }, ctx).verdict.status, 'rejected');

    const first = applyPing(s, { lat: north(100), lng: 79.8612, at, accuracyM: 5 }, ctx);
    const stale = applyPing(first.state, { lat: north(200), lng: 79.8612, at: at - 1000, accuracyM: 5 }, ctx);
    assert.equal(stale.verdict.status === 'rejected' && stale.verdict.reason, 'stale');
  });

  it('recovers after a jump rejection once the time gap explains the distance', () => {
    const s = fresh();
    const early = applyPing(s, { lat: north(20_000), lng: 79.8612, at: T0 + 60_000, accuracyM: 5 }, ctx);
    assert.equal(early.verdict.status, 'rejected');
    const later = applyPing(early.state, { lat: north(20_000), lng: 79.8612, at: T0 + 1_800_000, accuracyM: 5 }, ctx);
    assert.equal(later.verdict.status, 'accepted');
  });
});
