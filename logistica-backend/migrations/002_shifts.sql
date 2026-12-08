-- Phase 2: shifts, chains of legs, GPS pings, road events.
-- A shift is one driver with one vehicle, from leaving a start place until the handover.

ALTER TABLE organizations ADD COLUMN timezone text NOT NULL DEFAULT 'Asia/Colombo';

CREATE TABLE shifts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  driver_id uuid NOT NULL REFERENCES users(id),
  helper_id uuid REFERENCES users(id),
  vehicle_id uuid NOT NULL REFERENCES vehicles(id),
  -- active: on the road. pending_acceptance: parked away from a yard, waiting for a manager.
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'pending_acceptance', 'closed')),
  started_at timestamptz NOT NULL DEFAULT now(),
  start_place_id uuid REFERENCES places(id) ON DELETE SET NULL,
  start_lat double precision NOT NULL,
  start_lng double precision NOT NULL,
  start_odometer_km int NOT NULL CHECK (start_odometer_km >= 0),
  start_fuel_pct int NOT NULL CHECK (start_fuel_pct BETWEEN 0 AND 100),

  -- Daily distance, summed from filtered GPS pings.
  distance_m double precision NOT NULL DEFAULT 0,
  anchor_lat double precision NOT NULL,
  anchor_lng double precision NOT NULL,
  anchor_at timestamptz NOT NULL,
  last_ping_at timestamptz,
  pos_lat double precision,
  pos_lng double precision,
  pos_at timestamptz,

  -- Handover: where and how the vehicle was left.
  handover_at timestamptz,
  end_lat double precision,
  end_lng double precision,
  end_odometer_km int,
  end_fuel_pct int CHECK (end_fuel_pct IS NULL OR end_fuel_pct BETWEEN 0 AND 100),
  bay text,
  keys_handed_over boolean,
  handover_notes text,
  parked_place_id uuid REFERENCES places(id) ON DELETE SET NULL,
  accepted_by uuid REFERENCES users(id) ON DELETE SET NULL,
  accepted_at timestamptz,
  reject_reason text,
  closed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
-- One open shift per driver and per vehicle.
CREATE UNIQUE INDEX shifts_open_driver_key ON shifts (driver_id) WHERE status <> 'closed';
CREATE UNIQUE INDEX shifts_open_vehicle_key ON shifts (vehicle_id) WHERE status <> 'closed';
CREATE INDEX shifts_org_started_idx ON shifts (org_id, started_at);

CREATE TABLE legs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  shift_id uuid NOT NULL REFERENCES shifts(id) ON DELETE CASCADE,
  seq int NOT NULL,
  purpose text NOT NULL DEFAULT 'other' CHECK (purpose IN ('delivery', 'pickup', 'transfer', 'return', 'other')),
  from_place_id uuid REFERENCES places(id) ON DELETE SET NULL,
  from_label text NOT NULL,
  from_lat double precision NOT NULL,
  from_lng double precision NOT NULL,
  to_place_id uuid REFERENCES places(id) ON DELETE SET NULL,
  to_label text NOT NULL,
  to_lat double precision NOT NULL,
  to_lng double precision NOT NULL,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'done', 'cancelled')),
  started_at timestamptz NOT NULL DEFAULT now(),
  ended_at timestamptz,
  arrive_lat double precision,
  arrive_lng double precision,
  arrived_inside boolean,
  distance_m double precision NOT NULL DEFAULT 0,
  UNIQUE (shift_id, seq)
);
CREATE UNIQUE INDEX legs_active_key ON legs (shift_id) WHERE status = 'active';

CREATE TABLE location_pings (
  id bigserial PRIMARY KEY,
  shift_id uuid NOT NULL REFERENCES shifts(id) ON DELETE CASCADE,
  leg_id uuid REFERENCES legs(id) ON DELETE SET NULL,
  lat double precision NOT NULL,
  lng double precision NOT NULL,
  accuracy_m real,
  speed_mps real,
  recorded_at timestamptz NOT NULL,
  received_at timestamptz NOT NULL DEFAULT now(),
  verdict text NOT NULL,
  delta_m real NOT NULL DEFAULT 0
);
CREATE INDEX location_pings_shift_idx ON location_pings (shift_id, recorded_at);

CREATE TABLE vehicle_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  shift_id uuid NOT NULL REFERENCES shifts(id) ON DELETE CASCADE,
  vehicle_id uuid NOT NULL REFERENCES vehicles(id),
  kind text NOT NULL CHECK (kind IN ('fuel', 'breakdown', 'garage', 'delay', 'rest', 'resume')),
  lat double precision,
  lng double precision,
  liters numeric(7, 2),
  amount numeric(12, 2),
  odometer_km int,
  note text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX vehicle_events_shift_idx ON vehicle_events (shift_id, created_at);
