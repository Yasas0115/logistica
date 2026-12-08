import { useEffect, useMemo, useState } from 'react';
import { api, logout, type User } from '../session.js';
import { useBoard, type Connection } from '../board/useBoard.js';
import { sortedShifts, summarize } from '../board/reducer.js';
import type { Place } from '../board/types.js';
import { ShiftList } from './ShiftList.js';
import { LiveMap } from './LiveMap.js';
import { ShiftPanel } from './ShiftPanel.js';
import { DeliveriesPage } from '../deliveries/DeliveriesPage.js';
import { useDeliveries } from '../deliveries/useDeliveries.js';
import { counts } from '../deliveries/model.js';

function useNow(ms: number) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), ms); return () => clearInterval(t); }, [ms]);
  return now;
}

const STATUS_TEXT: Record<Connection, string> = { connecting: 'Connecting…', live: 'Live', offline: 'Offline, retrying' };

export function Console({ user, orgName }: { user: User; orgName: string }) {
  const { board, connection, touch, loadTrail, onDelivery } = useBoard();
  const deliveries = useDeliveries(connection, onDelivery);
  const [view, setView] = useState<'map' | 'deliveries'>('map');
  const now = useNow(10_000);
  const [selected, setSelected] = useState<string | null>(null);
  const [places, setPlaces] = useState<Place[]>([]);

  useEffect(() => {
    api<{ places: Place[] }>('/places').then((r) => setPlaces(r.places)).catch(() => undefined);
  }, []);

  const shifts = useMemo(() => sortedShifts(board, now), [board, now]);
  const stats = useMemo(() => summarize(shifts, now), [shifts, now]);
  const attention = useMemo(() => counts(deliveries.list).attention, [deliveries.list]);
  const selectedShift = selected ? board.shifts[selected] ?? null : null;

  // A shift that closed disappears from the board; its panel closes with it.
  useEffect(() => { if (selected && board.loaded && !board.shifts[selected]) setSelected(null); }, [board, selected]);
  useEffect(() => { if (selected) void loadTrail(selected).catch(() => undefined); }, [selected, loadTrail]);

  return (
    <div className={`console ${view === 'deliveries' ? 'wide' : ''}`}>
      <header className="topbar">
        <div className="brand"><span className="logo" />Logistica</div>
        <div className="org">{orgName}</div>
        <nav className="tabs" aria-label="Sections">
          <button className={view === 'map' ? 'on' : ''} aria-current={view === 'map' ? 'page' : undefined} onClick={() => setView('map')}>Live map</button>
          <button className={view === 'deliveries' ? 'on' : ''} aria-current={view === 'deliveries' ? 'page' : undefined} onClick={() => setView('deliveries')}>
            Deliveries{attention > 0 && <span className="tab-badge" aria-label={`${attention} need attention`}>{attention}</span>}
          </button>
        </nav>
        <div className="spacer" />
        <div className={`pill ${connection}`}><span className="dot" />{STATUS_TEXT[connection]}</div>
        <div className="who">{user.name}</div>
        <button className="btn ghost" onClick={() => void logout()}>Sign out</button>
      </header>

      {view === 'deliveries' ? (
        <main className="stage dl-stage">
          <DeliveriesPage
            user={user} list={deliveries.list} loaded={deliveries.loaded} error={deliveries.error}
            reload={() => void deliveries.reload()} put={deliveries.put} shifts={shifts} places={places}
          />
        </main>
      ) : (
      <>
      <aside className="sidebar">
        <div className="stats">
          <Stat label="On the road" value={stats.onRoad} />
          <Stat label="On hold" value={stats.hold} tone={stats.hold ? 'warn' : undefined} />
          <Stat label="Handover waiting" value={stats.handover} tone={stats.handover ? 'alert' : undefined} />
          <Stat label="Driven now" value={`${stats.km} km`} />
        </div>
        <ShiftList shifts={shifts} now={now} loaded={board.loaded} selected={selected} onSelect={setSelected} />
      </aside>

      <main className="stage">
        <LiveMap
          shifts={shifts} places={places} trails={board.trails} now={now}
          selected={selected} onSelect={setSelected}
        />
        {selectedShift && (
          <ShiftPanel
            shift={selectedShift} now={now} touch={touch} user={user}
            onClose={() => setSelected(null)}
          />
        )}
      </main>
      </>
      )}
    </div>
  );
}

function Stat({ label, value, tone }: { label: string; value: number | string; tone?: 'warn' | 'alert' }) {
  return (
    <div className={`stat ${tone ?? ''}`}>
      <div className="stat-value">{value}</div>
      <div className="stat-label">{label}</div>
    </div>
  );
}
