# BandWagon - iOS Phase 2A: Open the Gate Safely Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Everything the server needs before app sign-in can be switched on: a real App Attest check, tighter sign-in limits, passkey sign-in for the app, account routes, and a way to sign a lost phone out from the website.

**Architecture:** All server work, inside `apps/web`, on top of Phase 1's `/api/v1`. The integrity gate grows from "always closed" to three modes: `closed` (the default), `enforce` (the real App Attest check) and `off` (never in production). Each app install registers one hardware-backed key with Apple's attestation, then signs every sign-in request with it. Limits hang off that key and off the address, never the network.

**Tech Stack:** Next.js 15 route handlers, TypeScript, PostgreSQL, Redis, zod, `@simplewebauthn/server` 13 helpers (CBOR, authenticator data, certificate path), `node:crypto`. No new runtime dependency.

**Spec:** [docs/superpowers/specs/2026-12-25-bandwagon-ios-design.md](../specs/2026-12-25-bandwagon-ios-design.md). The checklist this plan closes: [docs/API-V1.md](../../API-V1.md), "Before App Sign-In Opens".

**Companion plan:** [Phase 2B: App Shell](2026-12-25-bandwagon-ios-phase-2b-app-shell.md) builds the iPhone screens against the routes defined here.

## Global Constraints

- Every Phase 1 constraint still binds: bearer only, app and website sessions kept apart, community header, one problem shape, private headers, per-account limits, no network-address limits, audit rows, migrations numbered from `064` in `BEGIN; ... COMMIT;` with `IF NOT EXISTS`.
- Gate modes are exactly `closed`, `enforce`, `off`. Blank or anything unrecognized means `closed`. `off` never opens on a production-labelled deployment. `enforce` is the only way app sign-in opens in production, and it must be set on purpose.
- With the gate `closed`, the sign-in routes do no database work, send nothing and create nothing, exactly as today.
- The App Attest verifier takes its trusted root certificates as a parameter. Production passes Apple's App Attest root only. Tests pass a test root. No code path accepts an attestation without a chain to a passed-in root.
- Apple values: app ID is `<APPLE_TEAM_ID>.<IOS_BUNDLE_ID>`; the attestation `aaguid` is `appattest` followed by seven zero bytes for production and `appattestdevelop` for development; a new key's counter is 0; the nonce is in certificate extension `1.2.840.113635.100.8.2`.
- An assertion is single use: its challenge is consumed, and the key's counter must be greater than the stored one.
- No sign-up through the app. A code that would create a brand-new account is refused on v1 with the same answer as any refused code. A managed student's first sign-in is allowed.
- The website's sign-in behavior does not change, except that its code counters stop counting app requests.
- Nothing personal in logs, audit metadata or error reports: no address, no code, no token, no device name.
- `npm test`, `npm run typecheck`, `npm run db:check-sql`, `npm run db:verify` and the `api-v1` route spec (gate `off` and gate `closed`) pass after every task.
- Docs use Title Case headings, plain English and no em dashes. Each task updates `CHANGELOG.md`, `docs/API-V1.md` and the OpenAPI route table.

## Review Focus

1. An assertion replayed (same challenge, same counter), or a challenge used twice, or signed over a different method, path or body than the request that carries it: refused. (Task 3)
2. An attestation whose chain ends at any root other than the one passed in, or whose app ID is another app's: refused, even when everything else is valid. (Task 2)
3. Wrong codes spread across many challenges for one address, from many app installs: the per-address cap still stops them, and the person can still sign in on the website. (Task 4)
4. A phone removed from the website while it is mid-request: that request or the next one answers `not_signed_in`, never a 500. (Task 7)
5. `APP_ATTEST_MODE=enforce` set while `APPLE_TEAM_ID` is blank or the App Attest root is missing: the gate stays closed and the readiness check fails, rather than accepting everything. (Task 1)

---

### Task 1: Three Gate Modes

**Files:**
- Modify: `apps/web/src/lib/app-integrity.ts`, `apps/web/tests/app-integrity.test.ts`
- Modify: `apps/web/scripts/check-production-readiness.mjs`, `apps/web/tests/production-readiness.test.ts`
- Modify: `docs/COOLIFY.md`, `docs/API-V1.md`

**Interfaces:**
- Produces:
  - `type IntegrityMode = "closed" | "enforce" | "off"`
  - `integrityMode(env): IntegrityMode` (blank, unknown, or `off` on a production label gives `closed`; `enforce` gives `enforce` only when `APPLE_TEAM_ID` and `IOS_BUNDLE_ID` are well formed, otherwise `closed`)
  - `type IntegrityResult = { ok: true; attestKeyId: string | null } | { ok: false; code: "unavailable" | "not_allowed"; message: string }`
  - `checkAppIntegrity(request: Request, bodyText: string): Promise<IntegrityResult>`. In `closed`: `unavailable`, "BandWagon for iPhone isn't available yet." In `off`: `{ ok: true, attestKeyId: null }`. In `enforce`: calls `verifyRequestAssertion` from Task 3 (until Task 3 lands, answers `unavailable`).

- [ ] **Step 1: Write the failing tests**

```ts
test("blank and unknown values are closed, and enforce needs a well formed app ID", () => {
  assert.equal(integrityMode({}), "closed");
  assert.equal(integrityMode({ APP_ATTEST_MODE: "on" }), "closed");
  assert.equal(integrityMode({ APP_ATTEST_MODE: "enforce", NODE_ENV: "production" }), "closed");
  assert.equal(integrityMode({ APP_ATTEST_MODE: "enforce", NODE_ENV: "production", APPLE_TEAM_ID: "ABCDE12345", IOS_BUNDLE_ID: "club.bandwagon.app" }), "enforce");
  assert.equal(integrityMode({ APP_ATTEST_MODE: "enforce", APPLE_TEAM_ID: "abc", IOS_BUNDLE_ID: "club.bandwagon.app" }), "closed");
});

test("off still never opens on a production label", () => {
  assert.equal(integrityMode({ APP_ATTEST_MODE: "off", NODE_ENV: "production" }), "closed");
  assert.equal(integrityMode({ APP_ATTEST_MODE: "off", NODE_ENV: "production", NEXT_PUBLIC_ENVIRONMENT: "staging" }), "off");
  assert.equal(integrityMode({ APP_ATTEST_MODE: "off", NODE_ENV: "development", NEXT_PUBLIC_ENVIRONMENT: " Production" }), "closed");
});
```

Readiness test: `APP_ATTEST_MODE=enforce` with a blank `APPLE_TEAM_ID` fails; with both set it passes.

- [ ] **Step 2: Run and watch them fail.** `node --test --experimental-strip-types tests/app-integrity.test.ts`
- [ ] **Step 3: Implement.** Update the existing tests that expected `"enforce"` as the default to expect `"closed"`.
- [ ] **Step 4: Run all suites and both route spec modes. Expected: PASS, and the closed-gate route tests are unchanged.**
- [ ] **Step 5: Commit.** `feat(web): give the app integrity gate closed, enforce and off modes`

---

### Task 2: App Attest Attestation Check

**Files:**
- Create: `apps/web/database/migrations/064_app_attest_keys.sql`
- Create: `apps/web/src/lib/app-attest/verify.ts` (pure: no database, no environment reads)
- Create: `apps/web/src/lib/app-attest/apple-root.ts` (Apple's App Attest root certificate, PEM, with its SHA-256 fingerprint in a comment)
- Create: `apps/web/src/lib/app-attest/store.ts` (challenges and keys)
- Create: `apps/web/src/app/api/v1/attest/challenge/route.ts`, `apps/web/src/app/api/v1/attest/register/route.ts`
- Create: `apps/web/scripts/make-app-attest-fixtures.mjs` and `apps/web/tests/fixtures/app-attest/*` (generated once with the `openssl` command line tool and committed)
- Create: `apps/web/tests/app-attest-verify.test.ts`; Modify: `apps/web/e2e/api-v1.spec.ts`, `apps/web/scripts/verify-schema.mjs`

**Interfaces:**
- Produces:
  - Table `app_attest_keys(key_id text primary key, public_key bytea not null, sign_count bigint not null default 0, environment text not null check (environment in ('production','development')), created_at, last_used_at, revoked_at)`
  - `verifyAttestation(input: { keyId: string; attestation: Uint8Array; challenge: string }, trust: { roots: string[]; appId: string; allowDevelopment: boolean }): Promise<{ publicKey: Uint8Array; environment: "production" | "development" }>`; throws `AttestError` with a `reason` from a fixed list (`bad_format`, `untrusted_chain`, `wrong_nonce`, `wrong_app`, `wrong_key`, `counter_not_zero`, `wrong_environment`)
  - `issueChallenge(): string`: 16 random bytes plus an expiry 5 minutes out, signed with the keyed hash the session code already uses (label `attest-challenge:`). Nothing is stored when one is issued, so asking for challenges in bulk costs the server no storage.
  - `checkChallenge(challenge: string): boolean` (signature and expiry) and `markChallengeUsed(challenge: string): Promise<boolean>` (false when already used; called only after the attestation or assertion has verified; kept until the expiry, in Redis when configured and in the database otherwise)
  - `POST /api/v1/attest/challenge` (no sign-in, gate must not be `closed`) answers `{ challenge }`
  - `POST /api/v1/attest/register` body `{ keyId, attestation, challenge }` (base64) answers `{ ok: true }` or `not_allowed`, "This copy of BandWagon can't be checked. Update the app and try again."

- [ ] **Step 1: Write the fixture generator.** It builds a test root, an intermediate and a leaf whose extension `1.2.840.113635.100.8.2` holds the nonce, then writes a valid attestation object (CBOR, `fmt: "apple-appattest"`) and the variants the tests need. Commit the outputs so tests never need `openssl`.

- [ ] **Step 2: Write the failing tests**

```ts
const trust = { roots: [testRootPem], appId: "ABCDE12345.club.bandwagon.app", allowDevelopment: false };

test("a valid attestation yields the public key", async () => {
  const out = await verifyAttestation(valid, trust);
  assert.equal(out.environment, "production");
  assert.equal(out.publicKey.length, 65);
});

for (const [name, input, trustOverride, reason] of [
  ["a chain to a different root", valid, { roots: [otherRootPem] }, "untrusted_chain"],
  ["no roots passed in", valid, { roots: [] }, "untrusted_chain"],
  ["another app's ID", valid, { appId: "ABCDE12345.com.example.other" }, "wrong_app"],
  ["a challenge that was not the one attested", { ...valid, challenge: "other" }, {}, "wrong_nonce"],
  ["a key ID that does not match the certificate key", { ...valid, keyId: otherKeyId }, {}, "wrong_key"],
  ["a counter above zero", counterOne, {}, "counter_not_zero"],
  ["a development attestation in production", development, {}, "wrong_environment"],
  ["garbage bytes", { ...valid, attestation: new Uint8Array([1, 2, 3]) }, {}, "bad_format"],
] as const) {
  test(`refuses ${name}`, async () => {
    await assert.rejects(verifyAttestation(input, { ...trust, ...trustOverride }), (e: any) => e.reason === reason);
  });
}

test("the committed Apple root is the real one", () => {
  assert.equal(sha256Fingerprint(APPLE_APP_ATTEST_ROOT_PEM), EXPECTED_APPLE_ROOT_SHA256);
});
```

`EXPECTED_APPLE_ROOT_SHA256` is copied by a person from Apple's certificate authority page when the file is added, and the commit message says where it came from.

- [ ] **Step 3: Run and watch them fail.**
- [ ] **Step 4: Implement `verify.ts`** following Apple's "Validating apps that connect to your server", steps 1 to 9, using `decodeAttestationObject`, `parseAuthenticatorData`, `validateCertificatePath` and `convertCOSEtoPKCS` from `@simplewebauthn/server/helpers` and `X509Certificate` from `node:crypto`.
- [ ] **Step 5: Write the migration, `store.ts` and both routes.** Unit: a challenge with one character changed fails `checkChallenge`; an expired one fails; `markChallengeUsed` is true once and false after. Route tests with the gate `off`: 200 challenge requests in a row leave no rows and no Redis keys behind; `register` with a made-up attestation answers `not_allowed`; with the gate `closed` both routes answer `unavailable` and write nothing.
- [ ] **Step 6: Run all suites. Commit.** `feat(web): verify App Attest attestations and register app keys`

---

### Task 3: Signed Sign-In Requests

**Files:**
- Modify: `apps/web/src/lib/app-attest/verify.ts`, `apps/web/src/lib/app-attest/store.ts`, `apps/web/src/lib/app-integrity.ts`
- Modify: `apps/web/src/app/api/v1/auth/code/request/route.ts`, `apps/web/src/app/api/v1/auth/code/verify/route.ts`
- Modify: `apps/web/tests/app-attest-verify.test.ts`, `apps/web/tests/app-integrity.test.ts`

**Interfaces:**
- Consumes: Task 2's key table and challenges.
- Produces:
  - Request headers `X-BandWagon-Attest-Key` (key ID), `X-BandWagon-Attest-Challenge`, `X-BandWagon-Attest-Assertion` (base64)
  - `signedPayload(method: string, path: string, bodyText: string, challenge: string): string` = `METHOD + "\n" + path + "\n" + base64url(sha256(bodyText)) + "\n" + challenge`
  - `verifyAssertion(input: { assertion: Uint8Array; payload: string; publicKey: Uint8Array; storedCount: number }, appId: string): { newCount: number }`; throws `AttestError` (`bad_format`, `bad_signature`, `wrong_app`, `counter_replayed`)
  - `verifyRequestAssertion(request: Request, bodyText: string): Promise<IntegrityResult>`: checks the challenge, loads the key (not revoked), verifies, marks the challenge used, then stores the new counter with `update ... where sign_count < $new` so two racing requests cannot both pass

- [ ] **Step 1: Write the failing tests** (fixtures sign with the test key from Task 2)

```ts
test("a valid assertion passes and moves the counter", () => {
  assert.deepEqual(verifyAssertion({ assertion, payload, publicKey, storedCount: 0 }, appId), { newCount: 1 });
});
test("the same assertion again is a replay", () => {
  assert.throws(() => verifyAssertion({ assertion, payload, publicKey, storedCount: 1 }, appId), (e: any) => e.reason === "counter_replayed");
});
test("a different method, path, body or challenge breaks the signature", () => {
  for (const other of [signedPayload("GET", path, body, challenge), signedPayload("POST", "/api/v1/session", body, challenge), signedPayload("POST", path, body + " ", challenge), signedPayload("POST", path, body, "x")]) {
    assert.throws(() => verifyAssertion({ assertion, payload: other, publicKey, storedCount: 0 }, appId), (e: any) => e.reason === "bad_signature");
  }
});
```

Integrity tests in `enforce` mode with a fake store: missing headers, an unknown key, a revoked key and a used challenge each answer `not_allowed` with the same message; a good request answers `{ ok: true, attestKeyId }`.

- [ ] **Step 2: Run and watch them fail.**
- [ ] **Step 3: Implement.** Both code routes pass the raw body text to `checkAppIntegrity` and keep the gate as their first statement.
- [ ] **Step 4: Run all suites and both route spec modes. Commit.** `feat(web): require a signed request for app sign-in when the gate enforces`

---

### Task 4: Sign-In Limits That Hold

**Files:**
- Create: `apps/web/database/migrations/065_otp_channel_and_failures.sql`
- Modify: `apps/web/src/lib/auth-service.ts`, `apps/web/src/lib/auth-policy.ts`, `apps/web/tests/auth-policy.test.ts`
- Create: `apps/web/src/lib/api-v1/sign-in-limits.ts`, `apps/web/tests/sign-in-limits.test.ts`
- Modify: both code routes, `apps/web/e2e/api-v1.spec.ts`

**Interfaces:**
- Produces:
  - `auth_otp_challenges.channel text not null default 'web' check (channel in ('web','app'))`; `requestOtp` and `verifyOtp` take `channel`, and each channel's code counters count only its own rows
  - Per address, app channel: at most 10 wrong codes in 24 hours across all challenges; after that every verify for that address gets the single refused answer until the window passes
  - Per app key: at most 10 code requests an hour and 30 a day; at most 10 wrong codes a day
  - Whole service: `APP_SIGNIN_DAILY_CAP` (default 2000) code requests a day through the app
  - `checkSignInLimit(kind: "code_request" | "wrong_code", ids: { attestKeyId: string | null; identifierLookup: string }): Promise<{ allowed: boolean; retryAfterSeconds: number }>`
  - Refused codes take at least 600 ms to answer; a failure after `verifyOtp` commits revokes the new session and device before rethrowing; a `sign_up` challenge is refused on v1 and `managed_student_claim` is allowed

- [ ] **Step 1: Write the failing tests.** Unit: counters by channel (5 app requests do not block a 1st website request for the same address, and the reverse); the 11th wrong code in 24 hours is refused even with a correct code; the key caps; the daily cap. Route (gate `off`): a `sign_up` challenge seeded directly is refused with "That code didn't work"; a refused code takes 600 ms or more; a forced failure after sign-in leaves no live session or device.
- [ ] **Step 2: Run and watch them fail.**
- [ ] **Step 3: Implement.** Counters live in the database for addresses and in Redis for keys and the daily total (fail closed for the daily total when Redis is configured but down: the answer is `unavailable`).
- [ ] **Step 4: Run all suites. Confirm by test that website responses for too many codes are byte-for-byte unchanged. Commit.** `feat(web): cap wrong codes per address and requests per app install`

---

### Task 5: Passkey Sign-In for the App

**Files:**
- Modify: `apps/web/src/lib/passkeys.ts` (add app variants; the website functions do not change)
- Create: `apps/web/src/app/api/v1/auth/passkey/options/route.ts`, `.../verify/route.ts`
- Create: `apps/web/src/app/api/v1/passkeys/options/route.ts`, `.../verify/route.ts` (add a passkey while signed in)
- Modify: `apps/web/src/lib/api-v1/policy.ts` (typed errors keep their status), schemas, OpenAPI, route spec, `docs/PASSKEYS.md`

**Interfaces:**
- Produces:
  - `platformRelyingParty(): PasskeyRelyingParty` (the product site's relying party; origin `https://<rpId>`; no `Origin` header needed, since an iPhone app sends none)
  - `startPasskeySignInForApp(): Promise<{ options; flowId }>` and `finishPasskeySignInForApp(input: { flowId: unknown; response: unknown; client: AppClient }): Promise<...>`, sharing the website's verification and `completeSignIn`
  - `POST /api/v1/auth/passkey/options` answers `{ flowId, options }`; `POST /api/v1/auth/passkey/verify` body `{ flowId, response, device }` answers the same shape as code verify. Both call the gate first, and options are limited to 20 an hour per app key, never per network address.
  - `startPasskeyRegistrationForApp(identity: SessionIdentity)` and `finishPasskeyRegistrationForApp(identity: SessionIdentity, input: { flowId: unknown; response: unknown })`, sharing the website's registration checks
  - `POST /api/v1/passkeys/options` and `/verify` (signed in) register a passkey for the platform relying party through those two functions
  - `problemFromError` maps an error carrying a v1 code in a `v1Code` field to that code

- [ ] **Step 1: Write the failing tests.** Unit: `platformRelyingParty` for `bandwagon.club` and for `staging.bandwagon.club`; a passkey made on a community address (`{community}.bandwagon.club`) is accepted by the app flow, since both use the same relying party; a `PasskeyError` marked unavailable answers 503. Route (gate `off`): options return a flow ID and a challenge; verify with a made-up response answers `not_signed_in` with "That passkey didn't work."; a flow ID works once; with the gate `closed` both answer `unavailable` and store no challenge.
- [ ] **Step 2: Run and watch them fail.**
- [ ] **Step 3: Implement.** The website's `startPasskeySignIn` and `finishPasskeySignIn` keep their code paths; shared logic is extracted, not copied.
- [ ] **Step 4: Run all suites, including the existing passkey tests unchanged. Commit.** `feat(web): add passkey sign-in and passkey setup to v1`

---

### Task 6: Account Routes

**Files:**
- Create: `apps/web/src/app/api/v1/account/route.ts`, `.../account/export/route.ts`, `.../account/deletion/route.ts`, `.../account/deletion/[id]/route.ts`
- Modify: schemas, OpenAPI, route spec

**Interfaces:**
- Consumes: `privacyStatus`, `buildMyDataExport`, `getAccountDeletionBlockers`, `requestAccountDeletion`, `cancelAccountDeletion` from `src/lib/privacy.ts`, unchanged.
- Produces: `GET /api/v1/account` (status and what blocks deletion), `GET /api/v1/account/export`, `POST /api/v1/account/deletion` body `{ confirmation }`, `DELETE /api/v1/account/deletion/{id}`. All `auth: "session", organization: false`. The export route is limited to 5 an hour per account.

- [ ] **Step 1: Write the failing route tests.** The export holds only the caller's data and includes their phones; a deletion request whose confirmation fails `isAccountDeletionConfirmation` answers `bad_request`; a blocked deletion names the blockers; another account's request ID answers the same `not_found` as a made-up one; the sixth export in an hour answers 429.
- [ ] **Step 2: Run and watch them fail. Step 3: Implement. Step 4: Run all suites. Commit.** `feat(web): add v1 account status, export and deletion`

---

### Task 7: Phones on the Website

**Files:**
- Create: `apps/web/src/app/api/auth/devices/route.ts`, `apps/web/src/app/api/auth/devices/[id]/route.ts` (website cookie routes)
- Modify: `apps/web/src/app/app/settings/security/page.tsx`, `apps/web/src/lib/api-v1/devices.ts`, `apps/web/src/lib/auth-service.ts`
- Modify: `apps/web/src/lib/whats-new.ts`, `docs/USER-GUIDE.md`, the demo walkthrough if the Security page appears in it
- Modify: route spec, plus a browser spec for the Security page section

**Interfaces:**
- Produces:
  - `listDevices(identity)` adds `signedIn: boolean` (true when the phone has a live session); v1's device list returns it too
  - Website routes `GET /api/auth/devices` and `DELETE /api/auth/devices/{id}`, cookie sign-in, same rules and audit row as v1
  - A "Your Phones" section on the Security page: name, last used, a Remove button with a confirm step; an empty state that says "No Phones Are Signed In"
  - App sign-out and device removal take locks in the same order (session rows first), and app sign-out writes its audit row in the same transaction

- [ ] **Step 1: Write the failing tests.** Route: a website session lists the account's phones and removes one; the removed phone's next v1 call answers 401; another account's phone answers 404; a removal and a sign-out fired together both finish without a 500. Browser: the section renders, the Remove button is at least 44 points tall, and the list is read correctly by role.
- [ ] **Step 2: Run and watch them fail. Step 3: Implement. Step 4: Run all suites. Commit.** `feat(web): show and remove signed-in phones on the Security page`

---

### Task 8: Sturdier Edges

**Files:**
- Create: `apps/web/src/app/api/v1/[...rest]/route.ts`, `apps/web/src/app/api/v1/client-errors/route.ts`
- Modify: `apps/web/src/lib/api-v1/rate-limit.ts`, `handler.ts`, `openapi.ts`, `schemas.ts`, `apps/web/src/lib/auth-service.ts`
- Modify: `apps/web/tests/api-v1-openapi.test.ts`, route spec

**Interfaces:**
- Produces:
  - Unknown v1 paths answer `not_found` and wrong methods answer `bad_request`, both in the v1 shape with private headers
  - The Redis limit check gives up after 150 ms, opens a circuit for 30 seconds after 3 failures in a row, and reports one outage per circuit opening
  - Background code delivery failures are reported with the challenge ID and channel only; a route test shows an undelivered code is closed
  - `POST /api/v1/client-errors` body `{ message, stack?, screen?, appVersion }` (8 KB cap, scrubbed the way `/api/client-errors` scrubs, 20 an hour per app key or per account) forwards to GlitchTip and stores nothing
  - OpenAPI: `challengeId` and `{id}` marked as UUIDs, an `operationId` on every operation, `retry-after` declared on 429
  - Error reports group by route template, not the concrete path

- [ ] **Step 1: Write the failing tests** for each bullet. The wrapper guard test must still pass with the catch-all route in place.
- [ ] **Step 2: Run and watch them fail. Step 3: Implement. Step 4: Run all suites. Commit.** `feat(web): finish the v1 edges before app sign-in opens`

---

## Done When

- Every box under "Before App Sign-In Opens" in `docs/API-V1.md` is ticked, except "proven on a real iPhone", which Phase 2B's test run closes.
- On staging with `APP_ATTEST_MODE=enforce`, a script without a real iPhone cannot get a code. With `off`, a script can sign in, list phones, export data and remove a phone.
- Production stays `closed` until Harrison sets `enforce`.

## Not in This Plan

- The iPhone screens: Phase 2B.
- Apple push: Phase 4. Ride actions: Phase 3.
- A full Expo upload filter (`.easignore`): Phase 2B, where it can be checked on a signed-in PC.
