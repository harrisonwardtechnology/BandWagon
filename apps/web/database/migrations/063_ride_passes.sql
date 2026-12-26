BEGIN;

-- One pass per rider per ride. Only a hash of the code is stored. The code
-- itself is rebuilt from the id and nonce with the server secret when the
-- rider or a guardian opens the pass.
CREATE TABLE IF NOT EXISTS ride_passes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ride_id uuid NOT NULL REFERENCES rides(id) ON DELETE CASCADE,
  person_id uuid NOT NULL REFERENCES people(id) ON DELETE CASCADE,
  nonce text NOT NULL,
  code_hash text UNIQUE,
  checked_in_at timestamptz,
  checked_in_by_person_id uuid REFERENCES people(id) ON DELETE SET NULL,
  check_in_method text CHECK (check_in_method IN ('pass','badge','list')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (ride_id, person_id),
  CHECK ((checked_in_at IS NULL) = (check_in_method IS NULL))
);

-- Printed badge for a child without a phone. Made by a guardian, never shows a
-- name, and stops working as soon as it is turned off or replaced.
CREATE TABLE IF NOT EXISTS rider_badges (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  person_id uuid NOT NULL REFERENCES people(id) ON DELETE CASCADE,
  nonce text NOT NULL,
  code_hash text NOT NULL UNIQUE,
  created_by_person_id uuid REFERENCES people(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  revoked_at timestamptz
);
CREATE UNIQUE INDEX IF NOT EXISTS rider_badges_one_active_idx ON rider_badges(person_id) WHERE revoked_at IS NULL;

-- Same guard as migration 024, with one addition: the primary rider's scanned
-- ride pass counts as verified pickup. Badges and names tapped from a list do not.
CREATE OR REPLACE FUNCTION bandwagon_enforce_verified_pickup()
RETURNS trigger AS $$
DECLARE
  org_mode text;
  passenger_id uuid;
  guardian_requires boolean;
  verified boolean;
BEGIN
  IF NEW.status <> 'picked_up' OR OLD.status = 'picked_up' THEN
    RETURN NEW;
  END IF;

  SELECT o.pickup_verification_mode, rr.passenger_person_id
    INTO org_mode, passenger_id
  FROM organizations o
  JOIN ride_requests rr ON rr.organization_id=o.id
  WHERE o.id=NEW.organization_id AND rr.id=NEW.ride_request_id;

  SELECT EXISTS(
    SELECT 1 FROM guardian_relationships
    WHERE minor_person_id=passenger_id AND require_verified_pickup=true
  ) INTO guardian_requires;

  IF org_mode <> 'required' AND NOT guardian_requires THEN
    RETURN NEW;
  END IF;

  SELECT EXISTS(
    SELECT 1 FROM ride_pickup_handshakes
    WHERE ride_id=NEW.id AND status='verified' AND verified_at IS NOT NULL
  ) OR EXISTS(
    SELECT 1 FROM ride_passes
    WHERE ride_id=NEW.id AND person_id=passenger_id AND check_in_method='pass'
  ) INTO verified;

  IF NOT verified THEN
    RAISE EXCEPTION 'Verified pickup is required before this rider can be marked picked up';
  END IF;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

COMMIT;
