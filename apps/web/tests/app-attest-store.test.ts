import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { appAttestTrust, checkChallenge, issueChallenge } from "../src/lib/app-attest/store.ts";
import { APPLE_APP_ATTEST_ROOT_PEM } from "../src/lib/app-attest/apple-root.ts";

// markChallengeUsed and registerKey need a database and Redis, so e2e/api-v1.spec.ts tests them.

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
