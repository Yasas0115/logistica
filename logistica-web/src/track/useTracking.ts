import { useCallback, useEffect, useRef, useState } from 'react';
import { fetchTracking, LinkEnded } from './api.js';
import { pollDelayMs, type Tracking } from './model.js';

export type TrackStatus = 'loading' | 'ready' | 'ended';

/**
 * Loads the delivery and keeps it fresh. It asks again every few seconds while the vehicle is moving,
 * pauses while the tab is hidden, keeps showing the last answer when the network drops, and stops
 * once the delivery is finished.
 */
export function useTracking(token: string) {
  const [data, setData] = useState<Tracking | null>(null);
  const [status, setStatus] = useState<TrackStatus>('loading');
  const [offline, setOffline] = useState(false);
  const stateRef = useRef<Tracking['state'] | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const alive = useRef(true);

  const apply = useCallback((t: Tracking) => {
    stateRef.current = t.state;
    setData(t);
    setStatus('ready');
    setOffline(false);
  }, []);

  useEffect(() => {
    alive.current = true;
    const schedule = () => {
      clearTimeout(timer.current);
      const delay = pollDelayMs(stateRef.current);
      if (delay != null && alive.current) timer.current = setTimeout(() => void tick(), delay);
    };
    const tick = async () => {
      if (!alive.current) return;
      if (document.hidden) return; // resumes on visibilitychange
      try {
        apply(await fetchTracking(token));
      } catch (e) {
        if (!alive.current) return;
        if (e instanceof LinkEnded) {
          setStatus('ended');
          return;
        }
        setOffline(true);
      }
      schedule();
    };
    const onVisible = () => {
      if (!document.hidden) void tick();
    };
    document.addEventListener('visibilitychange', onVisible);
    void tick();
    return () => {
      alive.current = false;
      clearTimeout(timer.current);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [token, apply]);

  return { data, status, offline, apply };
}
