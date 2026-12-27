# BandWagon - iOS Phase 4A: Apple Push (Server) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** BandWagon's own server sends alerts straight to Apple for a person's iPhones, through the same router that sends web push, email and texts today, with nothing personal in the alert.

**Architecture:** All server work, inside `apps/web`. A phone's Apple push token is kept on its `app_devices` row. One small module talks to Apple Push Notification service over HTTP/2 with a signed provider token, using Node's own `http2` and `crypto`. The notification router gains one more push path beside web push; its rules for email and text fallbacks stay as they are. The words sent to Apple come from a pinned table, never from the caller's title or body unless that exact sentence is on a pinned safe list. Sending is off until the Apple key is configured.

**Tech Stack:** Next.js 15 route handlers, TypeScript, PostgreSQL, Redis, zod, Node `http2` and `crypto`. No new runtime dependency.

**Spec:** [docs/superpowers/specs/2026-12-25-bandwagon-ios-design.md](../specs/2026-12-25-bandwagon-ios-design.md), sections 4 and 8, and its Anti-Goals.

**Companion plan:** [Phase 4B: Alerts in the App](2026-12-26-bandwagon-ios-phase-4b-alerts-in-the-app.md) builds the iPhone side against these routes.

**Stacked on:** `feat/ios-phase-3b-rides-app` (pull requests #72, #73, #74, #76 and #77).

## Global Constraints

- Every Phase 1, 2A and 3A constraint still binds: bearer only, app and website sessions kept apart, one problem shape, private no-store headers, per-account limits (never per network address), strict request schemas, pinned allow-list responses, an OpenAPI entry and a `route-methods.ts` entry for every route, and nothing personal in logs, reports, Redis or audit metadata.
- **Straight to Apple.** The only host the sender talks to is Apple's (`api.push.apple.com`, or `api.sandbox.push.apple.com` when `APNS_ENVIRONMENT=sandbox`). No relay, no third-party push service, no new package.
- **Off until configured.** `apnsMode()` is `off` unless `APNS_MODE=on` and `APNS_KEY_ID` (10 characters, A-Z and 0-9), `APNS_PRIVATE_KEY` (a PEM private key), `APPLE_TEAM_ID` and `IOS_BUNDLE_ID` are all present and well formed. When off, nothing is sent to Apple, token routes still work, and the router behaves exactly as it does today.
- **Nothing personal goes to Apple.** An alert's title and body come from the pinned table in `apns-copy.ts`. The caller's `title`, `body` and `url` are never sent, except a body that is, byte for byte, on the pinned safe-sentence list. No name, address, note, email, phone number, ride reference or website link is ever in a payload. The payload's only custom fields are the alert type and the community's ID.
- **The key is a secret.** `APNS_PRIVATE_KEY` and the signed provider token never appear in a log line, an error message, a report, a response or a test snapshot. No real key is committed; tests make their own throwaway key at run time.
- **A token belongs to one signed-in phone.** A push token is stored only on the caller's own current device row. Registering a token that another row holds clears it from that row first. A revoked phone, a signed-out phone and a deleted account keep no token. A token is never returned by any route or export.
- **Sending never blocks or breaks a ride.** A slow, failing or misconfigured Apple connection cannot fail, stall or roll back the write that caused the alert. Every Apple call has a timeout (5 seconds to connect, 10 seconds for an answer).
- The website's alerts do not change for people with no iPhone registered: same web push, same email and text fallbacks, same preferences.
- The next migration number is `066`. Migrations are forward only, idempotent, and listed wherever the repo lists them (`verify-schema.mjs`, docs).
- New request-API tests go in `apps/web/e2e/api-v1-alerts.spec.ts`. Unit tests go in `apps/web/tests/` in the existing `node --test` style. `npm test`, `npm run typecheck`, `npm run db:check-sql`, `npm run db:verify` and every v1 route spec (gate open and closed) pass after every task.
- Docs use Title Case headings, plain English and no em dashes. Each task updates `CHANGELOG.md`, `docs/API-V1.md` and the OpenAPI route table.

## Review Focus

1. **A phone that changes hands.** A parent signs out and a different family member signs in on the same iPhone. Apple gives the app the same token. The first account must get no more alerts on that phone, from the moment the second registers and from the moment the first signs out.
2. **A name in an alert.** A library caller passes a title or body with a child's name or an address in it (reminders and check-ins do today). Nothing of it reaches Apple; the pinned generic words go instead.
3. **Apple is slow, down or says no.** A hung connection, a 429, a 500, an expired provider token (403) and a dead token (410 or `BadDeviceToken`) each have one defined result: the ride write is unaffected, a dead token is cleared, the others are counted as failed, and the text or email fallback then runs exactly as if there were no push.
4. **Alerts switched off on the phone.** A phone whose row says alerts are off, or that has no live session, is never sent to, and does not count as "push available" when the router decides whether to text.
5. **The key in a log.** No error path prints the PEM, the provider token or a push token (a token may appear only as its device ID).

---

### Task 1: The Phone's Push Token

**Files:**
- Create: `apps/web/database/migrations/066_app_device_push.sql`, `apps/web/src/lib/api-v1/push-token.ts`, `apps/web/src/app/api/v1/devices/current/push-token/route.ts`, `apps/web/e2e/api-v1-alerts.spec.ts`, `apps/web/tests/api-v1-push-token.test.ts`
- Modify: `apps/web/src/lib/api-v1/devices.ts`, `schemas.ts`, `openapi.ts`, `route-methods.ts`, `apps/web/scripts/verify-schema.mjs`, the sign-out and device removal code paths, the account export, `apps/web/src/app/app/settings/security/page.tsx`, `docs/API-V1.md`, `CHANGELOG.md`

**Interfaces:**
- Produces: columns on `app_devices`: `apns_token text` (null when none), `apns_environment text` (`production` or `sandbox`), `apns_token_updated_at timestamptz`, `alerts_enabled boolean not null default false`; a unique index on `apns_token` where it is not null.
- Produces: `setPushToken(identity, { token, environment }): Promise<V1Device>` and `clearPushToken(identity): Promise<V1Device>` in `push-token.ts`; `V1Device` and `devicesResponse` gain `alertsOn: boolean`.
- Produces: `PUT /api/v1/devices/current/push-token` with body `pushTokenRequest = { token: string (64 to 200 lowercase hex characters), environment: "production" | "sandbox" }`, and `DELETE /api/v1/devices/current/push-token`. Both need an app session, take no community header, and answer `{ device }` in the pinned device shape.

- [ ] **Step 1: Write the failing tests.** Unit: the request schema accepts a 64 character hex token, refuses uppercase, non-hex, 63 and 201 characters, an unknown environment and an extra field. Request spec: a signed-in phone sets a token and its device shows `alertsOn: true`; the token is in the row and in no response; DELETE clears it and shows `alertsOn: false`; a second account registering the same token takes it and the first row's token is null and `alerts_enabled` false; removing the phone from the website, signing out in the app and deleting the account each leave no token; a website session cannot call either route; the routes are limited to 20 a minute per account.
- [ ] **Step 2: Run them and see them fail** (`npm test`, then `/home/claude/devdb/e2e.sh api-v1-alerts`). Expected: the routes answer `not_found`, the schema is undefined.
- [ ] **Step 3: Write the migration** `066_app_device_push.sql` (add the columns and the index, idempotent, in one transaction) and list it where migrations are listed.
- [ ] **Step 4: Implement** `setPushToken` (in one transaction: clear this token from any other row and set that row's `alerts_enabled` false, then store it on the caller's current device with `alerts_enabled` true and `apns_token_updated_at` now) and `clearPushToken`. Clear the token wherever a device is revoked or its last session ends by sign-out. The route handlers are thin.
- [ ] **Step 5: Show it.** `devicesResponse` gains `alertsOn`. The website's Your Phones list shows "Alerts On" or "Alerts Off" per phone. The account export lists `alertsOn` and never the token.
- [ ] **Step 6: Run everything** (`npm test`, `npm run typecheck`, `npm run db:migrate`, `npm run db:verify`, `npm run db:check-sql`, the v1 specs open and closed). Expected: all pass, 67 migrations verified.
- [ ] **Step 7: Commit** as `feat(web): keep an iPhone's push token on its device row`.

### Task 2: The Sender

**Files:**
- Create: `apps/web/src/lib/apns.ts`, `apps/web/src/lib/apns-copy.ts`, `apps/web/tests/apns.test.ts`, `apps/web/tests/apns-copy.test.ts`
- Modify: `config/env.schema.example.ts`, `docs/API-V1.md`, `CHANGELOG.md`

**Interfaces:**
- Produces: `apnsMode(env = process.env): "on" | "off"` and `apnsProblems(env): string[]` (plain reasons it is off, with no secret values).
- Produces: `sendApns(target: { deviceId: string; token: string; environment: "production" | "sandbox" }, alert: ApnsAlert, options?: { connect?: (host: string) => ClientHttp2Session; now?: () => number }): Promise<ApnsOutcome>` where `ApnsAlert = { title: string; body: string; type: string; organizationId: string | null; urgency: "routine" | "important" | "critical"; correlationId: string }` and `ApnsOutcome = { ok: true; apnsId: string | null } | { ok: false; reason: "gone" | "busy" | "refused" | "unreachable" | "off"; status?: number }`.
- Produces: `alertWords(type: string, callerBody: string): { title: string; body: string }` in `apns-copy.ts`.

- [ ] **Step 1: Write the failing tests for the words.** `alertWords` returns the pinned title and body for every type in the router's policy table whose `push` is true (the test reads `notificationPolicySummary()` and fails when a type has no row and would otherwise fall to the default). The default row is "BandWagon" and "You Have a New Alert. Open BandWagon to See It." A caller body on the safe-sentence list ("Your driver is on the way." and "Your driver has arrived.") is sent as written with its type's title; any other body is replaced by the type's pinned body. No row and no safe sentence contains `${`, `{`, a digit run of 5 or more, an `@` or a URL. Feed it a body with a made-up child's name and an address and assert neither comes back.
- [ ] **Step 2: Write the failing tests for the sender**, against a local `http2` server the test starts with a throwaway P-256 key made at run time. Cover: the request line (`POST /3/device/<token>`), the headers (`authorization: bearer <jwt>`, `apns-topic` is the bundle ID, `apns-push-type: alert`, `apns-priority: 10`, `apns-expiration` one hour ahead for important and critical and 24 hours for routine, `apns-id` set to the correlation ID when it is a UUID), the JWT (header `alg` ES256 and `kid`, claims `iss` the team ID and `iat`, a signature the test verifies with the public key), the JSON body exactly `{ aps: { alert: { title, body }, sound: "default" }, t: type, o: organizationId }` and nothing else; one provider token is reused across sends and replaced after 50 minutes (inject `now`); 200 is `ok`; 410, and 400 with reason `BadDeviceToken` or `DeviceTokenNotForTopic`, are `gone`; 429 and 5xx are `busy`; 403 is `refused` and drops the cached provider token; a server that never answers ends as `unreachable` after the timeout (use a short injected timeout); mode `off` sends nothing and answers `off`. Capture `console` in every case and assert the PEM, the JWT and the device token appear in no output.
- [ ] **Step 3: Run them and see them fail.**
- [ ] **Step 4: Implement `apns-copy.ts`** (the table, the safe list, `alertWords`).
- [ ] **Step 5: Implement `apns.ts`**: mode and problems; the provider token (ES256 with `crypto.sign` and `dsaEncoding: "ieee-p1363"`, cached, never logged); one reused HTTP/2 session per host, reopened after an error or a GOAWAY; the two timeouts; the outcome mapping. `APNS_PRIVATE_KEY` may hold real newlines or `\n` escapes. Add the settings to `config/env.schema.example.ts` with no values.
- [ ] **Step 6: Run everything.** Expected: all pass.
- [ ] **Step 7: Commit** as `feat(web): send an alert straight to Apple with pinned words`.

### Task 3: The Router Sends to iPhones

**Files:**
- Create: `apps/web/src/lib/apns-delivery.ts`, `apps/web/tests/apns-delivery.test.ts`, `apps/web/src/app/api/v1/alert-settings/test/route.ts`
- Modify: `apps/web/src/lib/notification-router.ts`, `schemas.ts`, `openapi.ts`, `route-methods.ts`, `apps/web/e2e/api-v1-alerts.spec.ts`, `docs/API-V1.md`, `docs/operations/` (the notification doc), `CHANGELOG.md`

**Interfaces:**
- Consumes: `sendApns`, `alertWords`, `apnsMode` (Task 2); the columns from Task 1.
- Produces: `iphonesFor(personId: string): Promise<{ deviceId; token; environment }[]>` (phones of that person's account that are not revoked, have `alerts_enabled` true, a token, and at least one session that is neither revoked nor expired; at most 10, newest first) and `deliverToIphones(request, policy, correlationId): Promise<{ attempted: number; accepted: number; failed: number }>` in `apns-delivery.ts`. `deliverToIphones` clears the token (and sets `alerts_enabled` false) of every phone that answers `gone`, and writes one `notification_deliveries` row per phone with channel `push`, `destination_ref` the device ID, and `metadata` `{ "provider": "apns" }` plus the outcome reason, never the token or the words.
- Produces: `routeNotification` adds the iPhone counts into `result.push` and treats `accepted > 0` from either path as push available. Nothing else in its decisions changes.
- Produces: `POST /api/v1/alert-settings/test` (app session, no body, no community header): sends the pinned test alert ("BandWagon" and "This Is a Test Alert. Alerts Are Working on This iPhone.") to the caller's current phone only. Answers `{ sent: true }`; `not_allowed` with plain words when this phone has alerts off; `unavailable` when Apple push is off on the server or Apple did not accept it. Limited to 3 an hour per account.

- [ ] **Step 1: Write the failing unit tests** for `apns-delivery.ts` with `sendApns` injected: only eligible phones are chosen (cover revoked, alerts off, no token, no live session, another person's phone); a `gone` answer clears that phone and leaves the others; the delivery rows hold no token and no words; with mode `off` nothing is attempted.
- [ ] **Step 2: Write the failing router tests** (the repo's router tests show the pattern; add cases): a person with one eligible iPhone and no web push gets the iPhone send and, for `ride_matched`, no fallback text; the same person when Apple answers `busy` gets the fallback text exactly as before; a person with no iPhone gets today's behavior, byte for byte (compare the whole result object); preferences with push off send nothing to Apple; an organization-wide request with no `personId` sends nothing to iPhones.
- [ ] **Step 3: Write the failing request spec** for the test route: `unavailable` with Apple push off; `not_allowed` with alerts off on this phone; the limit.
- [ ] **Step 4: Run them and see them fail.**
- [ ] **Step 5: Implement** `apns-delivery.ts`, the router change (inside the existing `pushAllowed && !policy.smsOnly` branch, after web push), and the test route. Wrap the iPhone path so any throw is caught, counted as failed and reported once, and never escapes `routeNotification`.
- [ ] **Step 6: Run everything.** Expected: all pass; every pre-existing router test passes unchanged.
- [ ] **Step 7: Commit** as `feat(web): route alerts to a person's iPhones beside web push`.

### Task 4: Alert Settings, Deploy Settings and the Checklist

**Files:**
- Create: `apps/web/src/lib/api-v1/alert-settings.ts`, `apps/web/src/app/api/v1/alert-settings/route.ts`, `apps/web/tests/api-v1-alert-settings.test.ts`
- Modify: `schemas.ts`, `openapi.ts`, `route-methods.ts`, `apps/web/e2e/api-v1-alerts.spec.ts`, `docker-compose.coolify.example.yml`, `docker-compose.coolify.ha.yml`, `docker-compose.coolify.staging.yml`, the tests that pin those files, `docs/API-V1.md`, `docs/COOLIFY.md`, `docs/operations/STAGING.md`, `CHANGELOG.md`

**Interfaces:**
- Consumes: `getNotificationPreferences` and `updateNotificationPreferences` in `src/lib/notification-preferences.ts` (unchanged).
- Produces: `GET /api/v1/alert-settings` and `PUT /api/v1/alert-settings` (app session, community header required). Response `alertSettingsResponse = { settings: { push, email, text, textCriticalOnly, reminderPush, reminderEmail, reminderText: boolean }, thisPhone: { alertsOn: boolean }, serverReady: boolean, recent: { type: string, channel: "push" | "email" | "sms" | "rcs", status: string, at: moment }[] }` (at most 20, newest first, the caller's own deliveries only). `PUT` takes a strict object with any of the seven switches and answers the same shape.

- [ ] **Step 1: Write the failing tests.** Unit: the mapper picks every field by name and nothing else (feed it a row with extra columns). Request spec: a member reads defaults; a `PUT` changes one switch and leaves the rest; an unknown field is `bad_request`; another community's header is `not_allowed`; `recent` never shows another person's rows; `serverReady` is false with Apple push off; both routes are in OpenAPI and `route-methods.ts`.
- [ ] **Step 2: Run them and see them fail.**
- [ ] **Step 3: Implement** the mapper and the two thin routes.
- [ ] **Step 4: Deploy settings.** Pass `APNS_MODE`, `APNS_KEY_ID`, `APNS_PRIVATE_KEY` and `APNS_ENVIRONMENT` through in all three compose files (blank defaults, no values, for every service that runs app code or the worker), beside `APPLE_TEAM_ID`, and extend the tests that pin those files.
- [ ] **Step 5: Docs.** `docs/API-V1.md` gets an "Alerts" section (the routes, what goes to Apple and what never does, what happens when a token dies) and a "Before Apple Push Is Turned On" checklist: create the key, set the four settings, deploy, send a test alert from the app, confirm a fallback text still arrives for a phone with alerts off. `docs/COOLIFY.md` and `STAGING.md` list the settings.
- [ ] **Step 6: Run everything.** Expected: all pass.
- [ ] **Step 7: Commit** as `feat(web): let the app read and change alert settings`.

## Done When

A phone with a stored token gets "Your driver is on the way." from the real router in a test that stands in for Apple, nothing personal is in what was sent, and with Apple push off the router's results are identical to today's.

## Not in This Plan

- The iPhone side: asking permission, getting the token, the Alerts tab, opening the right screen on a tap (Phase 4B).
- Creating the Apple push key and setting it in Coolify (Harrison's step, in the Phase 4 test run guide).
- Alerts in Spanish, a badge count, an inbox of past alerts with their details, time-sensitive or critical alert permissions, Live Activities.
- Changing which alerts exist or who gets them.

## Changed During the Build

The plan above is kept as written. Where it differs from these, these are what was built.

- **The Apple Service Follows Each Phone.** The host comes from the environment each phone registered with. There is no `APNS_ENVIRONMENT` setting, so only `APNS_MODE`, `APNS_KEY_ID` and `APNS_PRIVATE_KEY` are new.
- **Shorter Timeouts.** Apple gets 3 seconds to connect and 5 to answer, not 5 and 10.
- **A Wrong Topic Is Not a Dead Phone.** Topic errors such as `DeviceTokenNotForTopic` are `refused`, never `gone`.
- **The Sender Takes No Words From Its Caller.** It picks the title and body itself.
- **Each Send Has Its Own `apns-id`.** The correlation ID stays in our delivery log.
- **Only an iPhone in Use Stands In for a Text or Email.** An iPhone counts toward the fallbacks only if its app was seen in the last 3 days. An older one is still sent to, and the text or email goes too.
- **Three Types Are Not Sent to iPhones.** `credential_expiring`, `event_proposal_submitted` and `event_proposal_decision` have no screen in the app, so they go by web push and email only.
- **Quiet Connections Are Replaced.** A connection Apple hasn't answered on for 5 minutes is closed and a new one opened. So is one where Apple refused the provider token.
- **A Pause When Apple Can't Be Reached.** That Apple service is skipped for 30 seconds after a connection to it can't be made. An answer that never comes on an open connection costs only that one alert, because ride reminders are never tried again.
- **A Key May Fit One Environment.** Apple may tie a push key to Sandbox or Production. The checklist says to pick Production when it does.
- **Platform Health Shows Why Apple Push Is Off.** It names the settings that are wrong and shows no values.
- **Offer and Accept Alerts Are Queued.** They go through the job queue like the other ride actions.
