import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test, { type TestContext } from "node:test";
import { checkAppIntegrity, integrityMode } from "../src/lib/app-integrity.ts";

/** Sets variables for one test and puts the old values back afterwards. */
function setEnv(t: TestContext, values: Record<string, string | undefined>) {
  const env = process.env as Record<string, string | undefined>;
  const put = (name: string, next: string | undefined) => {
    if (next === undefined) delete env[name];
    else env[name] = next;
  };
  for (const [name, next] of Object.entries(values)) {
    const previous = env[name];
    t.after(() => put(name, previous));
    put(name, next);
  }
}

const signInRequest = () => new Request("https://bandwagon.club/api/v1/auth/code/request");

const appId = { APPLE_TEAM_ID: "ABCDE12345", IOS_BUNDLE_ID: "club.bandwagon.app" };

test("blank and unknown values are closed, and enforce needs a well formed app ID", () => {
  assert.equal(integrityMode({}), "closed");
  assert.equal(integrityMode({ APP_ATTEST_MODE: "on" }), "closed");
  assert.equal(integrityMode({ APP_ATTEST_MODE: "enforce", NODE_ENV: "production" }), "closed");
  assert.equal(integrityMode({ APP_ATTEST_MODE: "enforce", NODE_ENV: "production", ...appId }), "enforce");
  assert.equal(integrityMode({ APP_ATTEST_MODE: "enforce", ...appId, APPLE_TEAM_ID: "abc" }), "closed");
  assert.equal(integrityMode({ APP_ATTEST_MODE: "enforce", APPLE_TEAM_ID: appId.APPLE_TEAM_ID }), "closed");
  assert.equal(integrityMode({ APP_ATTEST_MODE: "enforce", ...appId, IOS_BUNDLE_ID: "club bandwagon" }), "closed");
  // A good app ID doesn't turn enforcing on by itself, and the word has to be exact.
  for (const mode of ["", "Enforce", "enforce "]) {
    assert.equal(integrityMode({ APP_ATTEST_MODE: mode, ...appId }), "closed", JSON.stringify(mode));
  }
});

test("off still never opens on a production label", () => {
  assert.equal(integrityMode({ APP_ATTEST_MODE: "off", NODE_ENV: "production" }), "closed");
  assert.equal(integrityMode({ APP_ATTEST_MODE: "off", NODE_ENV: "production", NEXT_PUBLIC_ENVIRONMENT: "staging" }), "off");
  assert.equal(integrityMode({ APP_ATTEST_MODE: "off", NODE_ENV: "development", NEXT_PUBLIC_ENVIRONMENT: " Production" }), "closed");
});

test("off opens only where we know it isn't production", () => {
  assert.equal(integrityMode({ APP_ATTEST_MODE: "off", NODE_ENV: "development" }), "off");
  assert.equal(integrityMode({ APP_ATTEST_MODE: "off", NODE_ENV: "test" }), "off");
});

test("only the exact word off, with a known non-production setting, opens the gate", () => {
  for (const mode of ["OFF", "Off", " off", "off ", "off\n", "false", "0", "disabled", "enforce", ""]) {
    assert.equal(integrityMode({ APP_ATTEST_MODE: mode, NODE_ENV: "development" }), "closed", JSON.stringify(mode));
  }
  // No NODE_ENV, or one we don't know, is not proof of being outside production.
  assert.equal(integrityMode({ APP_ATTEST_MODE: "off" }), "closed");
  assert.equal(integrityMode({ APP_ATTEST_MODE: "off", NODE_ENV: "prod" }), "closed");
  assert.equal(integrityMode({ APP_ATTEST_MODE: "off", NODE_ENV: "production", NEXT_PUBLIC_ENVIRONMENT: "Staging " }), "closed");
  // A deployment labelled production stays closed whatever NODE_ENV says.
  assert.equal(integrityMode({ APP_ATTEST_MODE: "off", NODE_ENV: "development", NEXT_PUBLIC_ENVIRONMENT: "production" }), "closed");
  // This check only ever closes the gate, so it forgives capitals and spaces.
  assert.equal(integrityMode({ APP_ATTEST_MODE: "off", NODE_ENV: "development", NEXT_PUBLIC_ENVIRONMENT: "Production" }), "closed");
  assert.equal(integrityMode({ APP_ATTEST_MODE: "off", NODE_ENV: "development", NEXT_PUBLIC_ENVIRONMENT: "production " }), "closed");
});

const notAvailable = { ok: false, code: "unavailable", message: "BandWagon for iPhone isn't available yet." };

test("closed, every request is turned away", async (t) => {
  setEnv(t, { APP_ATTEST_MODE: "" });
  assert.deepEqual(await checkAppIntegrity(signInRequest(), ""), notAvailable);
});

test("enforce turns every request away until the checker ships", async (t) => {
  setEnv(t, { APP_ATTEST_MODE: "enforce", ...appId });
  assert.deepEqual(await checkAppIntegrity(signInRequest(), "{}"), notAvailable);
});

test("switched off outside production, the gate lets the request through", async (t) => {
  setEnv(t, { APP_ATTEST_MODE: "off", NODE_ENV: "test", NEXT_PUBLIC_ENVIRONMENT: undefined });
  assert.deepEqual(await checkAppIntegrity(signInRequest(), "{}"), { ok: true, attestKeyId: null });
});

test("switched off in production, every request is still turned away", async (t) => {
  setEnv(t, { APP_ATTEST_MODE: "off", NODE_ENV: "production", NEXT_PUBLIC_ENVIRONMENT: "production" });
  assert.equal((await checkAppIntegrity(signInRequest(), "{}")).ok, false);
});

test("compose files pass APP_ATTEST_MODE through, blank by default", async () => {
  for (const file of ["docker-compose.coolify.example.yml", "docker-compose.coolify.ha.yml", "docker-compose.coolify.staging.yml"]) {
    const compose = await readFile(new URL(`../../../${file}`, import.meta.url), "utf8");
    // The example file lists variables as "- KEY=value"; the other two use "KEY: value".
    assert.match(compose, /(- APP_ATTEST_MODE=|APP_ATTEST_MODE: )\$\{APP_ATTEST_MODE:-\}\n/, file);
  }
});
