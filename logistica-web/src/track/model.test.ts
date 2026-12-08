import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { agoText, headlineOf, isFinished, pollDelayMs, stepsOf, type Tracking } from './model.js';

const base: Tracking = {
  reference: 'D-2041', organization: 'Greenfield', customerName: 'Rita', state: 'on_the_way', step: 1, onBreak: false,
  etaMinutes: 14, etaAt: '2026-12-04T10:42:00', stopsBefore: 1, destination: null, proposed: null,
  vehicle: { plate: 'LX-4821', makeModel: 'Isuzu NPR' }, driver: { firstName: 'Arjun', initials: 'A' }, position: null,
  updatedAt: '2026-12-04T10:28:00', deliveredAt: null, deliveredNote: null, feedback: null,
};

describe('tracking page wording', () => {
  it('gives the arrival time and what is ahead', () => {
    const h = headlineOf(base);
    assert.equal(h.title, 'Arriving at 10:42');
    assert.equal(h.detail, 'About 14 minutes \u00b7 1 stop before yours');
    assert.equal(headlineOf({ ...base, stopsBefore: 0, etaMinutes: 1 }).detail, 'About 1 minute');
    assert.equal(headlineOf({ ...base, state: 'arriving', etaMinutes: 1, stopsBefore: 0 }).detail, 'Less than 2 minutes');
    assert.equal(headlineOf({ ...base, stopsBefore: 3 }).detail.endsWith('3 stops before yours'), true);
  });

  it('never promises a time it does not have', () => {
    assert.equal(headlineOf({ ...base, etaAt: null, etaMinutes: null }).title, 'On the way');
    const late = headlineOf({ ...base, state: 'delayed', etaAt: null, etaMinutes: null });
    assert.equal(late.tone, 'delay');
    assert.equal(late.badge, 'Delayed');
    assert.equal(/\d\d:\d\d/.test(late.title + late.detail), false);
    assert.equal(headlineOf({ ...base, onBreak: true, etaAt: null, etaMinutes: null }).title, 'Driver is on a short break');
  });

  it('covers the states before and after the trip', () => {
    assert.equal(headlineOf({ ...base, state: 'awaiting_location', step: -1 }).title, 'Where should we deliver?');
    assert.match(headlineOf({ ...base, state: 'scheduled', step: 0, etaAt: null, etaMinutes: null }).detail, /1 stop before yours/);
    assert.equal(headlineOf({ ...base, state: 'scheduled', vehicle: null, stopsBefore: null }).title, 'We are getting your delivery ready');
    const done = headlineOf({ ...base, state: 'delivered', step: 3, deliveredAt: '2026-12-04T10:41:00', deliveredNote: 'Left with Rita, back door' });
    assert.equal(done.title, 'Delivered at 10:41');
    assert.equal(done.detail, 'Left with Rita, back door');
    assert.equal(headlineOf({ ...base, state: 'cancelled' }).title, 'This delivery was cancelled');
  });

  it('draws the step bar, with Delayed in place of On the way', () => {
    assert.deepEqual(stepsOf(base).map((s) => [s.label, s.reached]), [['Picked up', true], ['On the way', true], ['Arriving', false], ['Delivered', false]]);
    const d = stepsOf({ ...base, state: 'delayed' });
    assert.equal(d[1]!.label, 'Delayed');
    assert.equal(d[1]!.warn, true);
    assert.equal(stepsOf({ ...base, state: 'awaiting_location', step: -1 }).some((s) => s.reached), false);
  });

  it('polls quickly on the road and stops when finished', () => {
    assert.equal(pollDelayMs('on_the_way'), 5000);
    assert.equal(pollDelayMs('scheduled'), 15000);
    assert.equal(pollDelayMs('delivered'), null);
    assert.equal(pollDelayMs('cancelled'), null);
    assert.equal(isFinished('arriving'), false);
  });

  it('says how long ago something happened', () => {
    const now = Date.parse('2026-12-04T10:00:00Z');
    assert.equal(agoText(now, '2026-12-04T09:59:58Z'), 'just now');
    assert.equal(agoText(now, '2026-12-04T09:59:30Z'), '30 s ago');
    assert.equal(agoText(now, '2026-12-04T09:50:00Z'), '10 min ago');
  });
});
