import type { BoardAction, BoardShift, BoardState } from './types.js';

export const initialBoard: BoardState = { shifts: {}, trails: {}, loaded: false };

const MAX_TRAIL = 600;

/** Keep only what is still on the road or waiting for a manager. */
const isOpen = (s: BoardShift) => s.status !== 'closed';

export function boardReducer(state: BoardState, action: BoardAction): BoardState {
  switch (action.type) {
    case 'snapshot': {
      const shifts: BoardState['shifts'] = {};
      for (const s of action.shifts) if (isOpen(s)) shifts[s.id] = s;
      // Drop trails of shifts that are no longer open.
      const trails = Object.fromEntries(Object.entries(state.trails).filter(([id]) => id in shifts));
      return { shifts, trails, loaded: true };
    }

    case 'shift': {
      const s = action.shift;
      if (!isOpen(s)) {
        const { [s.id]: _gone, ...shifts } = state.shifts;
        const { [s.id]: _trail, ...trails } = state.trails;
        return { ...state, shifts, trails };
      }
      // Position and live distance come from position events, which can be newer than this payload.
      const prev = state.shifts[s.id];
      const keepPos = prev?.position && s.position && Date.parse(prev.position.at) > Date.parse(s.position.at);
      return {
        ...state,
        shifts: { ...state.shifts, [s.id]: keepPos ? { ...s, position: prev.position, distanceM: Math.max(prev.distanceM, s.distanceM) } : s },
      };
    }

    case 'position': {
      const s = state.shifts[action.shiftId];
      if (!s) return state;
      if (s.position && Date.parse(action.at) < Date.parse(s.position.at)) return state;
      const trail = [...(state.trails[s.id] ?? []), [action.lat, action.lng] as [number, number]].slice(-MAX_TRAIL);
      return {
        ...state,
        shifts: {
          ...state.shifts,
          [s.id]: {
            ...s,
            position: { lat: action.lat, lng: action.lng, at: action.at },
            distanceM: action.distanceM,
            distanceKm: Math.round(action.distanceM / 100) / 10,
          },
        },
        trails: { ...state.trails, [s.id]: trail },
      };
    }

    case 'leg': {
      const s = state.shifts[action.shiftId];
      if (!s) return state;
      const { leg } = action;
      const next: BoardShift =
        leg.status === 'active'
          ? { ...s, currentLeg: { from: leg.from.label, to: leg.to.label, purpose: leg.purpose } }
          : { ...s, currentLeg: null, legsDone: leg.status === 'done' ? s.legsDone + 1 : s.legsDone };
      return { ...state, shifts: { ...state.shifts, [s.id]: next } };
    }

    case 'hold': {
      const s = state.shifts[action.shiftId];
      if (!s) return state;
      return { ...state, shifts: { ...state.shifts, [s.id]: { ...s, onHold: action.onHold } } };
    }

    case 'trail': {
      if (!(action.shiftId in state.shifts)) return state;
      // History loaded from the server goes first, then anything that arrived live since.
      const live = state.trails[action.shiftId] ?? [];
      return { ...state, trails: { ...state.trails, [action.shiftId]: [...action.points, ...live].slice(-MAX_TRAIL) } };
    }
  }
}

export type Urgency = 'handover' | 'hold' | 'silent' | 'ok';

export const SILENT_AFTER_MS = 2 * 60_000;

/** What needs a person's attention, most urgent first. */
export function urgencyOf(s: BoardShift, now: number): Urgency {
  if (s.status === 'pending_acceptance') return 'handover';
  if (s.onHold) return 'hold';
  if (!s.position || now - Date.parse(s.position.at) > SILENT_AFTER_MS) return 'silent';
  return 'ok';
}

const ORDER: Record<Urgency, number> = { handover: 0, hold: 1, silent: 2, ok: 3 };

export function sortedShifts(state: BoardState, now: number): BoardShift[] {
  return Object.values(state.shifts).sort(
    (a, b) => ORDER[urgencyOf(a, now)] - ORDER[urgencyOf(b, now)] || a.startedAt.localeCompare(b.startedAt),
  );
}

export function summarize(shifts: BoardShift[], now: number) {
  const out = { total: shifts.length, onRoad: 0, hold: 0, handover: 0, silent: 0, km: 0 };
  for (const s of shifts) {
    out.km += s.distanceM / 1000;
    const u = urgencyOf(s, now);
    if (u === 'handover') out.handover++;
    else if (u === 'hold') out.hold++;
    else {
      out.onRoad++;
      if (u === 'silent') out.silent++;
    }
  }
  out.km = Math.round(out.km * 10) / 10;
  return out;
}
