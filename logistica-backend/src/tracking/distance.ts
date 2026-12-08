import { haversineM } from '../geo.js';

/** A point we trust enough to measure from. `at` is milliseconds since the epoch. */
export interface Anchor { lat: number; lng: number; at: number }
export interface TrackState { anchor: Anchor; lastAt: number | null }
export interface Ping { lat: number; lng: number; at: number; accuracyM?: number | null }

export const LIMITS = {
  /** Fixes worse than this are ignored. */
  maxAccuracyM: 50,
  /** Movement smaller than this (or the fix accuracy, if larger) is parked jitter, not driving. */
  minMoveM: 15,
  /** Faster than this (about 200 km/h) over a real distance is a GPS jump. */
  maxSpeedMps: 55,
  jumpMinM: 100,
  maxFutureMs: 5 * 60_000,
  beforeShiftToleranceMs: 2 * 60_000,
} as const;

export type RejectReason = 'low_accuracy' | 'jump' | 'stale' | 'future' | 'before_shift';
export type Verdict =
  | { status: 'accepted'; deltaM: number }
  | { status: 'jitter'; deltaM: 0 }
  | { status: 'rejected'; reason: RejectReason; deltaM: 0 };

/**
 * Decide whether a GPS ping counts towards distance. Pure: returns the verdict and the next state.
 * Pings must be fed in recorded order; older ones than the last processed are stale.
 */
export function applyPing(
  state: TrackState,
  ping: Ping,
  ctx: { now: number; shiftStart: number },
): { verdict: Verdict; state: TrackState } {
  const reject = (reason: RejectReason, advance = true): { verdict: Verdict; state: TrackState } => ({
    verdict: { status: 'rejected', reason, deltaM: 0 },
    state: advance ? { ...state, lastAt: ping.at } : state,
  });

  if (state.lastAt !== null && ping.at <= state.lastAt) return reject('stale', false);
  if (ping.at > ctx.now + LIMITS.maxFutureMs) return reject('future', false);
  if (ping.at < ctx.shiftStart - LIMITS.beforeShiftToleranceMs) return reject('before_shift', false);
  if (ping.accuracyM != null && ping.accuracyM > LIMITS.maxAccuracyM) return reject('low_accuracy');

  const d = haversineM(state.anchor.lat, state.anchor.lng, ping.lat, ping.lng);
  const seconds = Math.max((ping.at - state.anchor.at) / 1000, 1);
  if (d > LIMITS.jumpMinM && d / seconds > LIMITS.maxSpeedMps) return reject('jump');

  if (d < Math.max(LIMITS.minMoveM, ping.accuracyM ?? 0)) {
    return { verdict: { status: 'jitter', deltaM: 0 }, state: { ...state, lastAt: ping.at } };
  }
  return {
    verdict: { status: 'accepted', deltaM: d },
    state: { anchor: { lat: ping.lat, lng: ping.lng, at: ping.at }, lastAt: ping.at },
  };
}
