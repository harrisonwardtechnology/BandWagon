BEGIN;

-- One row per app install that passed Apple's App Attest check. The key ID is
-- the SHA-256 of the public key, in base64. Nothing here says whose phone it is.
CREATE TABLE IF NOT EXISTS app_attest_keys (
  key_id text PRIMARY KEY,
  public_key bytea NOT NULL,
  sign_count bigint NOT NULL DEFAULT 0,
  environment text NOT NULL CHECK (environment IN ('production','development')),
  created_at timestamptz NOT NULL DEFAULT now(),
  last_used_at timestamptz,
  revoked_at timestamptz
);

-- Challenges that have been used, kept until they expire. Only servers without
-- Redis write here. Issuing a challenge never does.
CREATE TABLE IF NOT EXISTS app_attest_used_challenges (
  challenge text PRIMARY KEY,
  expires_at timestamptz NOT NULL
);

CREATE INDEX IF NOT EXISTS app_attest_used_challenges_expiry_idx
  ON app_attest_used_challenges(expires_at);

COMMIT;
