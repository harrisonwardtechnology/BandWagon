import assert from "node:assert/strict";
import crypto from "node:crypto";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { registerHooks } from "node:module";
import test, { type TestContext } from "node:test";
import { applePushHealth } from "../src/lib/apns-health.ts";

// The real Platform Health route, with the sign-in check and the other checks replaced.
const world = { allowed: true };
Object.assign(globalThis, { world });
const STUBS: Record<string, string> = {
  "next/server": `export const NextResponse = { json: (body, init) => Response.json(body, init) };`,
  "@/lib/auth": `export const requirePlatformRole = async () => { if (!world.allowed) throw new Error("Platform administrator access is required"); return {}; };`,
  "@/lib/platform-health": `export const getPlatformHealth = async () => ({ overall: "healthy", integrations: [{ key: "database", status: "healthy" }], summary: { healthy: 1, degraded: 0, failed: 0 } });`,
  "@/lib/domain-health": `export const getCustomDomainHealth = async () => ({ domains: [], provider: {}, summary: { healthy: 2, degraded: 0, failed: 0 } });`,
  "@/lib/error-monitoring": `export const resolveApplicationError = async () => ({});`,
};
registerHooks({
  resolve(specifier, context, next) {
    if (Object.hasOwn(STUBS, specifier)) return { url: `data:text/javascript,${encodeURIComponent(STUBS[specifier])}`, shortCircuit: true };
    if (!specifier.startsWith("@/")) return next(specifier, context);
    const file = new URL(`../src/${specifier.slice(2)}.ts`, import.meta.url);
    return next(existsSync(file) ? file.href : specifier, context);
  },
});
const { GET } = await import("../src/app/api/admin/health/route.ts");

const KEY_ID = "KEY1234567";
const pem = crypto.generateKeyPairSync("ec", { namedCurve: "prime256v1" }).privateKey.export({ type: "pkcs8", format: "pem" }).toString();
const good = { APNS_MODE: "on", APNS_KEY_ID: KEY_ID, APNS_PRIVATE_KEY: pem, APPLE_TEAM_ID: "ABCDE12345", IOS_BUNDLE_ID: "club.bandwagon.app", NOTIFICATION_DELIVERY: "queue" };

/** Each of these is something that has been pasted wrong, with the setting that should be named. */
const mistakes: [string, Record<string, string>][] = [
  ["APNS_MODE", { APNS_MODE: "yes-please" }],
  ["APNS_KEY_ID", { APNS_KEY_ID: "key1234567" }],
  ["APNS_PRIVATE_KEY", { APNS_PRIVATE_KEY: `"${pem}"` }],
  ["APNS_PRIVATE_KEY", { APNS_PRIVATE_KEY: pem.replaceAll("\n", "") }],
  ["APNS_PRIVATE_KEY", { APNS_PRIVATE_KEY: "" }],
  ["APPLE_TEAM_ID", { APPLE_TEAM_ID: "abcde12345" }],
  ["IOS_BUNDLE_ID", { IOS_BUNDLE_ID: "club bandwagon" }],
];

/** Fails when what's shown holds a setting's value, or any line of the key. */
function assertNoValues(shown: unknown, env: Record<string, string>) {
  const text = JSON.stringify(shown);
  const keyLines = pem.split("\n").filter(Boolean);
  for (const [name, value] of Object.entries(env)) if (value && !["on", "queue", "inline"].includes(value)) assert.ok(!text.includes(value), `${name} is shown`);
  for (const secret of [KEY_ID, ...keyLines, "PRIVATE KEY-----"]) assert.ok(!text.includes(secret), "part of the key is shown");
}

test("each thing that keeps Apple push off is named, and no value is shown", () => {
  for (const [name, change] of mistakes) {
    const env = { ...good, ...change };
    const health = applePushHealth(env);
    assert.equal(health?.status, "failed", name);
    assert.match(health.detail, new RegExp(name));
    assertNoValues(health, env);
  }
  const several = applePushHealth({ APNS_MODE: "on" });
  for (const name of ["APNS_KEY_ID", "APNS_PRIVATE_KEY", "APPLE_TEAM_ID"]) assert.match(several!.detail, new RegExp(name));
});

test("alerts sent inside a request are a warning, not a failure", () => {
  for (const delivery of [undefined, "", "inline"]) {
    const health = applePushHealth({ ...good, NOTIFICATION_DELIVERY: delivery });
    assert.equal(health?.status, "degraded");
    assert.match(health.detail, /NOTIFICATION_DELIVERY is not queue/);
  }
  const both = applePushHealth({ ...good, APNS_KEY_ID: "", NOTIFICATION_DELIVERY: "" });
  assert.equal(both?.status, "failed");
  assert.match(both.detail, /APNS_KEY_ID.*NOTIFICATION_DELIVERY/);
});

test("Apple push that's ready is healthy, and so is one turned off on purpose", () => {
  assert.deepEqual([applePushHealth(good)?.status, applePushHealth({ ...good, APNS_MODE: "on " })?.status], ["healthy", "healthy"]);
  assert.deepEqual([applePushHealth({ APNS_MODE: "off" })?.status, applePushHealth({ APNS_MODE: "off" })?.configured], ["healthy", false]);
});

test("nothing is shown while APNS_MODE isn't set, whatever else is", () => {
  for (const mode of [undefined, "", " "]) assert.equal(applePushHealth({ ...good, APNS_MODE: mode, APNS_KEY_ID: "bad" }), null);
});

function withSettings(t: TestContext, settings: Record<string, string>) {
  const saved = { ...process.env };
  for (const name of Object.keys(good)) delete process.env[name];
  Object.assign(process.env, settings);
  t.after(() => { process.env = saved; world.allowed = true; });
}

test("Platform Health lists it for platform administrators and counts it", async (t) => {
  const env = { ...good, APNS_PRIVATE_KEY: `"${pem}"` };
  withSettings(t, env);
  const { health } = await (await GET()).json();
  assert.deepEqual(health.integrations.map((one: { key: string; status: string }) => [one.key, one.status]), [["database", "healthy"], ["apple_push", "failed"]]);
  assert.deepEqual([health.overall, health.summary], ["failed", { healthy: 3, degraded: 0, failed: 1 }]);
  assertNoValues(health, env);

  Object.assign(process.env, good, { NOTIFICATION_DELIVERY: "" });
  const warned = (await (await GET()).json()).health;
  assert.deepEqual([warned.overall, warned.summary], ["degraded", { healthy: 3, degraded: 1, failed: 0 }]);

  world.allowed = false;
  const refused = await GET();
  assert.equal(refused.status, 403);
  assert.doesNotMatch(await refused.text(), /APNS|apple_push/);
});

test("Platform Health is as it was while APNS_MODE isn't set", async (t) => {
  withSettings(t, {});
  const { health } = await (await GET()).json();
  assert.deepEqual([health.overall, health.integrations.length, health.summary], ["healthy", 1, { healthy: 3, degraded: 0, failed: 0 }]);
});

test("the health routes anyone can open say nothing about Apple push", async () => {
  // /api/health/deep needs no sign-in and lists everything getPlatformHealth returns.
  for (const file of ["lib/platform-health.ts", "app/api/health/deep/route.ts", "app/api/health/ready/route.ts", "app/api/health/route.ts", "app/api/health/live/route.ts"]) {
    assert.doesNotMatch(await readFile(new URL(`../src/${file}`, import.meta.url), "utf8"), /apns|applePush/i, file);
  }
});
