import { useCallback, useEffect, useReducer, useRef, useState } from 'react';
import { io, type Socket } from 'socket.io-client';
import { API_URL, ApiError, api, freshAccessToken, refreshSession } from '../session.js';
import { boardReducer, initialBoard } from './reducer.js';
import type { BoardShift, HoldKind, Leg } from './types.js';
import type { Delivery } from '../deliveries/model.js';

export type Connection = 'connecting' | 'live' | 'offline';

/**
 * The live board: connects the socket, keeps the shifts up to date from its events,
 * and tells the caller when something other than a position changed for a shift.
 */
export function useBoard() {
  const [board, dispatch] = useReducer(boardReducer, initialBoard);
  const [connection, setConnection] = useState<Connection>('connecting');
  const [touch, setTouch] = useState<{ shiftId: string; n: number }>({ shiftId: '', n: 0 });
  const counter = useRef(0);
  const deliveryListeners = useRef(new Set<(d: Delivery) => void>());

  useEffect(() => {
    const bump = (shiftId: string) => setTouch({ shiftId, n: ++counter.current });
    let stopped = false;
    let retry: ReturnType<typeof setTimeout> | undefined;

    const socket: Socket = io(API_URL, {
      transports: ['websocket'],
      // A new token is read on every (re)connect, so an expired one never gets sent.
      auth: (cb) => { freshAccessToken().then((token) => cb({ token }), () => cb({ token: '' })); },
    });

    const reconnectSoon = (ms: number) => {
      clearTimeout(retry);
      retry = setTimeout(() => { if (!stopped) socket.connect(); }, ms);
    };

    socket.on('connect', () => setConnection('live'));
    socket.on('disconnect', (reason) => {
      setConnection('offline');
      // The server ends the connection when the token expires or access changes. Come straight back.
      if (reason === 'io server disconnect') reconnectSoon(300);
    });
    socket.on('connect_error', async (err) => {
      setConnection('offline');
      if (err.message === 'unauthorized') {
        // Either the token went stale, or the person was disabled. A failed refresh signs out.
        try { await refreshSession(); reconnectSoon(500); } catch (e) {
          if (!(e instanceof ApiError) || e.status >= 500) reconnectSoon(5000);
        }
      } else if (!socket.active) {
        reconnectSoon(3000);
      }
    });

    socket.on('board:snapshot', (p: { shifts: BoardShift[] }) => dispatch({ type: 'snapshot', shifts: p.shifts }));
    for (const event of ['shift:started', 'shift:updated'] as const) {
      socket.on(event, (p: { shift: BoardShift }) => { dispatch({ type: 'shift', shift: p.shift }); bump(p.shift.id); });
    }
    socket.on('shift:position', (p: { shiftId: string; lat: number; lng: number; at: string; distanceM: number }) =>
      dispatch({ type: 'position', ...p }));
    socket.on('leg:updated', (p: { shiftId: string; leg: Leg }) => { dispatch({ type: 'leg', shiftId: p.shiftId, leg: p.leg }); bump(p.shiftId); });
    socket.on('vehicle:event', (p: { shiftId: string; onHold: HoldKind | null }) => {
      dispatch({ type: 'hold', shiftId: p.shiftId, onHold: p.onHold });
      bump(p.shiftId);
    });

    // Deliveries ride the same socket. Whoever shows them subscribes with onDelivery.
    for (const event of ['delivery:created', 'delivery:updated'] as const) {
      socket.on(event, (p: { delivery: Delivery }) => deliveryListeners.current.forEach((fn) => fn(p.delivery)));
    }

    return () => { stopped = true; clearTimeout(retry); socket.close(); };
  }, []);

  const loadTrail = useCallback(async (shiftId: string) => {
    const r = await api<{ points: { lat: number; lng: number }[] }>(`/shifts/${shiftId}/track`);
    dispatch({ type: 'trail', shiftId, points: r.points.map((p) => [p.lat, p.lng] as [number, number]) });
  }, []);

  const onDelivery = useCallback((fn: (d: Delivery) => void) => {
    deliveryListeners.current.add(fn);
    return () => { deliveryListeners.current.delete(fn); };
  }, []);

  return { board, connection, touch, loadTrail, onDelivery };
}
