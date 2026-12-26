BEGIN;

-- Where a sign-in code was asked for. The website and the app each count only
-- their own, so neither can use up the other's codes.
ALTER TABLE auth_otp_challenges
  ADD COLUMN IF NOT EXISTS channel text NOT NULL DEFAULT 'web'
    CONSTRAINT auth_otp_challenges_channel_check CHECK (channel IN ('web','app'));

-- Wrong codes only. attempts also counts the right one, so it can't be used to
-- cap wrong codes for an address.
ALTER TABLE auth_otp_challenges
  ADD COLUMN IF NOT EXISTS failed_attempts integer NOT NULL DEFAULT 0
    CONSTRAINT auth_otp_challenges_failed_attempts_check CHECK (failed_attempts >= 0);

COMMIT;
