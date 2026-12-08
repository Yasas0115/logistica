-- Phase 3: deliveries and the customer tracking link.
-- A delivery belongs to a customer, gets a drop-off point (set by the owner, or proposed by the customer
-- and accepted by the owner), is put on an open shift, and is delivered when the driver arrives at it.
-- The customer sees it through a secret link. Only a hash of that secret is stored.

CREATE TABLE deliveries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  ref_no int NOT NULL,
  customer_name text NOT NULL,
  customer_phone text,
  items text,
  -- awaiting_location: no drop-off point yet. unassigned: has one, not on a shift.
  -- assigned: on an open shift. on_the_way: the driver is on the leg to it.
  status text NOT NULL DEFAULT 'awaiting_location'
    CHECK (status IN ('awaiting_location', 'unassigned', 'assigned', 'on_the_way', 'delivered', 'cancelled')),
  address text,
  lat double precision CHECK (lat IS NULL OR lat BETWEEN -90 AND 90),
  lng double precision CHECK (lng IS NULL OR lng BETWEEN -180 AND 180),
  driver_note text,

  -- A location the customer shared. It only replaces the drop-off point once the owner accepts it.
  proposed_lat double precision,
  proposed_lng double precision,
  proposed_accuracy_m real,
  proposed_address text,
  proposed_note text,
  proposed_at timestamptz,

  shift_id uuid REFERENCES shifts(id) ON DELETE SET NULL,
  stop_seq int,
  token_hash text NOT NULL UNIQUE,
  link_opened_at timestamptz,
  on_the_way_at timestamptz,
  delivered_at timestamptz,
  delivered_note text,
  cancelled_at timestamptz,

  rating int CHECK (rating IS NULL OR rating BETWEEN 1 AND 5),
  feedback text,
  feedback_at timestamptz,

  created_by uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (org_id, ref_no),
  CHECK (status = 'awaiting_location' OR status = 'cancelled' OR (lat IS NOT NULL AND lng IS NOT NULL)),
  CHECK (status NOT IN ('assigned', 'on_the_way') OR shift_id IS NOT NULL)
);
CREATE INDEX deliveries_org_status_idx ON deliveries (org_id, status);
CREATE INDEX deliveries_shift_idx ON deliveries (shift_id) WHERE shift_id IS NOT NULL;

ALTER TABLE legs ADD COLUMN delivery_id uuid REFERENCES deliveries(id) ON DELETE SET NULL;
