import { useCallback, useEffect, useState } from 'react';
import { api } from '../session.js';
import type { Connection } from '../board/useBoard.js';
import { upsert, type Delivery } from './model.js';

/**
 * The delivery list: loaded once, kept current by socket events, and loaded again after the socket
 * reconnects, because events sent while it was down are not replayed.
 */
export function useDeliveries(connection: Connection, onDelivery: (fn: (d: Delivery) => void) => () => void) {
  const [list, setList] = useState<Delivery[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState('');

  const reload = useCallback(async () => {
    try {
      const r = await api<{ deliveries: Delivery[] }>('/deliveries?limit=200');
      setList(r.deliveries.reduce<Delivery[]>((acc, d) => upsert(acc, d), []));
      setError('');
    } catch {
      setError('Could not load deliveries. Check the connection and try again.');
    } finally {
      setLoaded(true);
    }
  }, []);

  useEffect(() => { void reload(); }, [reload]);
  useEffect(() => { if (connection === 'live') void reload(); }, [connection, reload]);
  useEffect(() => onDelivery((d) => setList((l) => upsert(l, d))), [onDelivery]);

  return { list, loaded, error, reload, put: (d: Delivery) => setList((l) => upsert(l, d)) };
}
