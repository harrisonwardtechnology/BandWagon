import assert from "node:assert/strict";
import test from "node:test";
import * as schemas from "../src/lib/api-v1/schemas.ts";

const TOKEN = "0123456789abcdef".repeat(4);
const accepts = (body: unknown) => schemas.pushTokenRequest.safeParse(body).success;

test("a push token is 64 to 200 lowercase hex characters", () => {
  assert.equal(accepts({ token: TOKEN, environment: "production" }), true);
  assert.equal(accepts({ token: "a".repeat(200), environment: "sandbox" }), true);
  const refused = { uppercase: TOKEN.toUpperCase(), "not hex": `${TOKEN.slice(1)}g`, "63 characters": TOKEN.slice(1), "201 characters": "a".repeat(201), "a line break": `${TOKEN}\n`, empty: "", missing: undefined };
  for (const [what, token] of Object.entries(refused)) assert.equal(accepts({ token, environment: "production" }), false, what);
});

test("a push token comes with one of Apple's two environments and nothing else", () => {
  for (const environment of ["development", "Production", "", null, undefined]) assert.equal(accepts({ token: TOKEN, environment }), false, String(environment));
  assert.equal(accepts({ token: TOKEN, environment: "production", deviceId: "0b0c" }), false);
  assert.equal(accepts(null), false);
});

test("a phone in an answer says whether alerts are on, and can't carry its token", () => {
  const device = { id: "00000000-0000-4000-8000-000000000000", label: "iPhone", platform: "ios", appVersion: null, createdAt: "2026-01-01T00:00:00.000Z", lastSeenAt: "2026-01-01T00:00:00.000Z", current: true, signedIn: true, alertsOn: true };
  assert.equal(schemas.deviceResponse.safeParse({ device }).success, true);
  assert.equal(schemas.devicesResponse.safeParse({ devices: [device] }).success, true);
  assert.equal(schemas.deviceResponse.safeParse({ device: { ...device, alertsOn: undefined } }).success, false);
  assert.equal(schemas.deviceResponse.safeParse({ device: { ...device, token: TOKEN } }).success, false);
});
