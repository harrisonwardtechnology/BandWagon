# BandWagon - iOS Phase 5A: Ride Pass Routes and Wallet Pass (Server) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The iPhone app can show a rider's pass, let the assigned driver check riders in, run the older two-sided pickup check, and add a pass to Apple Wallet, all through `/api/v1`, with the same rules the website's Ride Passes already enforce.

**Architecture:** All server work, inside `apps/web`. The rules already live in `src/lib/ride-pass-policy.ts`, `src/lib/ride-passes.ts` and `src/lib/pickup-handshake.ts`; the new v1 routes are thin wrappers that add the app's bearer session, community header, limits, strict schemas and pinned answers. The pass's QR picture is drawn on the server with the `qrcode` package the website already uses, so the app needs no QR library. A Wallet pass is built and signed on the server with Node's own `crypto` and `zlib` (a small signed-data writer and a stored zip writer), kept for 60 seconds behind a one-time link, and is off until the Pass Type ID certificate is configured.

**Tech Stack:** Next.js 15 route handlers, TypeScript, PostgreSQL, Redis, zod, Node `crypto`, the existing `qrcode` package. No new runtime dependency.

**Spec:** [docs/superpowers/specs/2026-12-25-bandwagon-ios-design.md](../specs/2026-12-25-bandwagon-ios-design.md), sections 6 and 8, and its Anti-Goals. Where the spec's section 6 and [docs/RIDE-PASSES.md](../../RIDE-PASSES.md) differ, see the next section.

**Companion plan:** [Phase 5B: Ride Pass in the App](2026-12-27-bandwagon-ios-phase-5b-ride-pass-in-the-app.md) builds the iPhone side against these routes.

**Stacked on:** `feat/ios-phase-4b-alerts-app` (pull requests #72, #73, #74, #76, #77, #78, #79 and #80).

## Changed Since the Design Doc

The design doc's section 6 was written before the website's Ride Passes were built and merged (pull request #68). The website is the rule book now, and "the pass rules live on the server so the website gets the same Ride Pass" already holds. So:

- **The pass is the website's Ride Pass.** The rider shows a QR, the assigned driver scans it, one scan checks one rider in. The code is the website's own (`#p=` and 43 characters), so a pass shown in the app scans on the website and the other way round.
- **Backups are the website's.** Check Off (the driver taps the name) when Verified Pickup is not required, and the older two-sided check (color, word and icon, both sides confirm) when it is. The design doc's "four digit code, typed in" belonged to the older check as the way for the second phone to find it; in the app both sides open the check from the ride itself, so no code is typed. The website keeps its code.
- **Badges stay on the website.** Making, printing and replacing a badge is a web task. The app's scanner accepts a badge's code, because the server's scan does.
- **Wallet pass rules** follow the design doc: a ride token only, no name, no address, accepted only from the assigned driver during the ride window.

## Global Constraints

- Every Phase 1, 2A, 3A and 4A constraint still binds: bearer only, app and website sessions kept apart, one problem shape, private no-store headers, per-account limits (never per network address), strict request schemas, pinned allow-list responses, an OpenAPI entry and a `route-methods.ts` entry for every v1 route, and nothing personal in logs, reports, Redis or audit metadata.
- **The rules are not copied.** Every decision about who may show a pass, who may scan, when a pass works and what a refusal says stays in `ride-pass-policy.ts`, `ride-passes.ts` and `pickup-handshake.ts`. A v1 route calls them and maps the answer. If a route needs a rule the library lacks, the rule goes in the library and the website gets it too.
- **A refusal names no one.** A refused scan answers with the library's words and nothing about the rider, the ride or the family. Only a successful or repeated check-in by the ride's own assigned driver carries the rider's name.
- **A pass code is a secret until it is used.** A code, a QR picture and a Wallet pass are returned only to someone the library says may show that pass, are never logged, reported, cached by a shared cache or put in a URL the server logs, and are never stored (the database keeps a hash, as today).
- **Support View** cannot open, scan, check off or make a Wallet pass, as on the website.
- **Wallet is off until configured.** `walletMode()` is `off` unless `WALLET_MODE=on` and `WALLET_PASS_TYPE_ID`, `WALLET_PASS_CERT`, `WALLET_PASS_KEY`, `WALLET_WWDR_CERT` and `APPLE_TEAM_ID` are all present and well formed. When off, no pass is built, the link route answers `not_allowed` with "Wallet Passes Are Not Turned On for This Server Yet", and every other route works.
- **The Wallet key is a secret.** `WALLET_PASS_KEY` never appears in a log line, an error message, a report, a response or a test snapshot. No real certificate or key is committed; tests make a throwaway certificate chain at run time.
- **Nothing personal in a Wallet pass.** `pass.json` carries the pass's code, a made-up serial number, the pickup time and pinned generic words. No name, address, community name, event title, driver, vehicle, email or phone number. A test pins the exact set of keys and fields.
- The next migration number is `067` if one is needed. This plan expects none.
- New request-API tests go in `apps/web/e2e/api-v1-ride-pass.spec.ts`. Unit tests go in `apps/web/tests/` in the existing `node --test` style. `npm test`, `npm run typecheck`, `npm run db:check-sql`, `npm run db:verify` and every v1 route spec (gate open and closed) pass after every task.
- Docs use Title Case headings, plain English and no em dashes. Each task updates `CHANGELOG.md`, `docs/API-V1.md` and the OpenAPI route table.

## Review Focus

1. **Wrong ride, wrong driver, expired, replayed.** A pass for another driver's ride, a pass scanned by someone who is not the assigned driver, a pass outside its window or before On My Way, and a pass scanned twice each get the library's answer through v1: refused with no name, or "already" with no second check-in, no second alert and no second status change.
2. **Who may see a code.** The driver never gets a rider's code or QR (unless the driver is that child's own guardian). A member of another community, a trusted adult without ride details, and Support View get the same "not found" as a ride that does not exist.
3. **The one-time link.** A Wallet link works once, for 60 seconds, and only for the pass it was made for. A used, expired, guessed or malformed link answers 404 with nothing else. Making a link re-checks everything showing the pass checks.
4. **A pass after it is no use.** After check-in, after the ride is over, and after the person loses the right to show it (removed as a trusted adult, left the community), the routes return no code, and a Wallet pass already on a phone is refused by the scan.
5. **The key in a log.** No error path prints the certificate key, a pass code, a ticket or the signed bytes.

---

### Task 1: Passes to Show, Riders to Check In, Scan and Check Off

**Files:**
- Create: `apps/web/src/lib/api-v1/ride-pass.ts` (maps the library's answers to the pinned shapes; draws the QR)
- Create: `apps/web/src/app/api/v1/rides/[id]/passes/route.ts` (`GET`)
- Create: `apps/web/src/app/api/v1/ride-passes/riders/route.ts` (`GET`)
- Create: `apps/web/src/app/api/v1/ride-passes/scan/route.ts` (`POST`)
- Create: `apps/web/src/app/api/v1/rides/[id]/riders/[personId]/check-in/route.ts` (`POST`)
- Modify: `apps/web/src/lib/api-v1/schemas.ts`, `openapi.ts`, `route-methods.ts`, `ride-errors.ts`
- Modify: `apps/web/src/lib/ride-passes.ts` only if a v1 need is a rule (see Global Constraints)
- Modify: `apps/mobile/src/api/types.ts`, `apps/mobile/__tests__/fixtures/openapi.json` (types and fixture only)
- Test: `apps/web/e2e/api-v1-ride-pass.spec.ts`, `apps/web/tests/api-v1-ride-pass.test.ts`

**Interfaces:**
- Consumes: `getRidePasses(identity, rideId, scope)`, `getDriverRoster(identity, scope)`, `scanRideCode(identity, raw, scope)`, `checkOffRider(identity, rideId, personId, scope)` and `ScanResult` from `src/lib/ride-passes.ts`; `codeUrl(origin, "pass", token)` from `ride-pass-policy.ts`; `v1`, `rideRoute` and the v1 schema helpers.
- Produces:
  - `GET /api/v1/rides/{id}/passes` answers `{ ride: { id, status, title, pickupAt, driverName, vehicle, opensAt }, passes: [{ personId, name, code, qr, checkedInAt }], walletReady }`. `code` is the exact text inside the QR (the website's scan link) or null when the pass is used or over. `qr` is a PNG data URL of that text (dark on white, with a quiet zone), or null with `code`. `walletReady` is `walletMode() === "on"` (false until Task 3).
  - `GET /api/v1/ride-passes/riders` answers `{ rides: [{ rideId, status, title, pickupAt, riders: [{ personId, name, checkedInAt, needsPass }] }] }`.
  - `POST /api/v1/ride-passes/scan` takes `{ code }` (a string, at most 400 characters) and answers `{ result: "checked_in" | "already" | "refused", message, riderName?, rideId?, ridersLeft?, checkedInAt? }`. A refusal is a 200 answer, not a problem.
  - `POST /api/v1/rides/{id}/riders/{personId}/check-in` takes no body and answers the same shape.

- [ ] **Step 1: Write the failing request tests** in `api-v1-ride-pass.spec.ts`, seeding through the helpers `e2e/ride-pass.spec.ts` and `e2e/api-v1-rides*.spec.ts` already use:
  - a rider's family member gets a code and a QR for a confirmed ride; the QR decodes to the code (decode with `jsqr`, which the repo already has, or compare against `qrcode` drawn from the code); the driver gets "not found" for the same ride's passes; a member of another community, a person with the wrong community header and Support View get "not found";
  - scan: before On My Way is refused with the library's "not started" words; after On My Way the assigned driver's scan answers `checked_in` with the rider's name and `ridersLeft`; the same code again answers `already` and writes no second status event and queues no second alert; a different signed-in driver is refused with no name in the answer; a code for a ride outside its window is refused; garbage, an empty string and a 401-character string are refused or `bad_request` without a server error;
  - after check-in, `GET passes` returns `code: null`, `qr: null` and `checkedInAt`;
  - the riders list shows only the caller's own rides that are happening now, and `needsPass` for a Verified Pickup rider;
  - check-in by name works for a rider who does not need a pass, is refused with the library's "needs pass" words for one who does, and is refused for a rider not on that ride;
  - a badge code scanned by the assigned driver checks the rider in (when Verified Pickup is not required).
- [ ] **Step 2: Run them.** Run: `/home/claude/devdb/e2e.sh api-v1-ride-pass`. Expected: FAIL, routes not found.
- [ ] **Step 3: Implement `ride-pass.ts` and the four routes.** `GET` routes use `rideRoute` with `organization: true`. The two writes are safe to repeat by their own rules (`already`), so they take no `Idempotency-Key`: use `v1` with their own limit of 60 a minute for each account (one shared bucket for scan and check-in), and say so in the docs. The QR is drawn with `qrcode` at error correction level M and a 4 module quiet zone. Library errors map through `ride-errors.ts`; add rows only for wording the table lacks, and extend its drift test.
- [ ] **Step 4: Unit test the mapper** in `api-v1-ride-pass.test.ts`: every field of each answer is picked by name (an extra library field never leaks), and a refusal never carries `riderName`.
- [ ] **Step 5: Add the schemas, OpenAPI entries, method table rows and mobile types; refresh the fixture.**
- [ ] **Step 6: Run everything.** Run: `npm test`, `npm run typecheck`, `npm run db:check-sql`, then the v1 specs with the gate open and closed. Expected: PASS.
- [ ] **Step 7: Commit.**

### Task 2: The Two-Sided Pickup Check

**Files:**
- Create: `apps/web/src/lib/api-v1/pickup-check.ts`
- Create: `apps/web/src/app/api/v1/rides/[id]/pickup-check/route.ts` (`GET`, `POST`)
- Create: `apps/web/src/app/api/v1/rides/[id]/pickup-check/confirm/route.ts` (`POST`)
- Modify: `apps/web/src/lib/api-v1/schemas.ts`, `openapi.ts`, `route-methods.ts`, `ride-errors.ts`
- Modify: `apps/mobile/src/api/types.ts`, the OpenAPI fixture
- Test: `apps/web/e2e/api-v1-ride-pass.spec.ts`

**Interfaces:**
- Consumes: `getRidePickupHandshake`, `startPickupHandshake`, `confirmPickupHandshake` from `src/lib/pickup-handshake.ts`.
- Produces: one pinned shape, `pickupCheck = { required, mode, check }`, where `check` is null or `{ id, color, word, icon, status: "pending" | "driver_confirmed" | "passenger_confirmed" | "verified" | "expired", expiresAt, myRole: "driver" | "rider", iConfirmed, theyConfirmed }`.
  - `GET /api/v1/rides/{id}/pickup-check` answers it.
  - `POST /api/v1/rides/{id}/pickup-check` starts a check, or returns the one already open, and answers it. The library's token and four digit code are never returned.
  - `POST /api/v1/rides/{id}/pickup-check/confirm` confirms for the caller's side and answers it with the dashboard, as the status route does (`{ pickupCheck, dashboard }`), because a verified check can move the ride to Picked Up.

- [ ] **Step 1: Write the failing request tests:** the driver starts a check once the ride is On My Way; the rider's guardian reads the same color, word and icon; each side confirms; after both, the status is `verified` and an Arrived ride is Picked Up in the dashboard; one side confirming twice changes nothing; starting twice returns the same check; before On My Way, and in a community with pickup checks off and no guardian requiring them, the start is refused with the library's words; someone not on the ride, another community and Support View get "not found"; an expired check answers `expired` and a new one can be started; the answer never contains a token or a code.
- [ ] **Step 2: Run them.** Expected: FAIL, routes not found.
- [ ] **Step 3: Implement.** Use `rideRoute` with `organization: true`. Before calling the library, check the ride is the caller's own through the caller's overview the way the status route does (`callersRow`), so the library's own errors cannot be used to probe ride IDs, and so the community header is honored (the library takes no scope). Both writes are safe to repeat; give them the `repeat` answer that reads the check again.
- [ ] **Step 4: Run everything, as in Task 1.** Expected: PASS.
- [ ] **Step 5: Commit.**

### Task 3: The Wallet Pass

**Files:**
- Create: `apps/web/src/lib/wallet/config.ts` (`walletMode()`, `walletProblems()`)
- Create: `apps/web/src/lib/wallet/signed-data.ts` (`signDetached(content: Buffer, signer: { certPem, keyPem }, extraCertsPem: string[]): Buffer`)
- Create: `apps/web/src/lib/wallet/stored-zip.ts` (`storedZip(files: { name: string; data: Buffer }[]): Buffer`)
- Create: `apps/web/src/lib/wallet/pass.ts` (`buildRidePass(input): Buffer`)
- Create: `apps/web/src/lib/wallet/art.ts` (the pass's icon and logo, as base64 constants made from brand art already in the repo)
- Create: `apps/web/src/lib/api-v1/wallet-link.ts`
- Create: `apps/web/src/app/api/v1/rides/[id]/passes/[personId]/wallet-link/route.ts` (`POST`)
- Create: `apps/web/src/app/api/wallet-pass/[ticket]/route.ts` (`GET`, outside v1: a browser fetches it)
- Modify: `apps/web/src/lib/ride-passes.ts` (one exported function that returns one rider's pass for a ride, with the same checks as `getRidePasses`)
- Modify: `apps/web/src/lib/platform-health.ts` (a Wallet Passes line, names only, as the Apple Push line does)
- Modify: `apps/web/config/env.schema.example.ts`, `apps/web/src/lib/api-v1/schemas.ts`, `openapi.ts`, `route-methods.ts`
- Test: `apps/web/tests/wallet-pass.test.ts`, `apps/web/e2e/api-v1-ride-pass.spec.ts`

**Interfaces:**
- Consumes: Task 1's pass mapper; `takeToken` or `createAccountLimit` from `rate-limit.ts`; the Redis client the v1 code already uses.
- Produces:
  - `walletMode(): "on" | "off"` and `walletProblems(): string[]` (setting names and plain reasons, never a value).
  - `buildRidePass({ serial, code, pickupAt, closesAt, riderNumber, riderCount }): Buffer`, a `.pkpass`.
  - `POST /api/v1/rides/{id}/passes/{personId}/wallet-link` answers `{ url, expiresAt }`. Limit: 20 an hour for each account.
  - `GET /api/wallet-pass/{ticket}` answers the pass once with `Content-Type: application/vnd.apple.pkpass`, `Content-Disposition: attachment; filename="ride-pass.pkpass"` and `Cache-Control: no-store`, or 404.

**What a pass is** (Apple's "Building a Pass"): a zip of `pass.json`, the images, `manifest.json` (the SHA-1 of every other file) and `signature` (a PKCS #7 detached signature of the manifest made with the Pass Type ID certificate's key, with Apple's WWDR intermediate certificate included). Read Apple's page and the `Pass` reference before writing `pass.json`; do not rely on memory for key names.

- [ ] **Step 1: Write the failing unit tests** in `wallet-pass.test.ts`. The tests make a throwaway chain at run time with the `openssl` command line tool (a root, an intermediate standing in for WWDR, and a leaf with an RSA 2048 key), and skip with a clear message if `openssl` is not on the path:
  - `signDetached` output verifies with `openssl cms -verify -binary -inform DER -content <manifest> -CAfile <root>` and fails to verify when one byte of the content changes;
  - `storedZip` output lists and extracts with `unzip` (or Python's `zipfile`), byte for byte, with correct CRC-32 values;
  - `buildRidePass` output holds exactly `pass.json`, `manifest.json`, `signature`, `icon.png`, `icon@2x.png`, `icon@3x.png`, `logo.png`, `logo@2x.png`; every manifest hash matches its file; the signature verifies over `manifest.json`;
  - `pass.json` has exactly the pinned keys: `formatVersion` 1, `passTypeIdentifier`, `teamIdentifier`, `serialNumber`, `organizationName` "BandWagon", `description` "BandWagon Ride Pass", `logoText` "BandWagon", `sharingProhibited` true, one QR barcode whose message is the code, `relevantDate` and a pickup time field when there is a pickup time, `expirationDate` when the window closes, a `generic` style with the primary field "Ride Pass" and, when a family has more than one rider on the ride, "Rider 1 of 2"; and nothing else. A name, title, address or place passed in by mistake cannot appear because the builder takes none;
  - `walletMode()` is off for each missing or malformed setting, and `walletProblems()` names it without a value; a key that is not PEM, a certificate whose subject does not carry the pass type ID, and an expired certificate are each a named problem;
  - no error thrown by any of these contains key or code text.
- [ ] **Step 2: Run them.** Run: `npm test`. Expected: FAIL, modules not found.
- [ ] **Step 3: Implement the four wallet modules.** `signed-data.ts` writes the DER by hand: SignedData version 1, SHA-256 digest, the signer and extra certificates, one SignerInfo by issuer and serial number (read from the certificate's DER), signed attributes (content type, signing time, message digest), RSA signature over the attribute set. `stored-zip.ts` writes local headers, a central directory and the end record with no compression. `pass.ts` picks the words and fields; the serial number is a keyed hash of the pass row's ID, never the code. `art.ts` embeds PNGs made from brand art already in the repo at the sizes Apple lists; no new artwork.
- [ ] **Step 4: Write the failing request tests** for the link: off answers `not_allowed` with the pinned words; on (settings set for the test from the throwaway chain) the rider's family member gets a link, the first `GET` returns a `.pkpass` whose barcode message equals the pass's code, and the second `GET` is 404; a link older than 60 seconds is 404; the driver, another community, Support View and a pass that is used or over get the same refusals as `GET passes`; a malformed ticket is 404; the 21st link in an hour is `rate_limited`; the pass's `pass.json` names no one.
- [ ] **Step 5: Implement the link and download routes.** The pass is built when the link is made, under the caller's session, and kept in Redis for 60 seconds under a hash of a 32 byte random ticket; the download reads and deletes it in one step. The download route sets no cookie, reads none, takes no bearer token and writes nothing personal to a log. `walletReady` in Task 1's answer now follows `walletMode()`.
- [ ] **Step 6: Platform Health.** The Wallet Passes line lists `walletProblems()` when `WALLET_MODE` is set, to platform roles only, never on the public health route. Test the serialized output for names only.
- [ ] **Step 7: Run everything, as in Task 1.** Expected: PASS.
- [ ] **Step 8: Commit.**

### Task 4: Deploy Settings, Docs and the Checklist

**Files:**
- Modify: `docker-compose.coolify.staging.yml`, `docker-compose.coolify.ha.yml`, `docker-compose.coolify.example.yml` and the test that reads them
- Modify: `docs/API-V1.md` (a "Ride Pass" section and "Before Wallet Passes Are Turned On"), `docs/RIDE-PASSES.md` (What's Next, and a short "In the iPhone App" section), `docs/COOLIFY.md`, `docs/operations/STAGING.md`, `CHANGELOG.md`
- Modify: this plan (a "Changed During the Build" section at its end)

- [ ] **Step 1: Pass the settings through.** `WALLET_MODE`, `WALLET_PASS_TYPE_ID`, `WALLET_PASS_CERT`, `WALLET_PASS_KEY` and `WALLET_WWDR_CERT`, for every service that runs app code, in each file's own style, with no value in git. Extend the compose test: exactly one blank pass-through for each, in each file.
- [ ] **Step 2: Write "Before Wallet Passes Are Turned On"** in `docs/API-V1.md`, in order: register a Pass Type ID; make a key and a certificate request on your own computer; create the Pass Type ID certificate and download it; download Apple's WWDR intermediate certificate (the one that issued yours; G4 at the time of writing); turn each into PEM text; set the five settings in Coolify (the key as run time only and multiline, never in git, a chat, an issue or a screenshot); deploy; read the Wallet Passes line in Platform Health; add a pass from the app and scan it; how to turn it off again. Say what the certificate's yearly expiry means and where it shows. "Apple's screen may word this differently."
- [ ] **Step 3: Write the "Ride Pass" section**: each route, its answer, its limit, that scan and check-in are safe to repeat, what a refusal says, and what is never returned.
- [ ] **Step 4: Run** `npm test` and `npm run typecheck`. Expected: PASS.
- [ ] **Step 5: Commit.**

## Done When

A script signed in as a family member reads a pass for a confirmed ride; signed in as the assigned driver it scans the code and gets the rider's name; the same code again answers "already"; a different driver, a pass for another ride, a pass outside its window and a pass before On My Way are each refused with no name. With the throwaway certificate, a Wallet link returns a pass once that verifies with `openssl` and names no one.

## Not in This Plan

- The iPhone screens (Phase 5B).
- Making, printing or replacing a badge from the app.
- Updating or recalling a Wallet pass after it is added (no pass web service). A used or finished pass is refused by the scan.
- Phone to phone NFC (design doc section 7).
- A Google Wallet pass, or anything for Android.

## Changed During the Build

Where these differ from the text above, these are what was built.

- The passes and riders answers carry `eventStartsAt` and `eventAllDay`, and `pickupAt` is null for an untimed all-day event.
- `GET /api/v1/rides/{id}/passes/status` says who is in, with no code and no picture. An app shows the pass from one read of `/passes` and watches for the check-in with this one.
- A scan isn't limited to the header's community. A pass or badge works for any ride the caller drives, as on the main website.
- A badge scan looks only at rides in communities the driver is in.
- Check-in by name goes to the library only for a ride the caller drives in the header's community. Any other ride gets the library's "not on your ride" refusal.
- The pickup check is offered only to the driver, the ride's first rider, that rider's guardian and a trusted adult who asked for the ride and can currently see that rider's ride details.
- `GET` and start answer `{ pickupCheck }`.
- A confirm takes `{ checkId }`, the check on the person's screen, and counts only when that is the ride's newest check.
- `pickupCheck` carries `riderPersonId`, the ride's first rider, so an app offers the check beside that rider only.
- Confirming an already verified check answers 200 and writes nothing.
- A start after a verified check answers that check.
- `confirmPickupHandshake` does its reads on the connection it already holds.
- Review Focus 4 was wrong to say a saved Wallet pass is refused once its holder loses the right to show it. The code is the pass, and only the assigned driver's scan counts. What the task owns is that such a person can no longer make a link.
- The Wallet Passes health line lives in `src/lib/wallet/health.ts`.
- `walletReady` is true only when Wallet passes are on and `REDIS_URL` is set.
- The pass uses `relevantDates`.
- The signature digest is a setting, `WALLET_SIGNATURE_DIGEST`.
