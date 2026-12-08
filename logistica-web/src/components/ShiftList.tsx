import { urgencyOf } from '../board/reducer.js';
import type { BoardShift } from '../board/types.js';
import { HOLD_LABEL, PURPOSE_LABEL, ago, fmtKm } from '../format.js';

export function statusOf(s: BoardShift, now: number) {
  const u = urgencyOf(s, now);
  if (u === 'handover') return { tone: 'alert', text: 'Handover waiting' };
  if (u === 'hold') return { tone: 'warn', text: HOLD_LABEL[s.onHold ?? ''] ?? 'On hold' };
  if (u === 'silent') return { tone: 'muted', text: s.position ? `No signal ${ago(now, s.position.at).replace(' ago', '')}` : 'No signal yet' };
  return { tone: 'ok', text: s.currentLeg ? 'Driving' : 'Between stops' };
}

interface Props {
  shifts: BoardShift[]; now: number; loaded: boolean; selected: string | null; onSelect: (id: string) => void;
}

export function ShiftList({ shifts, now, loaded, selected, onSelect }: Props) {
  if (!loaded) return <div className="empty muted">Loading the board…</div>;
  if (shifts.length === 0) {
    return (
      <div className="empty">
        <strong>No vehicles on the road</strong>
        <p className="muted">When a driver starts a shift it appears here and on the map.</p>
      </div>
    );
  }
  return (
    <ul className="shift-list">
      {shifts.map((s) => {
        const st = statusOf(s, now);
        return (
          <li key={s.id}>
            <button className={`shift-card ${selected === s.id ? 'selected' : ''}`} onClick={() => onSelect(s.id)}>
              <div className="row">
                <span className={`bar ${st.tone}`} />
                <strong className="plate">{s.vehicle.plate}</strong>
                <span className={`chip ${st.tone}`}>{st.text}</span>
              </div>
              <div className="driver">{s.driver.name}{s.helper ? ` + ${s.helper.name}` : ''}</div>
              <div className="leg">
                {s.currentLeg
                  ? <>{PURPOSE_LABEL[s.currentLeg.purpose] ?? 'Trip'}: {s.currentLeg.from} → <b>{s.currentLeg.to}</b></>
                  : s.status === 'pending_acceptance' ? 'Parked, waiting for you to accept' : 'Not on a leg'}
              </div>
              <div className="meta">
                <span>{fmtKm(s.distanceM / 1000)} today</span>
                <span>{s.legsDone} stop{s.legsDone === 1 ? '' : 's'} done</span>
                <span>{s.position ? ago(now, s.position.at) : '—'}</span>
              </div>
            </button>
          </li>
        );
      })}
    </ul>
  );
}
