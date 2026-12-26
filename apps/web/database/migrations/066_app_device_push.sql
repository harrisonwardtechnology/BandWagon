BEGIN;

-- Where Apple delivers a phone's alerts. The token is only kept while the phone
-- is signed in: signing out, removing the phone or deleting the account clears it.
ALTER TABLE app_devices
  ADD COLUMN IF NOT EXISTS apns_token text,
  ADD COLUMN IF NOT EXISTS apns_environment text
    CONSTRAINT app_devices_apns_environment_check CHECK (apns_environment IN ('production','sandbox')),
  ADD COLUMN IF NOT EXISTS apns_token_updated_at timestamptz,
  ADD COLUMN IF NOT EXISTS alerts_enabled boolean NOT NULL DEFAULT false;

-- Apple gives an iPhone the same token whoever is signed in, so one row holds it.
CREATE UNIQUE INDEX IF NOT EXISTS app_devices_apns_token_idx
  ON app_devices(apns_token)
  WHERE apns_token IS NOT NULL;

COMMIT;
