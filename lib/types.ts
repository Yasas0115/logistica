// Shapes returned by the Logistica API (see logistica-backend/src/shifts/common.ts).

export type Role = 'owner' | 'manager' | 'driver' | 'helper';
export interface User {
  id: string; orgId: string; role: Role; name: string;
  email: string | null; phone: string | null; permissions: string[];
}

export type ShiftStatus = 'active' | 'pending_acceptance' | 'closed';
export type HoldKind = 'breakdown' | 'garage' | 'rest';
export type LegPurpose = 'delivery' | 'pickup' | 'transfer' | 'return' | 'other';
export type EventKind = 'fuel' | 'breakdown' | 'garage' | 'delay' | 'rest' | 'resume';

export interface Shift {
  id: string;
  status: ShiftStatus;
  driver: { id: string; name: string };
  helper: { id: string; name: string } | null;
  vehicle: { id: string; plate: string; makeModel: string };
  startedAt: string;
  startOdometerKm: number;
  startFuelPct: number;
  distanceM: number;
  distanceKm: number;
  currentLeg: { from: string; to: string; purpose: LegPurpose } | null;
  legsDone: number;
  onHold: HoldKind | null;
  handover: {
    at: string; odometerKm: number; fuelPct: number; bay: string | null;
    keysHandedOver: boolean; notes: string | null; parkedInYard: boolean;
  } | null;
  rejectReason: string | null;
  closedAt: string | null;
}

export interface Leg {
  id: string;
  seq: number;
  purpose: LegPurpose;
  status: 'active' | 'done' | 'cancelled';
  /** Set when the stop is a customer delivery that dispatch put on this shift. */
  deliveryId?: string | null;
  from: { placeId: string | null; label: string; lat: number; lng: number };
  to: { placeId: string | null; label: string; lat: number; lng: number };
  startedAt: string;
  endedAt: string | null;
  distanceKm: number;
}

export interface RoadEvent {
  id: string; kind: EventKind; at: string; liters: number | null; amount: number | null;
  odometerKm: number | null; note: string | null;
}

export interface ShiftDetail { shift: Shift; legs: Leg[]; events: RoadEvent[]; onHold: HoldKind | null }

export interface Place {
  id: string; name: string; kind: string; lat: number; lng: number; radiusM: number;
  address: string | null; canStartShift: boolean; canEndShift: boolean;
}

/** A stop dispatch put on this shift, in the order to drive. */
export interface CrewDelivery {
  id: string; reference: string; status: 'assigned' | 'on_the_way'; customerName: string; items: string | null;
  address: string | null; location: { lat: number; lng: number }; note: string | null; stopSeq: number;
}

export interface StartOptions {
  vehicles: { id: string; plate: string; makeModel: string; type: string; fuelType: string; odometerKm: number }[];
  helpers: { id: string; name: string }[];
}

export interface Fix { lat: number; lng: number; accuracyM: number | null; speedMps: number | null; at: number }
