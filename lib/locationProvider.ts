import * as Location from 'expo-location';
import type { Fix } from './types';
import { LOCATION_TASK } from './locationTaskName';

export type Permission = 'granted' | 'denied' | 'undetermined';

const toFix = (l: Location.LocationObject): Fix => ({
  lat: l.coords.latitude,
  lng: l.coords.longitude,
  accuracyM: l.coords.accuracy ?? null,
  speedMps: l.coords.speed != null && l.coords.speed >= 0 ? l.coords.speed : null,
  at: l.timestamp,
});

export const provider = {
  async permission(): Promise<Permission> {
    return (await Location.getForegroundPermissionsAsync()).status as Permission;
  },

  async request(): Promise<'granted' | 'denied'> {
    return (await Location.requestForegroundPermissionsAsync()).status === 'granted' ? 'granted' : 'denied';
  },

  async watch(cb: (f: Fix) => void): Promise<() => void> {
    const sub = await Location.watchPositionAsync(
      { accuracy: Location.Accuracy.High, timeInterval: 5000, distanceInterval: 10 },
      (l) => cb(toFix(l)),
    );
    return () => sub.remove();
  },

  /** Keeps tracking when the screen is off or another app is open. Needs "allow all the time". */
  async startBackground(): Promise<boolean> {
    try {
      const bg = await Location.requestBackgroundPermissionsAsync();
      if (bg.status !== 'granted') return false;
      await Location.startLocationUpdatesAsync(LOCATION_TASK, {
        accuracy: Location.Accuracy.High,
        timeInterval: 8000,
        distanceInterval: 15,
        pausesUpdatesAutomatically: false,
        showsBackgroundLocationIndicator: true,
        foregroundService: {
          notificationTitle: 'Shift in progress',
          notificationBody: 'Sharing your position with your owner until you end the shift.',
        },
      });
      return true;
    } catch {
      return false;
    }
  },

  async stopBackground(): Promise<void> {
    try {
      if (await Location.hasStartedLocationUpdatesAsync(LOCATION_TASK)) await Location.stopLocationUpdatesAsync(LOCATION_TASK);
    } catch { /* nothing was running */ }
  },
};
