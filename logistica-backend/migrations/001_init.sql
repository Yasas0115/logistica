-- Phase 1: organisations, people, access, places, vehicles.
-- Locations are plain latitude and longitude for now. PostGIS arrives with live tracking.

CREATE TABLE organizations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  role text NOT NULL CHECK (role IN ('owner', 'manager', 'driver', 'helper')),
  name text NOT NULL,
  email text,
  phone text,
  password_hash text NOT NULL,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'disabled')),
  permissions text[] NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (email IS NOT NULL OR phone IS NOT NULL)
);
-- A sign-in name (email or phone) is unique across the whole system.
CREATE UNIQUE INDEX users_email_key ON users (lower(email)) WHERE email IS NOT NULL;
CREATE UNIQUE INDEX users_phone_key ON users (phone) WHERE phone IS NOT NULL;
CREATE INDEX users_org_idx ON users (org_id);

CREATE TABLE invites (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  role text NOT NULL CHECK (role IN ('manager', 'driver', 'helper')),
  name text NOT NULL,
  email text,
  phone text,
  permissions text[] NOT NULL DEFAULT '{}',
  code_hash text NOT NULL,
  attempts int NOT NULL DEFAULT 0,
  expires_at timestamptz NOT NULL,
  accepted_at timestamptz,
  created_by uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (email IS NOT NULL OR phone IS NOT NULL)
);
CREATE INDEX invites_org_idx ON invites (org_id);

CREATE TABLE refresh_tokens (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash text NOT NULL UNIQUE,
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX refresh_tokens_user_idx ON refresh_tokens (user_id);

CREATE TABLE places (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  name text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('yard', 'warehouse', 'port', 'office', 'garage', 'fuel', 'customer', 'other')),
  lat double precision NOT NULL CHECK (lat BETWEEN -90 AND 90),
  lng double precision NOT NULL CHECK (lng BETWEEN -180 AND 180),
  radius_m int NOT NULL DEFAULT 100 CHECK (radius_m BETWEEN 20 AND 1000),
  address text,
  notes text,
  can_start_shift boolean NOT NULL DEFAULT false,
  can_end_shift boolean NOT NULL DEFAULT false,
  quick_pickup boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX places_org_idx ON places (org_id);

CREATE TABLE vehicles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  plate text NOT NULL,
  make_model text NOT NULL,
  type text NOT NULL CHECK (type IN ('pickup', 'van', 'truck', 'heavy')),
  load_kg int CHECK (load_kg IS NULL OR load_kg > 0),
  pallets int CHECK (pallets IS NULL OR pallets > 0),
  fuel_type text NOT NULL CHECK (fuel_type IN ('diesel', 'petrol', 'electric')),
  tank_l int CHECK (tank_l IS NULL OR tank_l > 0),
  odometer_km int NOT NULL DEFAULT 0 CHECK (odometer_km >= 0),
  home_place_id uuid REFERENCES places(id) ON DELETE SET NULL,
  insurance_ends date,
  registration_ends date,
  next_service_date date,
  next_service_km int,
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX vehicles_plate_key ON vehicles (org_id, upper(plate));
