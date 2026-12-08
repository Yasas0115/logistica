import { useEffect, useSyncExternalStore } from 'react';
import type { Fix } from './types';
import { provider } from './locationProvider';

type Sink = ((f: Fix) => void) | null;

/**
 * One place that owns the phone's location. Screens and the tracker ask for it by name,
 * and the watch runs only while somebody needs it.
 */
class Gps {
  fix: Fix | null = null;
  error: string | null = null;
  private listeners = new Set<() => void>();
  private consumers = new Map<string, Sink>();
  private stop: (() => void) | null = null;
  private starting = false;

  subscribe = (cb: () => void) => { this.listeners.add(cb); return () => { this.listeners.delete(cb); }; };
  getFix = () => this.fix;

  /** Used by the background task too, so the screen shows the same position. */
  ingest = (f: Fix) => {
    this.fix = f;
    this.error = null;
    this.listeners.forEach((l) => l());
    this.consumers.forEach((sink) => sink?.(f));
  };

  acquire(id: string, sink: Sink = null) {
    this.consumers.set(id, sink);
    void this.ensure();
  }

  release(id: string) {
    this.consumers.delete(id);
    if (this.consumers.size === 0) { this.stop?.(); this.stop = null; }
  }

  private async ensure() {
    if (this.stop || this.starting || this.consumers.size === 0) return;
    this.starting = true;
    try {
      if ((await provider.permission()) !== 'granted') return;
      const stop = await provider.watch(this.ingest);
      if (this.consumers.size === 0) stop(); else this.stop = stop;
    } catch {
      this.error = 'Could not read the GPS';
      this.listeners.forEach((l) => l());
    } finally {
      this.starting = false;
    }
  }

  /** Call after the person grants permission, to start any watch that was waiting for it. */
  retry() { void this.ensure(); }
}

export const gps = new Gps();

/** The latest fix, while this screen is open. */
export function useGps(id: string): Fix | null {
  useEffect(() => { gps.acquire(id); return () => gps.release(id); }, [id]);
  return useSyncExternalStore(gps.subscribe, gps.getFix);
}
