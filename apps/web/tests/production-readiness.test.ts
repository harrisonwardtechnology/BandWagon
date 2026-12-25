import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";

const script = new URL("../scripts/check-production-readiness.mjs", import.meta.url);

function run(env: Record<string, string | undefined>, profile = "core", scriptPath = script.pathname) {
  return spawnSync(process.execPath, [scriptPath, `--profile=${profile}`], {
    encoding: "utf8",
    env: { NODE_ENV: "test", PATH: process.env.PATH, ...env },
  });
}

const secret = (label: string) => `${label}-${label.repeat(40)}`;
const core = {
  APP_URL: "https://flomogo.example",
  DATABASE_URL: "postgresql://user:pass@db.example/bandwagon",
  REDIS_URL: "rediss://redis.example",
  AUTH_SECRET: secret("a"),
  DATA_ENCRYPTION_KEY: secret("b"),
  LOOKUP_HASH_KEY: secret("c"),
  S3_ENDPOINT: "https://s3.example",
  S3_REGION: "us-test-1",
  S3_ACCESS_KEY_ID: "access-key",
  S3_SECRET_ACCESS_KEY: secret("d"),
  S3_PRIVATE_BUCKET: "private",
  SMTP2GO_API_KEY: "smtp-key",
  EMAIL_FROM: "no-reply@example.com",
  SUPPORT_EMAIL: "support@example.com",
  PRIVACY_EMAIL: "privacy@example.com",
  SECURITY_EMAIL: "security@example.com",
  NEXT_PUBLIC_TURNSTILE_SITE_KEY: "turnstile-site-key",
  TURNSTILE_SECRET_KEY: secret("turnstile"),
  ERROR_MONITOR_INGEST_SECRET: secret("e"),
  CALENDAR_SYNC_CRON_SECRET: secret("f"),
  DECOMMISSION_CRON_SECRET: secret("g"),
  PLATFORM_BUDGET_CRON_SECRET: secret("h"),
  PRIVACY_MAINTENANCE_CRON_SECRET: secret("i"),
  RIDE_REMINDER_CRON_SECRET: secret("j"),
  SAFETY_CRON_SECRET: secret("k"),
  STATUS_MONITORING_CRON_SECRET: secret("l"),
  NEXT_PUBLIC_VAPID_PUBLIC_KEY: "vapid-public",
  VAPID_PRIVATE_KEY: "vapid-private",
  VAPID_SUBJECT: "mailto:ops@example.com",
};

test("production readiness fails closed without configuration", () => {
  const result = run({});
  assert.equal(result.status, 1);
  assert.match(result.stderr, /DATABASE_URL: missing/);
  assert.match(result.stderr, /BLOCKED:/);
});

test("core profile passes and does not print configured values", () => {
  const result = run(core);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /PASS: environment satisfies/);
  assert.doesNotMatch(`${result.stdout}${result.stderr}`, new RegExp(core.AUTH_SECRET));
});

test("FloMoGo profile keeps Twilio and Google as explicit gates", () => {
  const blocked = run(core, "flomogo");
  assert.equal(blocked.status, 1);
  assert.match(blocked.stderr, /TWILIO_ACCOUNT_SID: missing/);
  assert.match(blocked.stderr, /GOOGLE_CLIENT_ID: missing/);

  const ready = run({
    ...core,
    TWILIO_ACCOUNT_SID: `AC${"a".repeat(32)}`,
    TWILIO_AUTH_TOKEN: secret("m"),
    TWILIO_MESSAGING_SERVICE_SID: `MG${"b".repeat(32)}`,
    GOOGLE_CLIENT_ID: "google-client-id",
    GOOGLE_CLIENT_SECRET: secret("n"),
    GOOGLE_REDIRECT_URI: "https://flomogo.example/api/integrations/google/callback",
    GOOGLE_MAPS_SERVER_API_KEY: "server-key",
    NEXT_PUBLIC_GOOGLE_MAPS_API_KEY: "browser-key",
  }, "flomogo");
  assert.equal(ready.status, 0, ready.stderr);
});

test("app sign-in checks can't be switched off in production", () => {
  for (const env of [{}, { NEXT_PUBLIC_ENVIRONMENT: "production" }]) {
    for (const mode of ["off", "OFF "]) {
      const result = run({ ...core, ...env, APP_ATTEST_MODE: mode });
      assert.equal(result.status, 1, result.stdout);
      assert.match(result.stderr, /APP_ATTEST_MODE: must not be off in production/);
    }
  }

  const blank = run({ ...core, APP_ATTEST_MODE: "" });
  assert.equal(blank.status, 0, blank.stderr);

  const staging = run({ ...core, NEXT_PUBLIC_ENVIRONMENT: "staging", APP_ATTEST_MODE: "off" });
  assert.equal(staging.status, 0, staging.stderr);
});

test("enforcing App Attest needs a well formed app ID", () => {
  const appId = { APPLE_TEAM_ID: "ABCDE12345", IOS_BUNDLE_ID: "club.bandwagon.app" };
  const enforce = { ...core, APP_ATTEST_MODE: "enforce" };

  const ready = run({ ...enforce, ...appId });
  assert.equal(ready.status, 0, ready.stderr);

  for (const [name, bad] of [["APPLE_TEAM_ID", ""], ["APPLE_TEAM_ID", "abc"], ["IOS_BUNDLE_ID", ""], ["IOS_BUNDLE_ID", "club bandwagon"]]) {
    const result = run({ ...enforce, ...appId, [name]: bad });
    assert.equal(result.status, 1, result.stdout);
    assert.match(result.stderr, new RegExp(`${name}: (missing|invalid format)`));
  }
});

test("enforcing App Attest needs Redis, where the app's sign-in limits are counted", () => {
  const enforce = { ...core, APP_ATTEST_MODE: "enforce", APPLE_TEAM_ID: "ABCDE12345", IOS_BUNDLE_ID: "club.bandwagon.app" };
  const result = run({ ...enforce, REDIS_URL: "" });
  assert.equal(result.status, 1, result.stdout);
  assert.match(result.stderr, /APP_ATTEST_MODE: enforce needs REDIS_URL/);
  assert.doesNotMatch(run({ ...core, REDIS_URL: "" }).stderr, /APP_ATTEST_MODE/);
});

test("the app's daily code cap has to be a whole number when it's set", () => {
  for (const good of ["", "0", "2000"]) {
    const result = run({ ...core, APP_SIGNIN_DAILY_CAP: good });
    assert.equal(result.status, 0, result.stderr);
  }
  for (const bad of ["lots", "2,000", "-1", "1.5"]) {
    const result = run({ ...core, APP_SIGNIN_DAILY_CAP: bad });
    assert.equal(result.status, 1, bad);
    assert.match(result.stderr, /APP_SIGNIN_DAILY_CAP: must be a whole number/);
  }
});

test("a gate mode that's almost right is a failure, not a quiet closed gate", () => {
  const appId = { APPLE_TEAM_ID: "ABCDE12345", IOS_BUNDLE_ID: "club.bandwagon.app" };
  for (const environment of ["production", "staging"]) {
    for (const mode of ["Enforce", "enforce ", " ENFORCE\n", "Off", "off ", "OFF"]) {
      const result = run({ ...core, ...appId, NEXT_PUBLIC_ENVIRONMENT: environment, APP_ATTEST_MODE: mode });
      assert.equal(result.status, 1, JSON.stringify(mode));
      assert.match(result.stderr, /APP_ATTEST_MODE: must be exactly "(enforce|off)"/, JSON.stringify(mode));
    }
  }
});

test("enforcing App Attest needs Apple's root certificate to be intact", (t) => {
  // A copy of the script beside a root file we can break, laid out like the app.
  const app = mkdtempSync(path.join(tmpdir(), "readiness-"));
  t.after(() => rmSync(app, { recursive: true, force: true }));
  const rootFile = path.join(app, "src/lib/app-attest/apple-root.ts");
  const scriptCopy = path.join(app, "scripts/check-production-readiness.mjs");
  mkdirSync(path.dirname(rootFile), { recursive: true });
  cpSync(script, scriptCopy);
  const good = readFileSync(new URL("../src/lib/app-attest/apple-root.ts", import.meta.url), "utf8");
  const testRoot = readFileSync(new URL("./fixtures/app-attest/test-root.pem", import.meta.url), "utf8");
  const enforce = { ...core, APP_ATTEST_MODE: "enforce", APPLE_TEAM_ID: "ABCDE12345", IOS_BUNDLE_ID: "club.bandwagon.app" };

  writeFileSync(rootFile, good);
  const ready = run(enforce, "core", scriptCopy);
  assert.equal(ready.status, 0, ready.stderr);
  assert.equal(ready.stderr.includes("FAIL"), false);

  const swapped = good.replace(/-----BEGIN[^`]+/, testRoot);
  assert.notEqual(swapped, good);
  for (const broken of [good.replace("MIIC", "MIID"), swapped, "export {};", null]) {
    if (broken === null) rmSync(rootFile);
    else writeFileSync(rootFile, broken);
    const result = run(enforce, "core", scriptCopy);
    assert.equal(result.status, 1, result.stdout);
    assert.match(result.stderr, /APP_ATTEST_MODE: Apple's App Attest root certificate is missing or isn't the expected one/);
    // Only enforcing needs it.
    assert.equal(run(core, "core", scriptCopy).status, 0);
  }
});

test("the image carries the root certificate the readiness check reads", () => {
  assert.match(readFileSync(new URL("../Dockerfile", import.meta.url), "utf8"), /COPY --from=builder .*\/app\/src\/lib\/app-attest\/apple-root\.ts \.\/src\/lib\/app-attest\/apple-root\.ts\n/);
});
