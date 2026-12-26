BEGIN;

-- One row per phone signed in to the BandWagon app. Removing a device sets
-- revoked_at, which ends every session tied to it.
CREATE TABLE IF NOT EXISTS app_devices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_account_id uuid NOT NULL REFERENCES user_accounts(id) ON DELETE CASCADE,
  platform text NOT NULL CHECK (platform IN ('ios','android')),
  label text NOT NULL,
  app_version text,
  created_at timestamptz NOT NULL DEFAULT now(),
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  revoked_at timestamptz
);

CREATE INDEX IF NOT EXISTS app_devices_account_active_idx
  ON app_devices(user_account_id)
  WHERE revoked_at IS NULL;

-- Website and app sessions share one table. Every existing session is a
-- website session.
ALTER TABLE auth_sessions
  ADD COLUMN IF NOT EXISTS client_kind text NOT NULL DEFAULT 'web'
    CHECK (client_kind IN ('web','ios','android')),
  ADD COLUMN IF NOT EXISTS device_id uuid REFERENCES app_devices(id) ON DELETE CASCADE;

-- An app session always has a device and a website session never does.
ALTER TABLE auth_sessions
  DROP CONSTRAINT IF EXISTS auth_sessions_client_device_check;
ALTER TABLE auth_sessions
  ADD CONSTRAINT auth_sessions_client_device_check
  CHECK ((client_kind = 'web') = (device_id IS NULL));

CREATE INDEX IF NOT EXISTS auth_sessions_device_idx
  ON auth_sessions(device_id)
  WHERE device_id IS NOT NULL;

COMMIT;
