import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useSyncExternalStore } from 'react';
import { ApiError } from './api';
import { api, queue } from './runtime';
import { tracker } from './tracker';
import type { CrewDelivery, EventKind, LegPurpose, Place, Shift, ShiftDetail } from './types';

export function useAuth() {
  return useSyncExternalStore(api.subscribe, api.getState);
}

interface ShiftContext {
  /** undefined until the first answer, null when there is no shift. */
  detail: ShiftDetail | null | undefined;
  places: Place[];
  /** Customer stops dispatch put on the open shift, in driving order. */
  deliveries: CrewDelivery[];
  /** The shift that just ended, for the summary screen. */
  lastClosed: Shift | null;
  offline: boolean;
  refresh: () => Promise<void>;
  startShift: (b: { vehicleId: string; helperId?: string | null; lat: number; lng: number; accuracyM?: number | null; odometerKm: number; fuelPct: number }) => Promise<void>;
  startLeg: (b: { deliveryId?: string; toPlaceId?: string; toLat?: number; toLng?: number; toLabel?: string; purpose: LegPurpose }) => Promise<void>;
  arrive: (b: { lat: number; lng: number; accuracyM?: number | null; note?: string }) => Promise<void>;
  cancelLeg: () => Promise<void>;
  addEvent: (b: { kind: EventKind; lat?: number | null; lng?: number | null; liters?: number; amount?: number; odometerKm?: number; note?: string }) => Promise<void>;
  handover: (b: { lat: number; lng: number; accuracyM?: number | null; odometerKm: number; fuelPct: number; keysHandedOver: boolean; bay?: string; notes?: string }) => Promise<Shift>;
  dismissSummary: () => void;
}

const Ctx = createContext<ShiftContext | null>(null);
export const useShift = () => {
  const v = useContext(Ctx);
  if (!v) throw new Error('useShift needs a ShiftProvider');
  return v;
};

const POLL_MS = 15_000;

export function ShiftProvider({ children }: { children: ReactNode }) {
  const auth = useAuth();
  const isDriver = auth.status === 'signedIn' && auth.user.role === 'driver';
  const [detail, setDetail] = useState<ShiftDetail | null | undefined>(undefined);
  const [places, setPlaces] = useState<Place[]>([]);
  const [deliveries, setDeliveries] = useState<CrewDelivery[]>([]);
  const [lastClosed, setLastClosed] = useState<Shift | null>(null);
  const [offline, setOffline] = useState(false);
  const alive = useRef(true);
  useEffect(() => () => { alive.current = false; }, []);
  const latest = useRef<ShiftDetail | null | undefined>(undefined);
  latest.current = detail;

  const refresh = useCallback(async () => {
    try {
      const d = await api.get<ShiftDetail>('/shifts/current');
      if (alive.current) { setDetail(d); setOffline(false); }
      // Stops from dispatch are optional: a failure here must not look like losing the shift.
      const r = await api.get<{ deliveries: CrewDelivery[] }>('/shifts/current/deliveries').catch(() => null);
      if (alive.current && r) setDeliveries(r.deliveries);
    } catch (e) {
      if (!alive.current) return;
      if (e instanceof ApiError && e.status === 404) {
        // A manager accepted the handover while we waited: fetch the finished shift for the summary.
        if (latest.current?.shift.status === 'pending_acceptance') {
          const r = await api.get<{ shifts: Shift[] }>('/shifts/mine?limit=1').catch(() => null);
          if (alive.current && r?.shifts[0]?.status === 'closed') setLastClosed(r.shifts[0]);
          void queue.clear();
        }
        setDetail(null);
        setDeliveries([]);
        setOffline(false);
      }
      else if (e instanceof ApiError && e.isNetwork) setOffline(true);
    }
  }, []);

  // Load when signed in as a driver, then keep it fresh: a manager may accept a handover at any time.
  useEffect(() => {
    if (!isDriver) { setDetail(undefined); return; }
    void refresh();
    api.get<{ places: Place[] }>('/places').then((r) => alive.current && setPlaces(r.places)).catch(() => undefined);
    const t = setInterval(() => { void refresh(); }, POLL_MS);
    return () => clearInterval(t);
  }, [isDriver, refresh]);

  // Tracking lasts exactly as long as the shift is open.
  const open = detail != null && detail.shift.status !== 'closed';
  useEffect(() => {
    if (open) void tracker.start(); else void tracker.stop();
  }, [open]);

  const value = useMemo<ShiftContext>(() => ({
    detail,
    places,
    deliveries,
    lastClosed,
    offline,
    refresh,
    async startShift(b) {
      setDetail(await api.post<ShiftDetail>('/shifts', b));
      setLastClosed(null);
    },
    async startLeg(b) { await api.post('/shifts/current/legs', b); await refresh(); },
    async arrive(b) { await api.post('/shifts/current/legs/current/arrive', b); await refresh(); },
    async cancelLeg() { await api.post('/shifts/current/legs/current/cancel'); await refresh(); },
    async addEvent(b) { await api.post('/shifts/current/events', b); await refresh(); },
    async handover(b) {
      // Everything recorded so far must reach the server before it closes the shift.
      await tracker.flushNow();
      const d = await api.post<ShiftDetail>('/shifts/current/handover', b);
      if (d.shift.status === 'closed') {
        setLastClosed(d.shift);
        await queue.clear();
        setDetail(null);
        setDeliveries([]);
      } else {
        setDetail(d);
      }
      return d.shift;
    },
    dismissSummary: () => setLastClosed(null),
  }), [detail, places, deliveries, lastClosed, offline, refresh]);

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
