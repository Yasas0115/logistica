export type ShiftStatus = 'active' | 'pending_acceptance' | 'closed';
export type HoldKind = 'breakdown' | 'garage' | 'rest';

export interface Position { lat: number; lng: number; at: string }

/** One shift as the API describes it (the same shape for REST and socket events). */
export interface BoardShift {
  id: string;
  status: ShiftStatus;
  driver: { id: string; name: string };
  helper: { id: string; name: string } | null;
  vehicle: { id: string; plate: string; makeModel: string };
  startedAt: string;
  startPlaceId: string | null;
  startOdometerKm: number;
  startFuelPct: number;
  distanceM: number;
  distanceKm: number;
  currentLeg: { from: string; to: string; purpose: string } | null;
  legsDone: number;
  onHold: HoldKind | null;
  position: Position | null;
  handover: {
    at: string; lat: number; lng: number; odometerKm: number; fuelPct: number; bay: string | null;
    keysHandedOver: boolean; notes: string | null; parkedInYard: boolean;
  } | null;
  rejectReason: string | null;
  closedAt: string | null;
}

export interface Leg {
  id: string;
  seq: number;
  purpose: string;
  status: 'active' | 'done' | 'cancelled';
  from: { placeId: string | null; label: string; lat: number; lng: number };
  to: { placeId: string | null; label: string; lat: number; lng: number };
  startedAt: string;
  endedAt: string | null;
  arrivedInside: boolean | null;
  distanceKm: number;
}

export interface RoadEvent {
  id: string;
  kind: 'fuel' | 'breakdown' | 'garage' | 'delay' | 'rest' | 'resume';
  at: string;
  liters: number | null;
  amount: number | null;
  odometerKm: number | null;
  note: string | null;
}

export interface ShiftDetail {
  shift: BoardShift;
  legs: Leg[];
  events: RoadEvent[];
  onHold: HoldKind | null;
}

export interface Place {
  id: string; name: string; kind: string; lat: number; lng: number; radiusM: number;
  canStartShift: boolean; canEndShift: boolean;
}

export interface BoardState {
  shifts: Record<string, BoardShift>;
  /** Recent positions per shift, newest last. Used to draw the route on the map. */
  trails: Record<string, [number, number][]>;
  loaded: boolean;
}

export type BoardAction =
  | { type: 'snapshot'; shifts: BoardShift[] }
  | { type: 'shift'; shift: BoardShift }
  | { type: 'position'; shiftId: string; lat: number; lng: number; at: string; distanceM: number }
  | { type: 'leg'; shiftId: string; leg: Pick<Leg, 'id' | 'status' | 'from' | 'to' | 'purpose'> }
  | { type: 'hold'; shiftId: string; onHold: HoldKind | null }
  | { type: 'trail'; shiftId: string; points: [number, number][] };
