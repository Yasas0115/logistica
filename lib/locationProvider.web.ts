import type { Fix } from './types';

export type Permission = 'granted' | 'denied' | 'undetermined';

/**
 * Browser location, for trying the app on a laptop. Set EXPO_PUBLIC_FAKE_GPS="lat,lng" to pretend
 * to be somewhere (for example at the yard); then window.__moveTo(lat, lng) moves the "vehicle".
 */
const fake = process.env.EXPO_PUBLIC_FAKE_GPS?.split(',').map(Number);
const fakeAt = fake && fake.length === 2 && fake.every(Number.isFinite) ? { lat: fake[0]!, lng: fake[1]! } : null;
let current = fakeAt;
if (fakeAt) (globalThis as Record<string, unknown>).__moveTo = (lat: number, lng: number) => { current = { lat, lng }; };

export const provider = {
  async permission(): Promise<Permission> {
    if (fakeAt) return 'granted';
    try {
      const s = await navigator.permissions.query({ name: 'geolocation' });
      return s.state === 'prompt' ? 'undetermined' : s.state;
    } catch {
      return 'undetermined';
    }
  },

  async request(): Promise<'granted' | 'denied'> {
    if (fakeAt) return 'granted';
    return new Promise((resolve) =>
      navigator.geolocation.getCurrentPosition(() => resolve('granted'), () => resolve('denied')),
    );
  },

  async watch(cb: (f: Fix) => void): Promise<() => void> {
    if (current) {
      const tick = () => cb({ lat: current!.lat, lng: current!.lng, accuracyM: 6, speedMps: null, at: Date.now() });
      tick();
      const t = setInterval(tick, 2000);
      return () => clearInterval(t);
    }
    const id = navigator.geolocation.watchPosition(
      (p) => cb({
        lat: p.coords.latitude, lng: p.coords.longitude, accuracyM: p.coords.accuracy,
        speedMps: p.coords.speed, at: p.timestamp,
      }),
      () => undefined,
      { enableHighAccuracy: true },
    );
    return () => navigator.geolocation.clearWatch(id);
  },

  async startBackground(): Promise<boolean> { return false; },
  async stopBackground(): Promise<void> {},
};
