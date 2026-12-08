import { useEffect, useState } from 'react';
import { ApiError, api, type User } from '../session.js';
import type { BoardShift } from '../board/types.js';
import { clock } from '../format.js';
import { STATUS, isOpen, type Delivery } from './model.js';
import { PinMap } from './PinMap.js';
import { CopyField } from './CopyField.js';

interface Props {
  delivery: Delivery;
  /** Shifts on the road that a delivery can be put on. */
  shifts: BoardShift[];
  user: User;
  put: (d: Delivery) => void;
  onClose: () => void;
}

export function DeliveryPanel({ delivery: d, shifts, user, put, onClose }: Props) {
  const [shiftId, setShiftId] = useState('');
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [link, setLink] = useState('');

  useEffect(() => { setShiftId(''); setError(''); setLink(''); setBusy(''); }, [d.id]);

  const canManage = user.permissions.includes('deliveries.manage');
  const canAssign = canManage || user.permissions.includes('crew.assign');
  const open = isOpen(d);
  const st = STATUS[d.status];
  const here: [number, number] | null = d.location ? [d.location.lat, d.location.lng] : null;
  const there: [number, number] | null = d.proposed ? [d.proposed.lat, d.proposed.lng] : null;
  const roadShifts = shifts.filter((s) => s.status === 'active');

  async function act(key: string, path: string, body?: unknown) {
    setBusy(key);
    setError('');
    try {
      const r = await api<{ delivery: Delivery }>(`/deliveries/${d.id}/${path}`, { method: 'POST', ...(body ? { body: JSON.stringify(body) } : {}) });
      put(r.delivery);
      return r;
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Something went wrong. Try again.');
      return null;
    } finally {
      setBusy('');
    }
  }

  async function newLink() {
    if (!window.confirm('Make a new link? The old one stops working, so the customer needs the new one.')) return;
    setBusy('link');
    setError('');
    try {
      const r = await api<{ trackingUrl: string }>(`/deliveries/${d.id}/link`, { method: 'POST' });
      setLink(r.trackingUrl);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Something went wrong. Try again.');
    } finally {
      setBusy('');
    }
  }

  async function cancel() {
    if (!window.confirm(`Cancel ${d.reference} for ${d.customerName}?${d.status === 'on_the_way' ? ' The driver is on the way: their stop will end.' : ''}`)) return;
    await act('cancel', 'cancel');
  }

  return (
    <section className="dl-pane" aria-label="Delivery details">
      <div className="dl-pane-head">
        <div>
          <div className="dl-ref mono">{d.reference}</div>
          <div className="muted">{d.customerName}</div>
        </div>
        <span className={`chip ${st.tone === 'info' ? 'ok' : st.tone}`}>{st.label}</span>
        <button className="x" onClick={onClose} aria-label="Close">×</button>
      </div>

      <div className="dl-pane-body">
        {d.proposed && open && (
          <div className="banner alert" role="region" aria-label="Customer location">
            <b>{d.customerName} shared a spot</b>
            <dl>
              {d.proposed.address && <><dt>Address</dt><dd>{d.proposed.address}</dd></>}
              {d.proposed.note && <><dt>Note</dt><dd>{d.proposed.note}</dd></>}
              <dt>Shared</dt><dd>{clock(d.proposed.at)}{d.proposed.accuracyM != null ? `, within ${Math.round(d.proposed.accuracyM)} m` : ''}</dd>
            </dl>
            {canManage ? (
              <div className="actions">
                <button className="btn primary" disabled={!!busy} onClick={() => void act('accept', 'accept-location')}>Use this location</button>
                <button className="btn" disabled={!!busy} onClick={() => void act('reject', 'reject-location')}>Ask again</button>
              </div>
            ) : <p className="muted small">Someone with delivery access needs to review it.</p>}
            {d.status === 'on_the_way' && <p className="muted small">The driver is already heading to the old spot. Using the new one moves their stop.</p>}
          </div>
        )}

        <div className="dl-minimap tall"><PinMap value={here} proposed={there} fallback={there} /></div>
        <div className="kv">
          <div><span>Address</span><b>{d.address || (d.location ? `${d.location.lat.toFixed(5)}, ${d.location.lng.toFixed(5)}` : 'Not set yet')}</b></div>
          {d.items && <div><span>Items</span><b>{d.items}</b></div>}
          {d.customerPhone && <div><span>Mobile</span><b>{d.customerPhone}</b></div>}
          {d.driverNote && <div><span>Note for the driver</span><b>{d.driverNote}</b></div>}
        </div>

        <h3>Vehicle</h3>
        {d.shift ? (
          <div className="banner">
            <b className="mono">{d.shift.plate}</b> <span className="muted">{d.shift.makeModel}</span>
            <div>Driver {d.shift.driverName}{d.stopSeq != null && open ? `, stop ${d.stopSeq}` : ''}</div>
            {d.status === 'on_the_way' && d.onTheWayAt && <div className="muted small">On the way since {clock(d.onTheWayAt)}</div>}
            {d.status === 'assigned' && canAssign && (
              <div className="actions"><button className="btn" disabled={!!busy} onClick={() => void act('unassign', 'unassign')}>Take off this vehicle</button></div>
            )}
          </div>
        ) : d.status === 'unassigned' && canAssign ? (
          <div className="dl-assign">
            <select value={shiftId} onChange={(e) => setShiftId(e.target.value)} aria-label="Vehicle">
              <option value="">{roadShifts.length ? 'Choose a vehicle on the road' : 'No vehicle on the road'}</option>
              {roadShifts.map((s) => (
                <option key={s.id} value={s.id}>{s.vehicle.plate} · {s.driver.name}{s.currentLeg ? ` · to ${s.currentLeg.to}` : ''}</option>
              ))}
            </select>
            <button className="btn primary" disabled={!shiftId || !!busy} onClick={() => void act('assign', 'assign', { shiftId })}>Put on vehicle</button>
          </div>
        ) : (
          <p className="muted small">{d.status === 'awaiting_location' ? 'Needs a drop-off location first.' : 'No vehicle.'}</p>
        )}

        {d.status === 'delivered' && (
          <>
            <h3>Result</h3>
            <div className="banner">
              <b>Delivered{d.deliveredAt ? ` at ${clock(d.deliveredAt)}` : ''}</b>
              {d.deliveredNote && <div>{d.deliveredNote}</div>}
              {d.rating ? (
                <div className="dl-rating" aria-label={`${d.rating} out of 5`}>
                  {'★'.repeat(d.rating)}<span>{'★'.repeat(5 - d.rating)}</span>
                  {d.feedback && <div className="muted">&ldquo;{d.feedback}&rdquo;</div>}
                </div>
              ) : <div className="muted small">No feedback from the customer yet.</div>}
            </div>
          </>
        )}

        <h3>Customer link</h3>
        <p className="muted small">
          {d.linkOpenedAt ? `The customer opened it at ${clock(d.linkOpenedAt)}.` : 'Not opened yet.'}
        </p>
        {link && (
          <>
            <CopyField value={link} />
            <p className="muted small">Shown only now. Send it to the customer.</p>
          </>
        )}
        {error && <div className="error" role="alert">{error}</div>}
      </div>

      {canManage && open && (
        <div className="dl-pane-foot row">
          <button className="btn" disabled={!!busy} onClick={() => void newLink()}>New link</button>
          <button className="btn danger-outline" disabled={!!busy} onClick={() => void cancel()}>Cancel delivery</button>
        </div>
      )}
    </section>
  );
}
