import { useMemo, useState } from 'react';
import type { User } from '../session.js';
import type { BoardShift, Place } from '../board/types.js';
import { clock } from '../format.js';
import {
  FILTERS, STATUS, counts, filterDeliveries, needsAttention, whenOf, type Delivery, type Filter,
} from './model.js';
import { DeliveryPanel } from './DeliveryPanel.js';
import { NewDelivery } from './NewDelivery.js';

interface Props {
  user: User;
  list: Delivery[];
  loaded: boolean;
  error: string;
  reload: () => void;
  put: (d: Delivery) => void;
  shifts: BoardShift[];
  places: Place[];
}

type Pane = { kind: 'new' } | { kind: 'detail'; id: string } | null;

export function DeliveriesPage({ user, list, loaded, error, reload, put, shifts, places }: Props) {
  const [filter, setFilter] = useState<Filter>('open');
  const [query, setQuery] = useState('');
  const [pane, setPane] = useState<Pane>(null);

  const n = useMemo(() => counts(list), [list]);
  const rows = useMemo(() => filterDeliveries(list, filter, query), [list, filter, query]);
  const selected = pane?.kind === 'detail' ? list.find((d) => d.id === pane.id) ?? null : null;
  const canCreate = user.permissions.includes('deliveries.manage');

  return (
    <div className={`dl ${pane ? 'with-pane' : ''}`}>
      <div className="dl-main">
        <div className="dl-bar">
          <h1>Deliveries</h1>
          <input className="dl-search" type="search" placeholder="Search deliveries" value={query}
            onChange={(e) => setQuery(e.target.value)} aria-label="Search deliveries" />
          {canCreate && <button className="btn primary" onClick={() => setPane({ kind: 'new' })}>+ New delivery</button>}
        </div>

        <div className="dl-filters" role="tablist" aria-label="Filter deliveries">
          {FILTERS.map((f) => (
            <button key={f.id} role="tab" aria-selected={filter === f.id} className={`dl-filter ${filter === f.id ? 'on' : ''}`} onClick={() => setFilter(f.id)}>
              {f.label}<span className={f.id === 'attention' && n.attention ? 'alert' : ''}>{n[f.id]}</span>
            </button>
          ))}
        </div>

        {error && (
          <div className="error dl-error" role="alert">{error} <button className="btn" onClick={reload}>Try again</button></div>
        )}

        <div className="dl-table-wrap">
          <table className="dl-table">
            <thead>
              <tr><th>Ref</th><th>Customer</th><th>Destination</th><th>Vehicle</th><th>Status</th><th>Time</th></tr>
            </thead>
            <tbody>
              {rows.map((d) => {
                const st = STATUS[d.status];
                const w = whenOf(d);
                return (
                  <tr key={d.id} tabIndex={0} aria-selected={selected?.id === d.id} className={selected?.id === d.id ? 'sel' : ''}
                    onClick={() => setPane({ kind: 'detail', id: d.id })}
                    onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setPane({ kind: 'detail', id: d.id }); } }}>
                    <td className="mono">{d.reference}</td>
                    <td><b>{d.customerName}</b></td>
                    <td className="muted">{d.address || (d.location ? 'Pin on map' : 'Not set')}</td>
                    <td>{d.shift ? <span className="dl-plate mono">{d.shift.plate}</span> : <span className="muted">None</span>}</td>
                    <td>
                      <span className={`chip ${st.tone === 'info' ? 'ok' : st.tone}`}>{st.label}</span>
                      {d.proposed && needsAttention(d) && <span className="chip alert dl-extra">New spot</span>}
                    </td>
                    <td className="mono muted" title={w.label}>{w.label} {clock(w.iso)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {loaded && rows.length === 0 && (
            <div className="empty muted">
              {list.length === 0 ? 'No deliveries yet.' : query ? 'Nothing matches that search.' : 'Nothing here.'}
              {list.length === 0 && canCreate && <> <button className="btn" onClick={() => setPane({ kind: 'new' })}>Create the first one</button></>}
            </div>
          )}
          {!loaded && <div className="empty muted">Loading…</div>}
        </div>
      </div>

      {pane?.kind === 'new' && (
        <NewDelivery places={places} onClose={() => setPane(null)} onCreated={put} />
      )}
      {pane?.kind === 'detail' && selected && (
        <DeliveryPanel delivery={selected} shifts={shifts} user={user} put={put} onClose={() => setPane(null)} />
      )}
    </div>
  );
}
