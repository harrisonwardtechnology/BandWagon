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

test("the gate is closed unless it is switched off outside production", () => {
  assert.equal(integrityMode({}), "enforce");
  assert.equal(integrityMode({ APP_ATTEST_MODE: "off", NODE_ENV: "development" }), "off");
  assert.equal(integrityMode({ APP_ATTEST_MODE: "off", NODE_ENV: "test" }), "off");
  assert.equal(integrityMode({ APP_ATTEST_MODE: "off", NODE_ENV: "production", NEXT_PUBLIC_ENVIRONMENT: "staging" }), "off");
  assert.equal(integrityMode({ APP_ATTEST_MODE: "off", NODE_ENV: "production" }), "enforce");
  assert.equal(integrityMode({ APP_ATTEST_MODE: "OFF ", NODE_ENV: "development" }), "enforce");
});

test("only the exact word off, with a known non-production setting, opens the gate", () => {
  for (const mode of ["OFF", "Off", " off", "off ", "off\n", "false", "0", "disabled", "enforce", ""]) {
    assert.equal(integrityMode({ APP_ATTEST_MODE: mode, NODE_ENV: "development" }), "enforce", JSON.stringify(mode));
  }
  // No NODE_ENV, or one we don't know, is not proof of being outside production.
  assert.equal(integrityMode({ APP_ATTEST_MODE: "off" }), "enforce");
  assert.equal(integrityMode({ APP_ATTEST_MODE: "off", NODE_ENV: "prod" }), "enforce");
  assert.equal(integrityMode({ APP_ATTEST_MODE: "off", NODE_ENV: "production", NEXT_PUBLIC_ENVIRONMENT: "Staging " }), "enforce");
  // A deployment labelled production stays closed whatever NODE_ENV says.
  assert.equal(integrityMode({ APP_ATTEST_MODE: "off", NODE_ENV: "development", NEXT_PUBLIC_ENVIRONMENT: "production" }), "enforce");
  // This check only ever closes the gate, so it forgives capitals and spaces.
  assert.equal(integrityMode({ APP_ATTEST_MODE: "off", NODE_ENV: "development", NEXT_PUBLIC_ENVIRONMENT: "Production" }), "enforce");
  assert.equal(integrityMode({ APP_ATTEST_MODE: "off", NODE_ENV: "development", NEXT_PUBLIC_ENVIRONMENT: "production " }), "enforce");
});

test("in enforce mode every request is turned away until the checker ships", async (t) => {
  setEnv(t, { APP_ATTEST_MODE: "" });
  const result = await checkAppIntegrity(signInRequest(), {});
  assert.deepEqual(result, { ok: false, code: "unavailable", message: "BandWagon for iPhone isn't available yet." });
});

test("switched off outside production, the gate lets the request through", async (t) => {
  setEnv(t, { APP_ATTEST_MODE: "off", NODE_ENV: "test", NEXT_PUBLIC_ENVIRONMENT: undefined });
  assert.deepEqual(await checkAppIntegrity(signInRequest(), {}), { ok: true });
});

test("switched off in production, every request is still turned away", async (t) => {
  setEnv(t, { APP_ATTEST_MODE: "off", NODE_ENV: "production", NEXT_PUBLIC_ENVIRONMENT: "production" });
  assert.equal((await checkAppIntegrity(signInRequest(), {})).ok, false);
});

test("compose files pass APP_ATTEST_MODE through, blank by default", async () => {
  for (const file of ["docker-compose.coolify.example.yml", "docker-compose.coolify.ha.yml", "docker-compose.coolify.staging.yml"]) {
    const compose = await readFile(new URL(`../../../${file}`, import.meta.url), "utf8");
    // The example file lists variables as "- KEY=value"; the other two use "KEY: value".
    assert.match(compose, /(- APP_ATTEST_MODE=|APP_ATTEST_MODE: )\$\{APP_ATTEST_MODE:-\}\n/, file);
  }
});
