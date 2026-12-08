import './locationTask';
import { gps } from './gps';
import { provider } from './locationProvider';
import { queue } from './runtime';
import type { Fix } from './types';

const toPing = (f: Fix) => ({
  lat: f.lat, lng: f.lng, accuracyM: f.accuracyM, speedMps: f.speedMps, recordedAt: new Date(f.at).toISOString(),
});

let running = false;
let flushTimer: ReturnType<typeof setInterval> | undefined;

/** Records the vehicle's position for the whole shift and sends it in batches. */
export const tracker = {
  get running() { return running; },

  async start() {
    if (running) return;
    running = true;
    await queue.load();
    // In the background where allowed, otherwise while the app is open.
    const background = await provider.startBackground();
    if (!background) gps.acquire('tracker', (f) => { void queue.add(toPing(f)); });
    flushTimer = setInterval(() => { void queue.flush(); }, 10_000);
    void queue.flush();
  },

  async stop() {
    if (!running) return;
    running = false;
    clearInterval(flushTimer);
    gps.release('tracker');
    await provider.stopBackground();
    await queue.persistNow();
  },

  /** Send what is waiting. Call this before handing over: once the shift is closed the server refuses pings. */
  flushNow: () => queue.flush(),
};
