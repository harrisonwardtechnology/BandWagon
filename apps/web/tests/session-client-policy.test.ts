import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { cleanAppVersion, cleanDeviceLabel } from "../src/lib/session-client-policy.ts";

const read = (file: string) => fs.readFileSync(new URL(file, import.meta.url), "utf8");

test("device labels are trimmed, stripped of control characters and capped at 60", () => {
  assert.equal(cleanDeviceLabel("  Harrison's iPhone  "), "Harrison's iPhone");
  assert.equal(cleanDeviceLabel("a\u0000b\nc"), "abc");
  assert.equal(cleanDeviceLabel("x".repeat(200)).length, 60);
  for (const empty of ["", "   ", null, undefined, 42, {}]) assert.equal(cleanDeviceLabel(empty), "iPhone");
});

test("app versions accept dotted numbers with an optional build and nothing else", () => {
  assert.equal(cleanAppVersion("1.0.0"), "1.0.0");
  assert.equal(cleanAppVersion("2026.12.25 (14)"), "2026.12.25 (14)");
  for (const bad of ["", "1.0; drop table", "<b>1</b>", null, 7, "1".repeat(40)]) assert.equal(cleanAppVersion(bad), null);
});

test("the cookie path only ever asks for web sessions", () => {
  const auth = read("../src/lib/auth.ts");
  assert.match(auth, /s\.client_kind = any\(\$3\)/);
  assert.match(auth, /d\.id = s\.device_id and d\.revoked_at is not null/);
  const cookiePath = auth.slice(auth.indexOf("export async function getBaseSessionIdentity"), auth.indexOf("export async function getSessionIdentity"));
  assert.match(cookiePath, /return identityForSessionToken\(token,\["web"\]\);/);
});

test("the database keeps app sessions tied to a device and web sessions free of one", () => {
  const migration = read("../database/migrations/063_app_devices.sql");
  assert.match(migration, /CHECK \(client_kind IN \('web','ios','android'\)\)/);
  assert.match(migration, /CHECK \(\(client_kind = 'web'\) = \(device_id IS NULL\)\)/);
});
