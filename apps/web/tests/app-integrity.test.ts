import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import test, { type TestContext } from "node:test";
import { APPLE_APP_ATTEST_ROOT_PEM } from "../src/lib/app-attest/apple-root.ts";
import { issueChallenge, type AssertionStore, type AttestKey } from "../src/lib/app-attest/store.ts";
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

const fixtureFile = (name: string) => readFileSync(new URL(`./fixtures/app-attest/${name}`, import.meta.url), "utf8");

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

test("enforce stays closed when Apple's root isn't the one we expect", () => {
  const env = { APP_ATTEST_MODE: "enforce", NODE_ENV: "production", ...appId };
  assert.equal(integrityMode(env, APPLE_APP_ATTEST_ROOT_PEM), "enforce");
  for (const root of ["", "not a certificate", APPLE_APP_ATTEST_ROOT_PEM.replace("MIIC", "MIID"), fixtureFile("test-root.pem")]) {
    assert.equal(integrityMode(env, root), "closed", root.slice(0, 40));
  }
});

// ---- Enforcing ----

// Made by scripts/make-app-attest-fixtures.mjs.
const { authSecret, attestations } = JSON.parse(fixtureFile("attestations.json"));
const { method, path, publicKeys, assertions } = JSON.parse(fixtureFile("assertions.json"));
const keyId = attestations.valid.keyId as string;
const textOf = (name: string) => Buffer.from(assertions[name].body, "base64").toString();

/** The request a phone would send with one of the fixture assertions, and what to change about it. */
function signedRequest(name = "first", change: { path?: string; method?: string; headers?: Record<string, string | null> } = {}) {
  const headers = new Headers({
    "x-bandwagon-attest-key": keyId,
    "x-bandwagon-attest-challenge": assertions[name].challenge,
    "x-bandwagon-attest-assertion": assertions[name].assertion,
  });
  for (const [header, value] of Object.entries(change.headers ?? {})) {
    if (value === null) headers.delete(header);
    else headers.set(header, value);
  }
  return new Request(`https://bandwagon.club${change.path ?? path}`, { method: change.method ?? method, headers });
}

/** Keeps one key in memory and lists every call, so a test can see what a refusal cost. */
function fakeStore(key: Partial<AttestKey> = {}) {
  const stored: AttestKey = { publicKey: new Uint8Array(Buffer.from(publicKeys.valid, "base64")), signCount: 0, environment: "production", revoked: false, ...key };
  const used = new Set<string>();
  const calls: string[] = [];
  const store: AssertionStore = {
    async findKey(id) {
      calls.push("findKey");
      return id === keyId ? { ...stored } : null;
    },
    async markChallengeUsed(challenge) {
      calls.push("markChallengeUsed");
      return !used.has(challenge) && Boolean(used.add(challenge));
    },
    async advanceCounter(_id, newCount) {
      calls.push("advanceCounter");
      if (newCount <= stored.signCount) return false;
      stored.signCount = newCount;
      return true;
    },
  };
  return { store, stored, used, calls };
}

/** Sets an enforcing server up, and returns what it logs. */
function enforce(t: TestContext, env: Record<string, string | undefined> = {}) {
  const logged: unknown[][] = [];
  t.mock.method(console, "warn", (...line: unknown[]) => { logged.push(line); });
  setEnv(t, { APP_ATTEST_MODE: "enforce", NODE_ENV: "production", NEXT_PUBLIC_ENVIRONMENT: undefined, AUTH_SECRET: authSecret, ...appId, ...env });
  return logged;
}

const refused = { ok: false, code: "not_allowed", message: "This copy of BandWagon can't be checked. Update the app and try again." };

test("enforcing without an app ID, every request is turned away as if closed", async (t) => {
  enforce(t, { APPLE_TEAM_ID: "" });
  const { store, calls } = fakeStore();
  assert.deepEqual(await checkAppIntegrity(signedRequest(), textOf("first"), store), notAvailable);
  assert.deepEqual(calls, []);
});

test("a signed request passes, and its challenge is used up before the counter moves", async (t) => {
  enforce(t);
  const { store, stored, calls } = fakeStore();
  assert.deepEqual(await checkAppIntegrity(signedRequest(), textOf("first"), store), { ok: true, attestKeyId: keyId });
  assert.deepEqual(calls, ["findKey", "markChallengeUsed", "advanceCounter"]);
  assert.equal(stored.signCount, 1);
  assert.deepEqual(await checkAppIntegrity(signedRequest("second"), textOf("second"), store), { ok: true, attestKeyId: keyId });
  assert.equal(stored.signCount, 2);
});

test("a request that can't be right is refused before anything is looked up", async (t) => {
  enforce(t);
  const { challenge, assertion } = assertions.first;
  const bad: Record<string, string | null>[] = [
    { "x-bandwagon-attest-key": null },
    { "x-bandwagon-attest-challenge": null },
    { "x-bandwagon-attest-assertion": null },
    { "x-bandwagon-attest-key": "" },
    { "x-bandwagon-attest-key": keyId.slice(0, -1) },
    { "x-bandwagon-attest-key": `${keyId}, ${keyId}` },
    { "x-bandwagon-attest-assertion": "not base64!" },
    { "x-bandwagon-attest-assertion": `${assertion}, ${assertion}` },
    { "x-bandwagon-attest-assertion": "A".repeat(4096) },
    { "x-bandwagon-attest-challenge": "made-up" },
    { "x-bandwagon-attest-challenge": `${challenge.slice(0, -1)}${challenge.endsWith("0") ? "1" : "0"}` },
  ];
  for (const headers of bad) {
    const { store, calls } = fakeStore();
    assert.deepEqual(await checkAppIntegrity(signedRequest("first", { headers }), textOf("first"), store), refused, JSON.stringify(headers));
    assert.deepEqual(calls, [], JSON.stringify(headers));
  }
});

test("an expired challenge is refused before anything is looked up", async (t) => {
  enforce(t);
  t.mock.timers.enable({ apis: ["Date"], now: 1_800_000_000_000 });
  const challenge = issueChallenge();
  const { store, calls } = fakeStore();
  const send = () => checkAppIntegrity(signedRequest("first", { headers: { "x-bandwagon-attest-challenge": challenge } }), textOf("first"), store);
  assert.deepEqual(await send(), refused);
  assert.deepEqual(calls, ["findKey"], "still current, so it gets as far as the signature");
  t.mock.timers.tick(5 * 60_000);
  assert.deepEqual(await send(), refused);
  assert.deepEqual(calls, ["findKey"]);
});

test("every other refusal gives the identical answer and leaves the challenge unused", async (t) => {
  enforce(t);
  const body = textOf("first");
  const attempts: [string, Request, string, Partial<AttestKey>][] = [
    ["an unknown key", signedRequest("first", { headers: { "x-bandwagon-attest-key": attestations.counterOne.keyId } }), body, {}],
    ["a revoked key", signedRequest(), body, { revoked: true }],
    ["a development key in production", signedRequest(), body, { environment: "development" }],
    ["another key's signature", signedRequest("development"), body, {}],
    ["another method", signedRequest("first", { method: "DELETE" }), body, {}],
    ["another path", signedRequest("first", { path: "/api/v1/auth/code/verify" }), body, {}],
    ["another body", signedRequest(), `${body} `, {}],
    ["another challenge we issued", signedRequest("first", { headers: { "x-bandwagon-attest-challenge": assertions.second.challenge } }), body, {}],
    ["base64 that isn't an assertion", signedRequest("first", { headers: { "x-bandwagon-attest-assertion": "AQID" } }), body, {}],
    ["a counter that was already reached", signedRequest(), body, { signCount: 1 }],
  ];
  for (const [name, request, text, key] of attempts) {
    const { store, used, stored, calls } = fakeStore(key);
    const { signCount } = stored;
    assert.deepEqual(await checkAppIntegrity(request, text, store), refused, name);
    assert.deepEqual(calls, ["findKey"], name);
    assert.equal(used.size, 0, name);
    assert.equal(stored.signCount, signCount, name);
  }
});

test("a used challenge is refused even with a fresh counter, and the counter stays put", async (t) => {
  enforce(t);
  const { store, stored, used } = fakeStore();
  used.add(assertions.first.challenge);
  assert.deepEqual(await checkAppIntegrity(signedRequest(), textOf("first"), store), refused);
  assert.equal(stored.signCount, 0);
});

test("a request that loses the race for the counter is refused", async (t) => {
  enforce(t);
  const { store } = fakeStore();
  assert.deepEqual(await checkAppIntegrity(signedRequest(), textOf("first"), { ...store, advanceCounter: async () => false }), refused);
});

test("the same request sent many times at once passes once", async (t) => {
  enforce(t);
  const { store } = fakeStore();
  const answers = await Promise.all(Array.from({ length: 5 }, () => checkAppIntegrity(signedRequest(), textOf("first"), store)));
  assert.equal(answers.filter((answer) => answer.ok).length, 1);
  assert.equal(answers.filter((answer) => !answer.ok && answer.message === refused.message).length, 4);
});

test("each refused signed request logs one reason code and nothing else", async (t) => {
  const logged = enforce(t);
  const other = attestations.counterOne.keyId;
  const refusals: [string, Request, Partial<AssertionStore>, Partial<AttestKey>][] = [
    ["unknown_key", signedRequest("first", { headers: { "x-bandwagon-attest-key": other } }), {}, {}],
    ["unknown_key", signedRequest(), {}, { revoked: true }],
    ["unknown_key", signedRequest(), {}, { environment: "development" }],
    ["bad_format", signedRequest("first", { headers: { "x-bandwagon-attest-assertion": "not base64!" } }), {}, {}],
    ["bad_format", signedRequest("first", { headers: { "x-bandwagon-attest-assertion": "AQID" } }), {}, {}],
    ["bad_challenge", signedRequest("first", { headers: { "x-bandwagon-attest-challenge": "made-up" } }), {}, {}],
    ["bad_challenge", signedRequest(), { markChallengeUsed: async () => false }, {}],
    ["bad_signature", signedRequest("first", { path: "/api/v1/auth/code/verify" }), {}, {}],
    ["counter_replayed", signedRequest(), {}, { signCount: 1 }],
    ["counter_replayed", signedRequest(), { advanceCounter: async () => false }, {}],
  ];
  for (const [reason, request, broken, key] of refusals) {
    logged.length = 0;
    assert.deepEqual(await checkAppIntegrity(request, textOf("first"), { ...fakeStore(key).store, ...broken }), refused, reason);
    assert.deepEqual(logged, [["App Attest refused a request", { reason }]]);
  }
});

test("a request that passes and one that was never signed log nothing", async (t) => {
  const logged = enforce(t);
  assert.equal((await checkAppIntegrity(signedRequest(), textOf("first"), fakeStore().store)).ok, true);
  assert.deepEqual(await checkAppIntegrity(signInRequest(), "{}", fakeStore().store), refused);
  assert.deepEqual(logged, []);
});

test("a development key passes where development keys are accepted", async (t) => {
  enforce(t, { NEXT_PUBLIC_ENVIRONMENT: "staging" });
  const { store } = fakeStore({ environment: "development" });
  assert.equal((await checkAppIntegrity(signedRequest(), textOf("first"), store)).ok, true);
});

test("a store that fails is an error, never a pass", async (t) => {
  enforce(t);
  const { store } = fakeStore();
  const down = async () => { throw new Error("store is down"); };
  for (const name of ["findKey", "markChallengeUsed", "advanceCounter"]) {
    await assert.rejects(checkAppIntegrity(signedRequest(), textOf("first"), { ...store, [name]: down }), /store is down/, name);
  }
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
