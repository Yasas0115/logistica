import * as TaskManager from 'expo-task-manager';
import type { LocationObject } from 'expo-location';
import { gps } from './gps';
import { LOCATION_TASK } from './locationTaskName';
import { queue } from './runtime';

// Runs in the background too, so it must be defined as soon as the app's JavaScript loads.
TaskManager.defineTask<{ locations: LocationObject[] }>(LOCATION_TASK, async ({ data, error }) => {
  if (error || !data) return;
  for (const l of data.locations) {
    const accuracyM = l.coords.accuracy ?? null;
    const speedMps = l.coords.speed != null && l.coords.speed >= 0 ? l.coords.speed : null;
    gps.ingest({ lat: l.coords.latitude, lng: l.coords.longitude, accuracyM, speedMps, at: l.timestamp });
    await queue.add({
      lat: l.coords.latitude, lng: l.coords.longitude, accuracyM, speedMps, recordedAt: new Date(l.timestamp).toISOString(),
    });
  }
  await queue.persistNow();
  await queue.flush();
});
