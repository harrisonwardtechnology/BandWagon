# BandWagon - iOS Phase 1: API Foundation Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A versioned `/api/v1` the iPhone app can sign in to and read a family's rides from, with tests proving one community can never read another.

**Architecture:** `/api/v1` is a thin layer inside `apps/web`. Every route goes through one wrapper that reads a bearer token, loads the same `SessionIdentity` the site uses, checks the community named in a request header, and calls the existing `src/lib` functions. App sessions live in the existing `auth_sessions` table, marked by a new `client_kind` column and tied to a new `app_devices` row. The website's cookie path is untouched.

**Tech Stack:** Next.js 15 route handlers, TypeScript, PostgreSQL (`pg`), Redis (`ioredis` through `src/lib/redis.ts`), zod, `node --test` for unit tests, Playwright request tests for routes.

**Spec:** [docs/superpowers/specs/2026-12-25-bandwagon-ios-design.md](../specs/2026-12-25-bandwagon-ios-design.md)

## Global Constraints

- The server stays the only place safety and privacy rules live. v1 routes call existing `src/lib` functions. No rule is written twice.
- v1 accepts `Authorization: Bearer <token>` only. It never reads the `bw_session` or `bw_support` cookies.
- A bearer token only works for sessions with `client_kind` of `ios` or `android`. The cookie path only works for `client_kind = 'web'`.
- Session tokens are random, stored hashed with the existing `sessionTokenHash`. Never a JWT.
- The community comes from the header `X-BandWagon-Organization` (a UUID). The server confirms active membership before anything else.
- One answer shape for every problem: `{ "error": { "code": string, "message": string } }`. Codes: `bad_request` 400, `not_signed_in` 401, `not_allowed` 403, `not_found` 404, `too_many_requests` 429, `unavailable` 503, `server_problem` 500.
- Messages follow the Apple style rules: friendly, contractions, never the words "error message".
- Every v1 response carries `cache-control: no-store, private` and `x-robots-tag: noindex, nofollow`.
- Limits are per account, never per network address.
- Every sign-in, sign-out and device removal writes an audit row.
- Migrations use `BEGIN; ... COMMIT;` and `IF NOT EXISTS`, numbered from `063`.
- `npm test`, `npm run typecheck`, `npm run db:check-sql` and `npm run db:verify` pass after every task.
- Work on a branch. Merge through a pull request. Add `CHANGELOG.md` lines for each task.

## Review Focus

1. A website session token sent as a bearer token, or an app token sent as the `bw_session` cookie: refused both ways with `not_signed_in`. (Tasks 1 and 4)
2. `X-BandWagon-Organization` naming a real community the person isn't in, compared with a made-up UUID: the two answers are byte-for-byte the same `not_allowed`. (Task 2)
3. A managed student whose guardian consent is withdrawn after sign-in: the very next v1 call answers `not_signed_in`. (Task 4)
4. A `bw_support` cookie sent along with a valid bearer token: ignored. v1 never returns another person's data through Support Mode. (Task 2)
5. Broken `Authorization` headers (empty, `Bearer` with nothing after it, `bearer` in lowercase, a 5,000 character token, two tokens): `not_signed_in`, never a 500. (Task 2)

---

### Task 1: App Sessions and Devices in the Database

**Files:**
- Create: `apps/web/database/migrations/063_app_devices.sql`
- Modify: `apps/web/src/lib/auth.ts` (extract the token lookup)
- Modify: `apps/web/src/lib/auth-service.ts` (`createSession`, `completeSignIn`, `verifyOtp` take an optional client)
- Create: `apps/web/src/lib/session-client-policy.ts`
- Create: `apps/web/tests/session-client-policy.test.ts`
- Modify: `apps/web/scripts/verify-schema.mjs` (add `app_devices` to `requiredTables`, check `auth_sessions.client_kind`)

**Interfaces:**
- Produces:
  - `type ClientKind = "web" | "ios" | "android"`
  - `type AppClient = { kind: "ios" | "android"; deviceLabel: string; appVersion: string | null }`
  - `cleanDeviceLabel(value: unknown): string` and `cleanAppVersion(value: unknown): string | null` in `session-client-policy.ts`
  - `identityForSessionToken(token: string, allowed: ClientKind[]): Promise<SessionIdentity | null>` in `auth.ts`
  - `completeSignIn(client, input)` gains `client?: AppClient` and its result gains `deviceId: string | null`
  - `verifyOtp(input)` gains `client?: AppClient`
  - Table `app_devices(id uuid, user_account_id uuid, platform text, label text, app_version text, created_at, last_seen_at, revoked_at)`
  - Columns `auth_sessions.client_kind text not null default 'web'` and `auth_sessions.device_id uuid references app_devices(id)`

- [ ] **Step 1: Write the failing unit tests**

```ts
import assert from "node:assert/strict";
import test from "node:test";
import { cleanAppVersion, cleanDeviceLabel } from "../src/lib/session-client-policy.ts";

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
```

- [ ] **Step 2: Run and watch them fail**

Run: `cd apps/web && node --test --experimental-strip-types tests/session-client-policy.test.ts`
Expected: FAIL, module not found.

- [ ] **Step 3: Implement `session-client-policy.ts`**

Version pattern: `/^\d+(\.\d+){0,3}( \(\d+\))?$/`, at most 32 characters.

- [ ] **Step 4: Write migration `063_app_devices.sql`**

Creates `app_devices` (`platform` checked against `'ios','android'`; index on `user_account_id` where `revoked_at is null`). Adds `client_kind` to `auth_sessions` with `CHECK (client_kind IN ('web','ios','android'))`, adds `device_id` with `ON DELETE CASCADE`, and adds `CHECK ((client_kind = 'web') = (device_id IS NULL))` so an app session always has a device and a web session never does.

- [ ] **Step 5: Extract `identityForSessionToken` in `auth.ts`**

Move the query out of `getBaseSessionIdentity` unchanged, add `and s.client_kind = any($3)`, and for app sessions also require `not exists (select 1 from app_devices d where d.id = s.device_id and d.revoked_at is not null)`. `getBaseSessionIdentity` becomes: read the cookie, call `identityForSessionToken(token, ["web"])`.

- [ ] **Step 6: Thread `client?: AppClient` through `createSession`, `completeSignIn` and `verifyOtp`**

With a client: insert the `app_devices` row first in the same transaction, then the session with its `client_kind` and `device_id`. Add `clientKind` to the `auth_events` metadata. Without a client the behavior is byte-for-byte what it is today.

- [ ] **Step 7: Update `verify-schema.mjs`, then run everything**

Run: `npm run db:migrate && npm run db:verify && npm run db:check-sql && npm test && npm run typecheck && npm run test:e2e`
Expected: PASS. The existing end-to-end ride workflow still passes, which proves the cookie path did not change.

- [ ] **Step 8: Commit**

```bash
git add apps/web/database/migrations/063_app_devices.sql apps/web/src/lib/auth.ts apps/web/src/lib/auth-service.ts apps/web/src/lib/session-client-policy.ts apps/web/tests/session-client-policy.test.ts apps/web/scripts/verify-schema.mjs CHANGELOG.md
git commit -m "feat(web): add app sessions and devices to the session model"
```

---

### Task 2: The v1 Wrapper

**Files:**
- Create: `apps/web/src/lib/api-v1/policy.ts` (pure rules)
- Create: `apps/web/src/lib/api-v1/handler.ts` (the wrapper)
- Create: `apps/web/src/lib/api-v1/rate-limit.ts`
- Create: `apps/web/src/app/api/v1/ping/route.ts`
- Create: `apps/web/tests/api-v1-policy.test.ts`
- Create: `apps/web/e2e/api-v1.spec.ts`

**Interfaces:**
- Consumes: `identityForSessionToken(token, ["ios","android"])` from Task 1.
- Produces:
  - `type V1Code = "bad_request" | "not_signed_in" | "not_allowed" | "not_found" | "too_many_requests" | "unavailable" | "server_problem"`
  - `class V1Problem extends Error { constructor(code: V1Code, message: string) }`
  - `parseBearer(header: string | null): string | null`
  - `parseOrganizationId(header: string | null): string | null`
  - `problemResponse(code: V1Code, message: string): Response`
  - `takeToken(key: string, limit: number, windowSeconds: number): Promise<{ allowed: boolean; retryAfterSeconds: number }>`
  - `type V1Context = { request: Request; identity: SessionIdentity | null; organizationId: string | null; body: unknown; params: Record<string, string> }` (`identity` is null only when `auth` is `"none"`; `organizationId` is null only when `organization` is `false`)
  - `v1(options: { auth: "none" | "session"; organization: boolean; limit?: { perMinute: number } }, fn: (ctx: V1Context) => Promise<unknown>): (request: Request, route: { params: Promise<Record<string, string>> }) => Promise<Response>`
  - `GET /api/v1/ping` with `auth: "session", organization: true`, answering `{ ok: true, organizationId }`

- [ ] **Step 1: Write the failing unit tests**

```ts
import assert from "node:assert/strict";
import test from "node:test";
import { parseBearer, parseOrganizationId, problemResponse } from "../src/lib/api-v1/policy.ts";

const token = "A".repeat(43);

test("only a well formed bearer token is read", () => {
  assert.equal(parseBearer(`Bearer ${token}`), token);
  for (const bad of [null, "", "Bearer", "Bearer ", `bearer ${token}`, `Basic ${token}`, `Bearer ${token} ${token}`, `Bearer ${"A".repeat(5000)}`, "Bearer has spaces"]) {
    assert.equal(parseBearer(bad), null);
  }
});

test("the community header must be one lowercase or uppercase UUID", () => {
  const id = "3f2c1a9e-6b7d-4c8e-9f10-112233445566";
  assert.equal(parseOrganizationId(id), id);
  assert.equal(parseOrganizationId(id.toUpperCase()), id);
  for (const bad of [null, "", "flomogo", `${id},${id}`, `${id} `, "../etc"]) assert.equal(parseOrganizationId(bad), null);
});

test("every problem has one shape, the right status and private headers", async () => {
  const res = problemResponse("not_allowed", "You don't have access to that community.");
  assert.equal(res.status, 403);
  assert.deepEqual(await res.json(), { error: { code: "not_allowed", message: "You don't have access to that community." } });
  assert.equal(res.headers.get("cache-control"), "no-store, private");
  assert.equal(res.headers.get("x-robots-tag"), "noindex, nofollow");
  assert.deepEqual(
    ["bad_request", "not_signed_in", "not_found", "too_many_requests", "unavailable", "server_problem"].map((c) => problemResponse(c as never, "x").status),
    [400, 401, 404, 429, 503, 500],
  );
});
```

- [ ] **Step 2: Write the failing route tests in `e2e/api-v1.spec.ts`**

Seed the way `e2e/ride-workflow.spec.ts` does: two organizations (`orgA`, `orgB`) with slugs `slugA` and `slugB`, one adult account in each (`accountA`, `accountB`), and a third adult in `orgA` used only by the limit test. Helpers: `seedAppSession(userAccountId, label = "Test iPhone"): Promise<{ token: string; deviceId: string }>` inserts an `app_devices` row and an `auth_sessions` row with `client_kind = 'ios'`; `seedWebSession(userAccountId): Promise<{ token: string }>` inserts a plain web row. Tokens used below: `appTokenA`, `appTokenB`, `webTokenA`, `appTokenLimit`. Cases against `GET /api/v1/ping`:

```ts
test("an app token with its own community works", async () => {
  const res = await api.get("/api/v1/ping", { headers: { authorization: `Bearer ${appTokenA}`, "x-bandwagon-organization": orgA } });
  expect(res.status()).toBe(200);
  expect(await res.json()).toEqual({ ok: true, organizationId: orgA });
});

test("another community and a made-up community get the identical answer", async () => {
  const other = await api.get("/api/v1/ping", { headers: { authorization: `Bearer ${appTokenA}`, "x-bandwagon-organization": orgB } });
  const fake = await api.get("/api/v1/ping", { headers: { authorization: `Bearer ${appTokenA}`, "x-bandwagon-organization": "00000000-0000-4000-8000-000000000000" } });
  expect(other.status()).toBe(403);
  expect(await other.text()).toBe(await fake.text());
});

test("missing community header is a bad request", async () => {
  const res = await api.get("/api/v1/ping", { headers: { authorization: `Bearer ${appTokenA}` } });
  expect(res.status()).toBe(400);
  expect((await res.json()).error.code).toBe("bad_request");
});

test("a website token is refused as a bearer token", async () => {
  const res = await api.get("/api/v1/ping", { headers: { authorization: `Bearer ${webTokenA}`, "x-bandwagon-organization": orgA } });
  expect(res.status()).toBe(401);
});

test("an app token is refused as a website cookie", async () => {
  const res = await api.get("/api/auth/session", { headers: { cookie: `bw_session=${appTokenA}` } });
  expect(res.status()).toBe(401);
});

test("cookies alone never sign in to v1, and a support cookie is ignored", async () => {
  const cookieOnly = await api.get("/api/v1/ping", { headers: { cookie: `bw_session=${webTokenA}`, "x-bandwagon-organization": orgA } });
  expect(cookieOnly.status()).toBe(401);
  const withSupport = await api.get("/api/v1/ping", { headers: { authorization: `Bearer ${appTokenA}`, cookie: "bw_support=anything", "x-bandwagon-organization": orgA } });
  expect(await withSupport.json()).toEqual({ ok: true, organizationId: orgA });
});

test("broken authorization headers are 401, never 500", async () => {
  for (const authorization of ["", "Bearer", "bearer abc", `Bearer ${"A".repeat(5000)}`]) {
    const res = await api.get("/api/v1/ping", { headers: { authorization, "x-bandwagon-organization": orgA } });
    expect(res.status()).toBe(401);
  }
});

test("the per account limit answers 429 with retry-after", async () => {
  test.skip(!process.env.REDIS_URL, "needs Redis");
  let last;
  for (let i = 0; i < 125; i++) last = await api.get("/api/v1/ping", { headers: { authorization: `Bearer ${appTokenLimit}`, "x-bandwagon-organization": orgA } });
  expect(last!.status()).toBe(429);
  expect(Number(last!.headers()["retry-after"])).toBeGreaterThan(0);
});
```

- [ ] **Step 3: Run both and watch them fail**

Run: `node --test --experimental-strip-types tests/api-v1-policy.test.ts` and `npm run test:e2e -- api-v1`
Expected: FAIL, modules and route not found.

- [ ] **Step 4: Implement `policy.ts`**

Token pattern: `/^Bearer ([A-Za-z0-9_-]{20,200})$/`. UUID pattern is the standard 8-4-4-4-12 hex form, returned lowercase.

- [ ] **Step 5: Implement `rate-limit.ts`**

Fixed window in Redis: `INCR` then `EXPIRE` on first hit, key `v1:rl:<userAccountId>:<window start>`. When `getRedis()` returns nothing, allow the request (the site already runs without Redis in development).

- [ ] **Step 6: Implement `v1()` in `handler.ts`**

Order inside the wrapper: parse bearer, load identity (`not_signed_in`), take a rate token keyed by `identity.userAccountId` at 120 a minute unless `limit` is given (`too_many_requests` plus `retry-after`), parse the community header (`bad_request` when missing or malformed), check `identity.organizationIds.includes(id)` (`not_allowed`, same message for every miss: "You don't have access to that community."), parse a JSON body for non-GET methods, call `fn`, wrap the result as JSON with the private headers. A thrown `V1Problem` maps to its code. Any other `Error` from `src/lib` maps to `bad_request` with its message, as the existing routes do. Anything else maps to `server_problem` with "Something went wrong. Try again." and is reported through `src/lib/error-monitoring.ts`.

- [ ] **Step 7: Add the `ping` route, run all tests**

Run: `npm test && npm run typecheck && npm run test:e2e`
Expected: PASS.

- [ ] **Step 8: Commit**

```bash
git add apps/web/src/lib/api-v1 apps/web/src/app/api/v1/ping apps/web/tests/api-v1-policy.test.ts apps/web/e2e/api-v1.spec.ts CHANGELOG.md
git commit -m "feat(web): add the /api/v1 wrapper with community checks and limits"
```

---

### Task 3: The App Integrity Gate

Real App Attest checking needs a build on a real iPhone, so the checker itself lands in Phase 2. This task builds the gate it plugs into, closed by default, so v1 sign-in can't open in production before the checker exists.

**Files:**
- Create: `apps/web/src/lib/app-integrity.ts`
- Create: `apps/web/tests/app-integrity.test.ts`
- Modify: `apps/web/scripts/check-production-readiness.mjs`
- Modify: the three `docker-compose.coolify.*.yml` files and `docs/COOLIFY.md` (`APP_ATTEST_MODE`, default blank)

**Interfaces:**
- Produces:
  - `type IntegrityMode = "enforce" | "off"`
  - `integrityMode(env: { APP_ATTEST_MODE?: string; NODE_ENV?: string; NEXT_PUBLIC_ENVIRONMENT?: string }): IntegrityMode`
  - `checkAppIntegrity(request: Request, body: unknown): Promise<{ ok: true } | { ok: false; code: "unavailable"; message: string }>`

- [ ] **Step 1: Write the failing tests**

```ts
import assert from "node:assert/strict";
import test from "node:test";
import { checkAppIntegrity, integrityMode } from "../src/lib/app-integrity.ts";

test("the gate is closed unless it is switched off outside production", () => {
  assert.equal(integrityMode({}), "enforce");
  assert.equal(integrityMode({ APP_ATTEST_MODE: "off", NODE_ENV: "development" }), "off");
  assert.equal(integrityMode({ APP_ATTEST_MODE: "off", NODE_ENV: "test" }), "off");
  assert.equal(integrityMode({ APP_ATTEST_MODE: "off", NODE_ENV: "production", NEXT_PUBLIC_ENVIRONMENT: "staging" }), "off");
  assert.equal(integrityMode({ APP_ATTEST_MODE: "off", NODE_ENV: "production" }), "enforce");
  assert.equal(integrityMode({ APP_ATTEST_MODE: "OFF ", NODE_ENV: "development" }), "enforce");
});

test("in enforce mode every request is turned away until the checker ships", async () => {
  process.env.APP_ATTEST_MODE = "";
  const result = await checkAppIntegrity(new Request("https://bandwagon.club/api/v1/auth/code/request"), {});
  assert.deepEqual(result, { ok: false, code: "unavailable", message: "BandWagon for iPhone isn't available yet." });
});
```

- [ ] **Step 2: Run and watch them fail**

- [ ] **Step 3: Implement both functions**

- [ ] **Step 4: Make `check-production-readiness.mjs` fail when `APP_ATTEST_MODE` is `off` on a production profile, and add the variable to compose files and `docs/COOLIFY.md`**

- [ ] **Step 5: Run `npm test`, expect PASS, and commit**

```bash
git add apps/web/src/lib/app-integrity.ts apps/web/tests/app-integrity.test.ts apps/web/scripts/check-production-readiness.mjs docker-compose.coolify.*.yml docs/COOLIFY.md CHANGELOG.md
git commit -m "feat(web): add a closed-by-default app integrity gate for v1 sign-in"
```

---

### Task 4: Sign-In, Session and Communities

**Files:**
- Create: `apps/web/src/lib/api-v1/communities.ts`
- Create: `apps/web/src/app/api/v1/auth/code/request/route.ts`
- Create: `apps/web/src/app/api/v1/auth/code/verify/route.ts`
- Create: `apps/web/src/app/api/v1/session/route.ts`
- Modify: `apps/web/e2e/api-v1.spec.ts`
- Modify: `.github/workflows/web-build.yml` (add `APP_ATTEST_MODE: "off"` to the environment of the step that starts the server for end-to-end tests)

**Interfaces:**
- Consumes: `v1`, `V1Problem` (Task 2). `checkAppIntegrity` (Task 3). `requestOtp`, `verifyOtp` with `client` (Task 1). `revokeSessionByToken`. `getOrganizationBranding(organizationId)` from `src/lib/org-branding.ts`.
- Produces:
  - `type V1Community = { id: string; slug: string; displayName: string; primaryHostname: string | null; branding: Record<string, unknown> }`
  - `listCommunities(identity: SessionIdentity): Promise<V1Community[]>` (active organizations in `identity.organizationIds`, ordered by `displayName`)
  - `type V1Session = { person: { id: string; displayName: string; type: "adult" | "minor" }; householdId: string | null; communities: V1Community[] }`
  - `POST /api/v1/auth/code/request` body `{ identifier: string }` answers `{ challengeId: string }`
  - `POST /api/v1/auth/code/verify` body `{ challengeId: string; code: string; device: { label: string; appVersion: string } }` answers `{ token: string; expiresAt: string; session: V1Session }`
  - `GET /api/v1/session` answers `V1Session`. `DELETE /api/v1/session` answers `{ ok: true }`.

- [ ] **Step 1: Add failing route tests**

```ts
test("a code request answers with a challenge ID and nothing else, even for an unknown address", async () => {
  const res = await api.post("/api/v1/auth/code/request", { data: { identifier: `nobody-${runId}@example.org` } });
  expect(res.status()).toBe(200);
  expect(Object.keys(await res.json())).toEqual(["challengeId"]);
});

test("session lists only the person's own communities", async () => {
  const res = await api.get("/api/v1/session", { headers: { authorization: `Bearer ${appTokenA}` } });
  const body = await res.json();
  expect(res.status()).toBe(200);
  expect(body.communities.map((c: { id: string }) => c.id)).toEqual([orgA]);
  expect(JSON.stringify(body)).not.toContain(orgB);
  expect(body.person.type).toBe("adult");
});

test("signing out ends that token and only that token", async () => {
  const second = await seedAppSession(accountA);
  expect((await api.delete("/api/v1/session", { headers: { authorization: `Bearer ${second.token}` } })).status()).toBe(200);
  expect((await api.get("/api/v1/session", { headers: { authorization: `Bearer ${second.token}` } })).status()).toBe(401);
  expect((await api.get("/api/v1/session", { headers: { authorization: `Bearer ${appTokenA}` } })).status()).toBe(200);
});

test("a student is signed out the moment guardian consent ends", async () => {
  const student = await seedManagedStudentWithAppSession(orgA); // inserts managed_student_account_access enabled + active platform_minor_use consent
  expect((await api.get("/api/v1/session", { headers: { authorization: `Bearer ${student.token}` } })).status()).toBe(200);
  await pool.query("update guardian_consents set status='revoked' where minor_person_id=$1", [student.personId]);
  expect((await api.get("/api/v1/session", { headers: { authorization: `Bearer ${student.token}` } })).status()).toBe(401);
});
```

- [ ] **Step 2: Run and watch them fail**

Run: `npm run test:e2e -- api-v1`
Expected: FAIL, 404 on the new routes.

- [ ] **Step 3: Implement `listCommunities`**

- [ ] **Step 4: Implement the two code routes**

Both use `v1({ auth: "none", organization: false }, ...)` and call `checkAppIntegrity` first, throwing `V1Problem(result.code, result.message)` when it fails. `request` calls `requestOtp` with `signupIntent: false` and returns only `challengeId` (never `debugCode` or `destinationType`). `verify` calls `verifyOtp` with `client: { kind: "ios", deviceLabel: cleanDeviceLabel(body.device?.label), appVersion: cleanAppVersion(body.device?.appVersion) }` and `smsConsent: false`, then loads the identity with `identityForSessionToken` and answers with the token once. Extend `v1` so `auth: "none"` skips the bearer and community steps and limits by nothing (the existing code-request limits in `requestOtp` still apply).

- [ ] **Step 5: Implement `GET` and `DELETE /api/v1/session`**

Both use `v1({ auth: "session", organization: false }, ...)`. `DELETE` revokes with `revokeSessionByToken` and records `recordAccountAudit({ personId, action: "app_signed_out", targetType: "auth_session", targetId: identity.sessionId })`.

- [ ] **Step 6: Run all tests and commit**

Run: `npm test && npm run typecheck && npm run db:check-sql && APP_ATTEST_MODE=off npm run test:e2e`
Expected: PASS.

```bash
git add apps/web/src/lib/api-v1/communities.ts apps/web/src/app/api/v1/auth apps/web/src/app/api/v1/session apps/web/src/lib/api-v1/handler.ts apps/web/e2e/api-v1.spec.ts .github/workflows/web-build.yml CHANGELOG.md
git commit -m "feat(web): add v1 sign-in by code, session and community list"
```

---

### Task 5: Device List

**Files:**
- Create: `apps/web/src/lib/api-v1/devices.ts`
- Create: `apps/web/src/app/api/v1/devices/route.ts`
- Create: `apps/web/src/app/api/v1/devices/[id]/route.ts`
- Modify: `apps/web/e2e/api-v1.spec.ts`

**Interfaces:**
- Consumes: `v1`, `V1Problem`, `recordAccountAudit`.
- Produces:
  - `type V1Device = { id: string; label: string; platform: "ios" | "android"; appVersion: string | null; createdAt: string; lastSeenAt: string; current: boolean }`
  - `listDevices(identity: SessionIdentity): Promise<V1Device[]>` (not revoked, newest first)
  - `revokeDevice(identity: SessionIdentity, deviceId: string): Promise<boolean>` (sets `revoked_at` and revokes that device's sessions in one transaction; `false` when the device isn't this account's)
  - `GET /api/v1/devices` answers `{ devices: V1Device[] }`. `DELETE /api/v1/devices/{id}` answers `{ ok: true }` or `not_found`.

- [ ] **Step 1: Add failing route tests**

```ts
test("a person sees their own devices and can remove one", async () => {
  const extra = await seedAppSession(accountA, "Old iPhone");
  const list = await (await api.get("/api/v1/devices", { headers: { authorization: `Bearer ${appTokenA}` } })).json();
  expect(list.devices.filter((d: { current: boolean }) => d.current)).toHaveLength(1);
  const old = list.devices.find((d: { label: string }) => d.label === "Old iPhone");
  expect((await api.delete(`/api/v1/devices/${old.id}`, { headers: { authorization: `Bearer ${appTokenA}` } })).status()).toBe(200);
  expect((await api.get("/api/v1/session", { headers: { authorization: `Bearer ${extra.token}` } })).status()).toBe(401);
});

test("someone else's device is not found, and is not removed", async () => {
  const theirs = await seedAppSession(accountB, "B Phone");
  const res = await api.delete(`/api/v1/devices/${theirs.deviceId}`, { headers: { authorization: `Bearer ${appTokenA}` } });
  expect(res.status()).toBe(404);
  expect((await api.get("/api/v1/session", { headers: { authorization: `Bearer ${theirs.token}` } })).status()).toBe(200);
});
```

- [ ] **Step 2: Run and watch them fail**

- [ ] **Step 3: Implement `devices.ts` and both routes**

Every query filters by `user_account_id = identity.userAccountId`. Removal records `recordAccountAudit({ personId, action: "app_device_removed", targetType: "app_device", targetId })`.

- [ ] **Step 4: Run all tests and commit**

```bash
git add apps/web/src/lib/api-v1/devices.ts apps/web/src/app/api/v1/devices apps/web/e2e/api-v1.spec.ts CHANGELOG.md
git commit -m "feat(web): add v1 device list and removal"
```

---

### Task 6: A Family's Rides

**Files:**
- Create: `apps/web/src/app/api/v1/dashboard/route.ts`
- Modify: `apps/web/e2e/api-v1.spec.ts`

**Interfaces:**
- Consumes: `v1` with `organization: true`. `getProductDashboard(identity: SessionIdentity, organizationScopeId?: string | null)` from `src/lib/product.ts`.
- Produces: `GET /api/v1/dashboard` answers `{ dashboard }`, the same object `GET /api/product` returns under `dashboard`, scoped to the header's community.

- [ ] **Step 1: Add failing route tests**

Seed one ride request in `orgA` for family A (`rideRequestA`) and one in `orgB` for family B (`rideRequestB`), using the inserts `e2e/ride-workflow.spec.ts` uses. Seed a third account, `accountBoth`, as an active member of both communities with one ride request in each, and an app session `appTokenBoth`. The ride request variables hold the IDs as they appear in the dashboard JSON.

```ts
test("the dashboard shows the family's own community only", async () => {
  const res = await api.get("/api/v1/dashboard", { headers: { authorization: `Bearer ${appTokenA}`, "x-bandwagon-organization": orgA } });
  expect(res.status()).toBe(200);
  const text = await res.text();
  expect(text).toContain(rideRequestA);
  expect(text).not.toContain(rideRequestB);
  expect(text).not.toContain(orgB);
});

test("a person in two communities sees only the one named in the header", async () => {
  // accountBoth is an active member of orgA and orgB, with rideRequestBothA and rideRequestBothB.
  const inA = await (await api.get("/api/v1/dashboard", { headers: { authorization: `Bearer ${appTokenBoth}`, "x-bandwagon-organization": orgA } })).text();
  expect(inA).toContain(rideRequestBothA);
  expect(inA).not.toContain(rideRequestBothB);
  const inB = await (await api.get("/api/v1/dashboard", { headers: { authorization: `Bearer ${appTokenBoth}`, "x-bandwagon-organization": orgB } })).text();
  expect(inB).toContain(rideRequestBothB);
  expect(inB).not.toContain(rideRequestBothA);
});

test("family B cannot read community A", async () => {
  const res = await api.get("/api/v1/dashboard", { headers: { authorization: `Bearer ${appTokenB}`, "x-bandwagon-organization": orgA } });
  expect(res.status()).toBe(403);
});
```

- [ ] **Step 2: Run and watch them fail**

- [ ] **Step 3: Implement the route**

- [ ] **Step 4: Run all tests and commit**

```bash
git add apps/web/src/app/api/v1/dashboard apps/web/e2e/api-v1.spec.ts CHANGELOG.md
git commit -m "feat(web): add v1 dashboard for a family's rides"
```

---

### Task 7: OpenAPI Document and API Docs

**Files:**
- Create: `apps/web/src/lib/api-v1/schemas.ts` (zod schemas for every request and response named in Tasks 2 to 6)
- Create: `apps/web/src/lib/api-v1/openapi.ts`
- Create: `apps/web/src/app/api/v1/openapi.json/route.ts`
- Create: `apps/web/tests/api-v1-openapi.test.ts`
- Create: `docs/API-V1.md`
- Modify: `apps/web/package.json` (add `zod-to-json-schema`)
- Modify: the route files from Tasks 4 and 5 to validate bodies with the schemas

**Interfaces:**
- Produces:
  - `v1Routes: Array<{ method: "GET" | "POST" | "DELETE"; path: string; summary: string; auth: "none" | "session"; organization: boolean; request?: ZodTypeAny; response: ZodTypeAny }>`
  - `buildOpenApiDocument(): Record<string, unknown>` (OpenAPI 3.1, `bearerAuth` security scheme, `X-BandWagon-Organization` header parameter on community routes, the shared problem schema on every route)

- [ ] **Step 1: Write the failing tests**

```ts
import assert from "node:assert/strict";
import { readdir } from "node:fs/promises";
import test from "node:test";
import { buildOpenApiDocument, v1Routes } from "../src/lib/api-v1/openapi.ts";

async function routeFiles(dir: URL, prefix = ""): Promise<string[]> {
  const out: string[] = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) out.push(...await routeFiles(new URL(`${entry.name}/`, dir), `${prefix}/${entry.name}`));
    else if (entry.name === "route.ts") out.push(prefix || "/");
  }
  return out;
}

test("every v1 route file is in the document, and nothing extra", async () => {
  const files = (await routeFiles(new URL("../src/app/api/v1/", import.meta.url))).map((p) => `/api/v1${p.replace(/\[(\w+)\]/g, "{$1}")}`).sort();
  const documented = [...new Set(v1Routes.map((r) => r.path))].sort();
  assert.deepEqual(documented, files);
});

test("the document declares bearer sign-in, the community header and the problem shape", () => {
  const doc = buildOpenApiDocument() as any;
  assert.equal(doc.openapi, "3.1.0");
  assert.equal(doc.components.securitySchemes.bearerAuth.scheme, "bearer");
  assert.deepEqual(doc.components.schemas.Problem.properties.error.required, ["code", "message"]);
  assert.ok(doc.paths["/api/v1/dashboard"].get.parameters.some((p: any) => p.name === "X-BandWagon-Organization" && p.required));
  assert.equal(doc.paths["/api/v1/auth/code/request"].post.security.length, 0);
});

test("request schemas reject unknown and oversized input", async () => {
  const { codeVerifyRequest } = await import("../src/lib/api-v1/schemas.ts");
  assert.equal(codeVerifyRequest.safeParse({ challengeId: "x", code: "123456", device: { label: "iPhone", appVersion: "1.0.0" } }).success, true);
  assert.equal(codeVerifyRequest.safeParse({ challengeId: "x", code: "1".repeat(50), device: {} }).success, false);
  assert.equal(codeVerifyRequest.safeParse({ challengeId: "x", code: "123456", device: { label: "iPhone", appVersion: "1.0.0" }, admin: true }).success, false);
});
```

- [ ] **Step 2: Run and watch them fail**

- [ ] **Step 3: Write `schemas.ts` (all objects `.strict()`), `openapi.ts` and the route**

The `openapi.json` route uses `auth: "none"` and is safe to read in public: it describes shapes only.

- [ ] **Step 4: Switch the Task 4 and Task 5 routes to parse bodies with the schemas, answering `bad_request` with "Check what you entered and try again." on a failed parse**

- [ ] **Step 5: Write `docs/API-V1.md`**

Covers: who the API is for, bearer sign-in, the community header, the problem shape and codes, limits, the route table, and how to run the route tests. Title Case headings.

- [ ] **Step 6: Run everything and commit**

Run: `npm test && npm run typecheck && npm run db:check-sql && APP_ATTEST_MODE=off npm run test:e2e`
Expected: PASS.

```bash
git add apps/web/src/lib/api-v1 apps/web/src/app/api/v1 apps/web/tests/api-v1-openapi.test.ts apps/web/package.json apps/web/package-lock.json docs/API-V1.md CHANGELOG.md
git commit -m "feat(web): add generated OpenAPI document and v1 docs"
```

---

## Done When

With `APP_ATTEST_MODE=off` on staging, a script signs in by code, gets a token, lists its communities, reads its dashboard, and gets `not_allowed` for any other community. In production the two sign-in routes answer `unavailable` until Phase 2 ships the App Attest checker.

## Not in This Plan

- The App Attest checker, passkey sign-in over v1 and the string catalog for server messages: Phase 2, where a real iPhone build can test them.
- Ride actions (ask, offer, accept, ride day buttons): Phase 3, route by route as the screens need them.
- Apple push tokens: Phase 4.
- Account deletion and data export over v1: Phase 2, with the Account screen.
