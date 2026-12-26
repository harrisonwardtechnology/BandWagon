import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { problemFromError, problemResponse } from "../src/lib/api-v1/policy.ts";
import {
  PasskeyError,
  appAuthenticationFlowKey,
  appRegistrationFlowKey,
  authenticationFlowKey,
  challengeMatchesRequest,
  registrationFlowKey,
  resolvePasskeyRelyingParty,
  resolvePlatformRelyingParty,
  type PasskeyHostConfig,
} from "../src/lib/passkey-policy.ts";

const production: PasskeyHostConfig = {
  platformHosts: ["bandwagon.club", "www.bandwagon.club"],
  tenantBase: "bandwagon.club",
  legacyPlatformHosts: ["bandwagon.harrisonward.net"],
  legacyTenantBases: ["harrisonward.org"],
  production: true,
};
const staging: PasskeyHostConfig = { ...production, platformHosts: ["staging.bandwagon.club"], tenantBase: "staging.bandwagon.club", legacyPlatformHosts: [], legacyTenantBases: [] };
const platform = { rpId: "bandwagon.club", origin: "https://bandwagon.club", hostname: "bandwagon.club", kind: "platform" };

test("the app's relying party is the product site's, for production and for staging", () => {
  assert.deepEqual(resolvePlatformRelyingParty("https://bandwagon.club", production), platform);
  assert.deepEqual(resolvePlatformRelyingParty("https://staging.bandwagon.club", staging), {
    rpId: "staging.bandwagon.club", origin: "https://staging.bandwagon.club", hostname: "staging.bandwagon.club", kind: "platform",
  });
});

test("the app's origin is always https and the RP ID, because that's what an iPhone signs", () => {
  assert.deepEqual(resolvePlatformRelyingParty("https://www.bandwagon.club/", production), platform);
  assert.equal(resolvePlatformRelyingParty("http://localhost:3000", { ...production, production: false })?.origin, "https://localhost");
});

test("an APP_URL the website wouldn't accept falls back to the primary platform host", () => {
  for (const appUrl of [undefined, "", "not a url", "https://evil.example", "https://bandwagon.harrisonward.net", "http://localhost:3000", "https://bandwagon.club:8443"]) {
    assert.deepEqual(resolvePlatformRelyingParty(appUrl, production), platform, String(appUrl));
  }
});

test("a passkey made on a community address belongs to the app's relying party, and one from a custom domain doesn't", () => {
  const app = resolvePlatformRelyingParty("https://bandwagon.club", production)!;
  assert.equal(resolvePasskeyRelyingParty("flomo.bandwagon.club", production, true)!.rpId, app.rpId);
  assert.notEqual(resolvePasskeyRelyingParty("flomogo.app", production, true)!.rpId, app.rpId);
});

test("app and website flows never share a key, even though their relying party matches", () => {
  const app = resolvePlatformRelyingParty("https://bandwagon.club", production)!;
  const site = resolvePasskeyRelyingParty("bandwagon.club", production, false)!;
  // Nothing in the stored challenge tells the two apart, so the key has to.
  assert.equal(challengeMatchesRequest({ challenge: "c", rpId: site.rpId, origin: site.origin }, app), true);
  const flowId = "a".repeat(43);
  const keys = [authenticationFlowKey(flowId), appAuthenticationFlowKey(flowId), registrationFlowKey(flowId), appRegistrationFlowKey("session", flowId), appRegistrationFlowKey("another", flowId)];
  assert.equal(new Set(keys).size, keys.length);
  // webauthn_challenges.flow_key holds at most 200 characters.
  assert.ok(appRegistrationFlowKey("0".repeat(36), "a".repeat(64)).length <= 200);
});

test("a passkey error keeps its status in v1", () => {
  const cases = [
    [new PasskeyError("Passkeys are temporarily unavailable", "unavailable", 503), "unavailable", 503],
    [new PasskeyError("For your security, sign in again before adding a passkey.", "recent_sign_in_required", 403), "not_allowed", 403],
    [new PasskeyError("Passkey not found", "not_found", 404), "not_found", 404],
    [new PasskeyError("This passkey is already set up.", "duplicate_passkey"), "bad_request", 400],
    // The website says 404. For the app there's nothing missing, it's just not open.
    [new PasskeyError("Passkeys are turned off", "disabled", 404), "unavailable", 503],
  ] as const;
  for (const [error, code, status] of cases) {
    const problem = problemFromError(error);
    assert.deepEqual(problem, { code, message: error.message, unexpected: false }, error.message);
    assert.equal(problemResponse(problem.code, problem.message).status, status);
  }
  const limited = problemFromError(new PasskeyError("Too many passkey attempts. Try again shortly.", "rate_limited", 429, 90));
  assert.deepEqual(limited, { code: "too_many_requests", message: "Too many passkey attempts. Try again shortly.", unexpected: false, retryAfterSeconds: 90 });
});

test("only a real v1 code in v1Code counts", () => {
  assert.equal(problemFromError(Object.assign(new Error("Closed for now"), { v1Code: "unavailable" })).code, "unavailable");
  for (const v1Code of ["made_up", "toString", "", 503, null]) {
    assert.equal(problemFromError(Object.assign(new Error("Closed for now"), { v1Code })).code, "bad_request", String(v1Code));
  }
  assert.equal(problemFromError(Object.assign(new TypeError("x is undefined"), { v1Code: "made_up" })).code, "server_problem");
});

test("both app passkey sign-in routes check the gate and the counters before anything else", () => {
  for (const [file, call] of [["options", "startPasskeySignInForApp("], ["verify", "finishPasskeySignInForApp("]]) {
    const source = fs.readFileSync(new URL(`../src/app/api/v1/auth/passkey/${file}/route.ts`, import.meta.url), "utf8");
    const gate = source.indexOf("await checkAppIntegrity(");
    const counters = source.indexOf("requireSignInCounters();");
    assert.ok(gate > 0 && gate < counters && counters < source.lastIndexOf(call), file);
  }
});
