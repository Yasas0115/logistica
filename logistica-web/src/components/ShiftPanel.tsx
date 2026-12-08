import { useCallback, useEffect, useState } from 'react';
import { ApiError, api, type User } from '../session.js';
import type { ShiftDetail } from '../board/types.js';
import type { BoardShift } from '../board/types.js';
import { EVENT_LABEL, HOLD_LABEL, PURPOSE_LABEL, ago, clock, fmtKm } from '../format.js';
import { statusOf } from './ShiftList.js';

interface Props {
  shift: BoardShift; now: number; touch: { shiftId: string; n: number }; user: User; onClose: () => void;
}

export function ShiftPanel({ shift, now, touch, user, onClose }: Props) {
  const [detail, setDetail] = useState<ShiftDetail | null>(null);
  const [error, setError] = useState('');
  const [rejecting, setRejecting] = useState(false);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try { setDetail(await api<ShiftDetail>(`/shifts/${shift.id}`)); } catch { /* the board keeps working without history */ }
  }, [shift.id]);

  // Load when opened, and again whenever something other than a position changes for this shift.
  useEffect(() => { setDetail(null); setRejecting(false); setReason(''); setError(''); }, [shift.id]);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => { if (touch.shiftId === shift.id) void load(); }, [touch, shift.id, load]);

  const canDecide = user.permissions.includes('crew.assign');
  const st = statusOf(shift, now);

  async function decide(kind: 'accept' | 'reject') {
    setBusy(true);
    setError('');
    try {
      await api(`/shifts/${shift.id}/handover/${kind}`, { method: 'POST', body: JSON.stringify(kind === 'reject' ? { reason } : {}) });
      setRejecting(false);
      setReason('');
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Something went wrong');
    } finally {
      setBusy(false);
    }
  }

  const h = shift.handover;
  return (
    <section className="panel" aria-label="Shift details">
      <div className="panel-head">
        <div>
          <div className="panel-plate">{shift.vehicle.plate}</div>
          <div className="muted">{shift.vehicle.makeModel}</div>
        </div>
        <span className={`chip ${st.tone}`}>{st.text}</span>
        <button className="x" onClick={onClose} aria-label="Close">×</button>
      </div>

      <div className="panel-body">
        <div className="kv">
          <div><span>Driver</span><b>{shift.driver.name}</b></div>
          {shift.helper && <div><span>Helper</span><b>{shift.helper.name}</b></div>}
          <div><span>Started</span><b>{clock(shift.startedAt)}</b></div>
          <div><span>Driven</span><b>{fmtKm(shift.distanceM / 1000)}</b></div>
          <div><span>Odometer at start</span><b>{shift.startOdometerKm.toLocaleString()} km</b></div>
          <div><span>Fuel at start</span><b>{shift.startFuelPct}%</b></div>
          <div><span>Last signal</span><b>{shift.position ? ago(now, shift.position.at) : 'none yet'}</b></div>
        </div>

        {shift.onHold && (
          <div className="banner warn"><b>{HOLD_LABEL[shift.onHold]}.</b> The driver has not marked the vehicle back on the road.</div>
        )}
        {shift.rejectReason && !h && (
          <div className="banner"><b>Handover sent back:</b> {shift.rejectReason}</div>
        )}

        {h && shift.status === 'pending_acceptance' && (
          <div className="banner alert">
            <b>Parked away from a yard, waiting for you.</b>
            <dl>
              <dt>Odometer</dt><dd>{h.odometerKm.toLocaleString()} km</dd>
              <dt>Fuel</dt><dd>{h.fuelPct}%</dd>
              <dt>Keys</dt><dd>{h.keysHandedOver ? 'Handed over' : 'Still with the driver'}</dd>
              {h.bay && <><dt>Spot</dt><dd>{h.bay}</dd></>}
              {h.notes && <><dt>Note</dt><dd>{h.notes}</dd></>}
            </dl>
            {canDecide ? (
              rejecting ? (
                <div className="stack">
                  <textarea
                    placeholder="Tell the driver why, for example: park it inside the yard"
                    value={reason} onChange={(e) => setReason(e.target.value)} rows={2}
                  />
                  <div className="actions">
                    <button className="btn danger" disabled={busy || reason.trim().length < 3} onClick={() => void decide('reject')}>Send back</button>
                    <button className="btn ghost" onClick={() => setRejecting(false)}>Cancel</button>
                  </div>
                </div>
              ) : (
                <div className="actions">
                  <button className="btn primary" disabled={busy} onClick={() => void decide('accept')}>Accept handover</button>
                  <button className="btn" disabled={busy} onClick={() => setRejecting(true)}>Send back</button>
                </div>
              )
            ) : <p className="muted">You can see this handover, but only dispatchers can accept it.</p>}
            {error && <div className="error">{error}</div>}
          </div>
        )}

        <h3>Stops today</h3>
        {!detail ? <p className="muted">Loading…</p> : detail.legs.length === 0 ? <p className="muted">No legs yet.</p> : (
          <ol className="timeline">
            {detail.legs.map((l) => (
              <li key={l.id} className={l.status}>
                <div><b>{l.from.label}</b> → <b>{l.to.label}</b></div>
                <div className="muted">
                  {PURPOSE_LABEL[l.purpose]} · {clock(l.startedAt)}{l.endedAt ? `–${clock(l.endedAt)}` : ' · in progress'} · {fmtKm(l.distanceKm)}
                  {l.status === 'cancelled' && ' · cancelled'}
                  {l.arrivedInside === false && ' · arrived away from the place'}
                </div>
              </li>
            ))}
          </ol>
        )}

        {detail && detail.events.length > 0 && (
          <>
            <h3>On the road</h3>
            <ul className="events">
              {[...detail.events].reverse().map((e) => (
                <li key={e.id}>
                  <span className="muted">{clock(e.at)}</span>
                  <b>{EVENT_LABEL[e.kind]}</b>
                  {e.liters != null && <span>{e.liters} L</span>}
                  {e.note && <span className="muted">{e.note}</span>}
                </li>
              ))}
            </ul>
          </>
        )}
      </div>
    </section>
  );
}
