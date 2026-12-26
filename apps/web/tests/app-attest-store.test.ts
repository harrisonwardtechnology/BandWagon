import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { problemFromError, V1Problem } from "../src/lib/api-v1/policy.ts";
import { redisOutage } from "../src/lib/api-v1/rate-limit.ts";
import { appAttestTrust, checkChallenge, issueChallenge, markChallengeUsed, registerKey } from "../src/lib/app-attest/store.ts";
import { APPLE_APP_ATTEST_ROOT_PEM } from "../src/lib/app-attest/apple-root.ts";
import { env } from "../src/lib/env.ts";
import { getRedis } from "../src/lib/redis.ts";

// What needs a real database or Redis is tested in e2e/api-v1.spec.ts.

function setSecret(t: TestContext, value = "unit-test-auth-secret-with-at-least-32-characters") {
  const previous = process.env.AUTH_SECRET;
  t.after(() => { if (previous === undefined) delete process.env.AUTH_SECRET; else process.env.AUTH_SECRET = previous; });
  process.env.AUTH_SECRET = value;
}

test("a new challenge checks out, and no two are alike", (t) => {
  setSecret(t);
  const challenges = Array.from({ length: 50 }, issueChallenge);
  assert.ok(challenges.every(checkChallenge));
  assert.equal(new Set(challenges).size, 50);
});

test("a challenge with any one character changed is refused", (t) => {
  setSecret(t);
  const challenge = issueChallenge();
  for (let i = 0; i < challenge.length; i++) {
    const changed = challenge.slice(0, i) + (challenge[i] === "a" ? "b" : "a") + challenge.slice(i + 1);
    assert.equal(checkChallenge(changed), false, `character ${i}`);
  }
});

test("a challenge that isn't spelled exactly as it was issued is refused", (t) => {
  setSecret(t);
  const challenge = issueChallenge();
  const [payload, signature] = challenge.split(".");
  for (const value of ["", ".", payload, signature, `${payload}.`, `${challenge}\n`, ` ${challenge}`, `${challenge}0`, challenge.slice(0, -1), `${payload}.${signature.toUpperCase()}x`, `${payload}=.${signature}`]) {
    assert.equal(checkChallenge(value), false, JSON.stringify(value));
  }
});

test("a challenge lasts five minutes", (t) => {
  setSecret(t);
  t.mock.timers.enable({ apis: ["Date"], now: 1_800_000_000_000 });
  const challenge = issueChallenge();
  t.mock.timers.tick(5 * 60_000 - 1);
  assert.equal(checkChallenge(challenge), true);
  t.mock.timers.tick(1);
  assert.equal(checkChallenge(challenge), false);
});

test("a challenge signed with another secret is refused", (t) => {
  setSecret(t);
  const challenge = issueChallenge();
  setSecret(t, "another-unit-test-auth-secret-of-32-characters");
  assert.equal(checkChallenge(challenge), false);
});

const appId = { APPLE_TEAM_ID: " ABCDE12345\n", IOS_BUNDLE_ID: "club.bandwagon.app" };

test("production trusts Apple's root only, and never a development key", () => {
  const expected = { roots: [APPLE_APP_ATTEST_ROOT_PEM], appId: "ABCDE12345.club.bandwagon.app", allowDevelopment: false };
  assert.deepEqual(appAttestTrust({ NODE_ENV: "production", ...appId }), expected);
  assert.deepEqual(appAttestTrust({ ...appId }), expected);
  for (const label of ["production", "Production "]) {
    assert.deepEqual(appAttestTrust({ NODE_ENV: "development", NEXT_PUBLIC_ENVIRONMENT: label, ...appId }), expected, label);
  }
});

test("staging and local servers accept development keys, whatever the gate mode", () => {
  for (const env of [{ NODE_ENV: "production", NEXT_PUBLIC_ENVIRONMENT: "staging" }, { NODE_ENV: "development" }, { NODE_ENV: "test" }]) {
    for (const mode of [undefined, "enforce", "off"]) {
      const trust = appAttestTrust({ ...env, APP_ATTEST_MODE: mode, ...appId });
      assert.equal(trust?.allowDevelopment, true, JSON.stringify(env));
      assert.deepEqual(trust?.roots, [APPLE_APP_ATTEST_ROOT_PEM]);
    }
  }
});

test("without a well formed app ID there is nothing to trust", () => {
  assert.equal(appAttestTrust({ NODE_ENV: "test" }), null);
  assert.equal(appAttestTrust({ NODE_ENV: "test", ...appId, APPLE_TEAM_ID: "abc" }), null);
});

/** Sets variables for one test. Undefined removes one. */
function setEnv(t: TestContext, values: Record<string, string | undefined>) {
  const target = process.env as Record<string, string | undefined>;
  for (const [name, next] of Object.entries(values)) {
    const previous = target[name];
    t.after(() => { if (previous === undefined) delete target[name]; else target[name] = previous; });
    if (next === undefined) delete target[name]; else target[name] = next;
  }
}

test("a registration refused before its attestation is read logs one reason code and nothing else", async (t) => {
  setSecret(t);
  const logged: unknown[][] = [];
  t.mock.method(console, "warn", (...line: unknown[]) => { logged.push(line); });
  const trust = appAttestTrust({ NODE_ENV: "test", ...appId });
  const register = (challenge: string, trusted = trust) => registerKey({ keyId: "a-key-id", attestation: new Uint8Array([1]), challenge }, trusted);
  for (const mode of [{ APP_ATTEST_MODE: "enforce", APPLE_TEAM_ID: "ABCDE12345", IOS_BUNDLE_ID: "club.bandwagon.app" }, { APP_ATTEST_MODE: "off", NODE_ENV: "test", NEXT_PUBLIC_ENVIRONMENT: undefined }]) {
    setEnv(t, mode);
    logged.length = 0;
    assert.equal(await register("made-up"), false);
    assert.equal(await register(issueChallenge(), null), false);
    assert.equal(await register(issueChallenge()), false);
    assert.deepEqual(logged, ["bad_challenge", "no_app_id", "bad_format"].map((reason) => ["App Attest refused a registration", { reason }]), mode.APP_ATTEST_MODE);
  }
  t.mock.timers.enable({ apis: ["Date"], now: 1_800_000_000_000 });
  const expired = issueChallenge();
  t.mock.timers.tick(5 * 60_000);
  logged.length = 0;
  assert.equal(await register(expired), false);
  assert.deepEqual(logged, [["App Attest refused a registration", { reason: "bad_challenge" }]]);
});

test("while Redis is down or hung, using a challenge answers unavailable and is reported once for each outage", async (t) => {
  setSecret(t);
  const previous = env.REDIS_URL;
  t.after(() => { env.REDIS_URL = previous; });
  env.REDIS_URL = "redis://127.0.0.1:1";
  const redis = getRedis()!;
  t.mock.method(redis, "connect", async () => {});
  const answers = { up: async () => "OK", down: async () => { throw new Error("connect ECONNREFUSED"); }, hung: () => new Promise(() => {}) };
  let now: keyof typeof answers = "up";
  t.mock.method(redis, "set", () => answers[now]());
  redisOutage.answered();
  t.after(() => redisOutage.answered());
  const logged: unknown[][] = [];
  t.mock.method(console, "warn", (...line: unknown[]) => { logged.push(line); });

  const use = async () => {
    const error = await markChallengeUsed(issueChallenge()).then(() => null, (thrown: unknown) => thrown);
    assert.ok(error instanceof V1Problem, String(error));
    const { code, message, unexpected } = problemFromError(error);
    assert.deepEqual({ code, message }, { code: "unavailable", message: "Sign-in isn't available right now. Try again in a few minutes." });
    return unexpected; // The handler reports only these.
  };
  for (const failure of ["down", "hung"] as const) {
    now = failure;
    const reported = [];
    for (let i = 0; i < 6; i++) reported.push(await use());
    assert.deepEqual(reported, [false, false, true, false, false, false], failure);
    // The two before the report leave a line each, with nothing about who asked.
    assert.deepEqual(logged.splice(0), Array(2).fill(["Redis failed for app sign-in", { reason: "used_challenge" }]), failure);
    now = "up";
    assert.equal(await markChallengeUsed(issueChallenge()), true);
    assert.deepEqual(logged, []);
  }
});
