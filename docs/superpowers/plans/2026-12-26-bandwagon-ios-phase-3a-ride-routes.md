# BandWagon - iOS Phase 3A: Ride Routes Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The server routes the iPhone app needs for rides: see events and rides, ask for a ride, offer seats, accept an offer, waitlists, trusted adults and the ride day buttons.

**Architecture:** All server work, inside `apps/web`, on top of `/api/v1` from Phases 1 and 2A. Every route is a thin layer over the functions the website already calls (`src/lib/product.ts`, `ride-lifecycle.ts`, `ride-waitlists.ts`, `household-delegates.ts`). No ride, safety or privacy rule is written twice. What changes is the shape: the app gets short, named lists with only the fields it shows, never whole database rows.

**Tech Stack:** Next.js 15 route handlers, TypeScript, PostgreSQL, Redis, zod. No new runtime dependency.

**Spec:** [docs/superpowers/specs/2026-12-25-bandwagon-ios-design.md](../specs/2026-12-25-bandwagon-ios-design.md), sections 2, 5 and 8.

**Companion plan:** [Phase 3B: Rides in the App](2026-12-26-bandwagon-ios-phase-3b-rides-in-the-app.md) builds the screens against these routes.

**Stacked on:** `feat/ios-phase-2b-shell` (pull requests #72 and #73).

## Global Constraints

- Every Phase 1 and 2A constraint still binds: bearer only, app and website sessions kept apart, the community header checked before anything else, one problem shape, private headers, per-account limits (never per network address), strict request schemas, an OpenAPI entry and a `route-methods.ts` entry for every route, and every v1 route export being `runtime`, `dynamic` or a `v1(` wrapper call.
- A v1 ride route calls the same library function the website calls for that action, with the signed-in identity and the header's community as `organizationScopeId`. No rule about who may do what is added, removed or copied into a route.
- The website's behavior does not change. Nothing in `src/lib/product.ts`, `ride-lifecycle.ts`, `ride-policy.ts`, `ride-waitlists.ts`, `household-delegates.ts` or `child-access.ts` changes its meaning. A helper may be extracted when both callers then share it.
- Responses are allow-lists. No route returns a whole database row (`select *` results never reach the phone). Every response has a strict zod schema in `schemas.ts`, and a field not in the schema is not sent.
- Exact addresses, coordinates and private location notes appear in one route only: the audited location view (Task 4). Every other response carries the generalized area at most.
- An ID that belongs to another community, another family or nobody answers the same `not_found`, byte for byte.
- Library errors reach the phone as plain words through one mapping (Task 1). An unmapped error answers `server_problem` and is reported. Raw error text from the library is never sent unless the mapping names it.
- Every write route is limited to 60 a minute per account, in its own bucket, on top of the general limit. A repeat of a write that already took effect (the same status again, the same offer accepted again) answers 200 with the current state, not an error.
- Nothing personal in logs, reports or audit metadata beyond what the library already records.
- New request-API tests go in `apps/web/e2e/api-v1-rides.spec.ts`, not the existing `api-v1.spec.ts`. They run with the local test services and pass with the gate open and closed (these routes need a session, not the gate).
- `npm test`, `npm run typecheck`, `npm run db:check-sql`, `npm run db:verify` and both v1 route specs pass after every task.
- Docs use Title Case headings, plain English and no em dashes. Each task updates `CHANGELOG.md`, `docs/API-V1.md` and the OpenAPI route table.

## Review Focus

1. A person in two communities sends a ride ID from community A with community B's header: `not_found`, and nothing about the ride changes. (Tasks 2 to 6, each route)
2. A parent acts for their own child and a stranger sends the same request with the child's ID: the stranger gets the same refusal as for a made-up ID, with no hint the child exists. (Tasks 2, 3, 5)
3. Two taps on "On My Way" arrive together: one status change, one set of alerts, both answers 200. (Task 4)
4. An event marked for one group or kept private does not appear in the overview of a member outside it. (Task 1)
5. A driver who is not cleared to drive in this community offers a ride: a plain refusal that says where to finish driver setup, never a 500. (Task 3)

---

### Task 1: The Ride Overview and Error Words

**Files:**
- Create: `apps/web/src/lib/api-v1/rides-overview.ts`, `apps/web/src/lib/api-v1/ride-errors.ts`
- Modify: `apps/web/src/app/api/v1/dashboard/route.ts`, `apps/web/src/lib/api-v1/schemas.ts`, `apps/web/src/lib/api-v1/openapi.ts`
- Create: `apps/web/tests/api-v1-rides-overview.test.ts`, `apps/web/tests/api-v1-ride-errors.test.ts`, `apps/web/e2e/api-v1-rides.spec.ts`

**Interfaces:**
- Produces:
  - `rideOverview(identity: SessionIdentity, organizationId: string): Promise<RideOverview>`, built from `getProductDashboard(identity, organizationId)` and mapped field by field. `GET /api/v1/dashboard` returns `{ dashboard: RideOverview }`; its schema stops being an open record.
  - `RideOverview` keys: `people` (those the person may ask for: `id`, `displayName`, `isSelf`), `events` (`id`, `title`, `locationName`, `startsAt`, `endsAt`, `allDay`), `requests` (the family's: `id`, `publicRef`, `eventId`, `eventTitle`, `passengerPersonId`, `passengerName`, `direction`, `seatsNeeded`, `status`, `requestedPickupAt`, `pickupArea`, `dropoffArea`, `needsApproval`, `offers[]` with `id`, `driverName`, `status`, `seatsOffered`, `proposedPickupAt`), `rides` (`id`, `eventTitle`, `eventStartsAt`, `status`, `role` of `driver` or `rider`, `driverName`, `passengerNames[]`, `remainingSeats`, `pickupVerificationRequired`, `pickupLocationId`, `dropoffLocationId`, `nextStatuses[]`, and for the driver `waitlist[]`), `waitlists`, `carpools`, `openRequests` (for drivers: `id`, `publicRef`, `eventTitle`, `eventStartsAt`, `direction`, `seatsNeeded`, `requestedPickupAt`, `passengerName`, `pickupArea`), `driver` (`ready: boolean`, `setupUrl` when not ready)
  - `nextStatuses` comes from `canTransitionRide` and `canActorTransitionRide` in `ride-policy.ts`, so the phone never decides which buttons are allowed
  - Events are limited to those the member may see: `organization` visibility always, `group` visibility only for members of that group, `private` never. `people` is limited to people who belong to this community.
  - `rideProblem(error: unknown): V1Problem | null`: a table from the library's known error messages to a v1 code and plain words (for example "Ride not found" to `not_found`; "Person is not authorized to update this ride" to `not_found`; "Verified pickup is required before marking this rider picked up" to `not_allowed` with "This Pickup Needs to Be Checked First"). Returns null for anything not in the table.
  - `rideRoute(options, fn)`: a thin helper over `v1(...)` that applies the 60 a minute write limit and passes thrown errors through `rideProblem`

- [ ] **Step 1: Write the failing tests.** Unit: the mapper drops every field not on the list (feed it a row with `pickup_address`, `notes`, `created_by_person_id` and assert none survive); `nextStatuses` for each status and for driver, rider and guardian; each known library message maps to its code; an unknown message returns null. Route: the overview for a seeded family matches the schema exactly; a `group` event is absent for a non-member and present for a member; a `private` event is absent; a person from the family's other community is absent from `people`; another community's header answers `not_allowed` as today.
- [ ] **Step 2: Run and watch them fail.**
- [ ] **Step 3: Implement.** Read `src/lib/events.ts` and the group membership tables for the visibility rule the website's own event pages use, and reuse that query or helper.
- [ ] **Step 4: Run all suites and both route specs. Expected: PASS.**
- [ ] **Step 5: Commit.** `feat(web): give the app a pinned ride overview and plain error words`

---

### Task 2: Ask for a Ride

**Files:**
- Create: `apps/web/src/app/api/v1/ride-requests/route.ts`, `apps/web/src/app/api/v1/ride-requests/[id]/approval/route.ts`
- Modify: schemas, OpenAPI, `route-methods.ts`, `e2e/api-v1-rides.spec.ts`

**Interfaces:**
- Consumes: `createUserRideRequest`, `approveRideAsCurrentUser` from `src/lib/product.ts`; `rideRoute`, `rideOverview` from Task 1.
- Produces:
  - `POST /api/v1/ride-requests` body `{ eventId?, passengerPersonId, direction, seatsNeeded?, requestedPickupAt?, pickupNote?, dropoffNote?, pickupAddress?, dropoffAddress? }` (`direction` one of `to_event`, `from_event`, `round_trip`, `other`; `seatsNeeded` 1 to 8; notes at most 500 characters; addresses at most 300)
  - `POST /api/v1/ride-requests/{id}/approval` body `{ approve: boolean }`
  - Both answer `{ dashboard: RideOverview }` so the phone redraws from one answer

- [ ] **Step 1: Write the failing route tests.** A parent asks for their child and the request appears in the overview; a stranger asking for that child gets the same answer as a made-up person ID; an event from another community is refused; a request that needs a guardian's approval shows `needsApproval`, and approving it clears that; an address sent with the request is never in any answer; the 61st write in a minute answers 429.
- [ ] **Step 2: Run and watch them fail. Step 3: Implement. Step 4: Run all suites. Commit.** `feat(web): add v1 routes to ask for a ride and approve a request`

---

### Task 3: Offer Seats and Accept an Offer

**Files:**
- Create: `apps/web/src/app/api/v1/ride-requests/[id]/offers/route.ts`, `apps/web/src/app/api/v1/ride-requests/[id]/offers/[offerId]/accept/route.ts`
- Modify: schemas, OpenAPI, `route-methods.ts`, `ride-errors.ts`, `e2e/api-v1-rides.spec.ts`

**Interfaces:**
- Consumes: `offerRideAsCurrentUser`, `acceptOfferAsCurrentUser`.
- Produces:
  - `POST /api/v1/ride-requests/{id}/offers` body `{ seatsOffered?, note?, proposedPickupAt? }`
  - `POST /api/v1/ride-requests/{id}/offers/{offerId}/accept` (no body)
  - Driver readiness refusals from `driver-eligibility.ts` map to `not_allowed` with "Finish Your Driver Setup on the Website First"
  - Accepting an already accepted offer answers 200 with the overview

- [ ] **Step 1: Write the failing route tests.** A cleared driver offers and the family sees the offer; a driver who is not cleared gets the plain refusal; a driver cannot offer on their own family's request if the library refuses it (mirror what the website does); the family accepts and a ride appears for both sides; accepting twice is 200 both times with one ride; another family cannot accept; another community's header gives `not_found`.
- [ ] **Step 2: Run and watch them fail. Step 3: Implement. Step 4: Run all suites. Commit.** `feat(web): add v1 routes to offer seats and accept an offer`

---

### Task 4: Ride Day

**Files:**
- Create: `apps/web/src/app/api/v1/rides/[id]/status/route.ts`, `apps/web/src/app/api/v1/rides/[id]/seats/route.ts`, `apps/web/src/app/api/v1/locations/[id]/view/route.ts`
- Modify: schemas, OpenAPI, `route-methods.ts`, `ride-errors.ts`, `e2e/api-v1-rides.spec.ts`

**Interfaces:**
- Consumes: `transitionRideAsCurrentUser`, `updateRideSeatsAsCurrentUser`, `viewRideLocation`.
- Produces:
  - `POST /api/v1/rides/{id}/status` body `{ toStatus, reason? }` (`toStatus` one of `driver_en_route`, `arrived`, `picked_up`, `completed`, `cancelled`, `no_show`; `reason` at most 300 characters). Sending the status the ride already has answers 200 with the overview and sends no alerts.
  - `PUT /api/v1/rides/{id}/seats` body `{ seats }` (1 to 8)
  - `POST /api/v1/locations/{id}/view` body `{ rideId? }` answers `{ location: { label, address, latitude?, longitude? } }` exactly as the website's `view_location` does, with the same audit row. Limited to 30 an hour per account. This is the only route that returns an exact address.

- [ ] **Step 1: Write the failing route tests.** The driver walks a ride through On My Way, Arrived, Picked Up and Complete, and the rider's overview follows; a rider cannot send a driver-only status; `picked_up` on a ride that needs a checked pickup answers `not_allowed` with the Task 1 words; two identical status calls fired together give two 200s, one status change and one notification row; a status that skips a step is `bad_request`; the location view writes one audit row and refuses a person with no tie to the ride with `not_found`; the 31st location view in an hour is 429.
- [ ] **Step 2: Run and watch them fail. Step 3: Implement. Step 4: Run all suites. Commit.** `feat(web): add v1 ride day routes`

---

### Task 5: Waitlists

**Files:**
- Create: `apps/web/src/app/api/v1/rides/[id]/waitlist/route.ts`, `apps/web/src/app/api/v1/waitlist-entries/[id]/route.ts`, `apps/web/src/app/api/v1/waitlist-entries/[id]/standby/route.ts`
- Modify: schemas, OpenAPI, `route-methods.ts`, `ride-errors.ts`, `rides-overview.ts`, `e2e/api-v1-rides.spec.ts`

**Interfaces:**
- Consumes: `joinWaitlistAsCurrentUser`, `leaveWaitlistAsCurrentUser`, `respondToStandbyOfferAsCurrentUser`.
- Produces:
  - `POST /api/v1/rides/{id}/waitlist` body `{ passengerPersonId }`
  - `DELETE /api/v1/waitlist-entries/{id}`
  - `POST /api/v1/waitlist-entries/{id}/standby` body `{ accept: boolean }`
  - The overview's `waitlists` (`id`, `rideId`, `eventTitle`, `passengerName`, `position`, `status`, `standbyOfferExpiresAt`) and `carpools` (`rideId`, `eventTitle`, `eventStartsAt`, `driverName`, `remainingSeats`, `waitlistLength`) lists are pinned here

- [ ] **Step 1: Write the failing route tests.** Join, see the position, leave; a standby offer is accepted and becomes a seat; declining passes it on; joining twice is 200 with one entry; another family's entry is `not_found`; a stranger cannot join for someone else's child.
- [ ] **Step 2: Run and watch them fail. Step 3: Implement. Step 4: Run all suites. Commit.** `feat(web): add v1 waitlist routes`

---

### Task 6: Trusted Adults

**Files:**
- Create: `apps/web/src/app/api/v1/trusted-adults/route.ts`, `apps/web/src/app/api/v1/trusted-adults/[id]/status/route.ts`, `apps/web/src/app/api/v1/trusted-adults/invitations/[id]/route.ts`
- Modify: schemas, OpenAPI, `route-methods.ts`, `ride-errors.ts`, `e2e/api-v1-rides.spec.ts`

**Interfaces:**
- Consumes: `getHouseholdDelegates`, `setDelegateStatus`, `cancelDelegateInvitation`, and the invite function the website's `api/household/delegates` route calls for its `invite` action, unchanged.
- Produces:
  - `GET /api/v1/trusted-adults` answers `{ trustedAdults: [...], invitations: [...] }` with only what the website's household page shows (name, which children, what they may do, status; for an invitation, when it was sent and when it ends, never its token)
  - `POST /api/v1/trusted-adults` with the same fields the website's invite takes. Limited to 10 an hour per account, since it sends a message to another person.
  - `POST /api/v1/trusted-adults/{id}/status` body `{ status }` (`active`, `paused` or `revoked`)
  - `DELETE /api/v1/trusted-adults/invitations/{id}`
  - Accepting an invitation stays on the website. The app never handles an invitation token.

- [ ] **Step 1: Write the failing route tests.** A guardian lists, invites, pauses, resumes and revokes; a paused adult's ride action for the child is refused by the library and reaches the phone as `not_allowed`; a non-guardian cannot invite for someone else's child; no answer contains an invitation token; the 11th invite in an hour is 429.
- [ ] **Step 2: Run and watch them fail. Step 3: Implement. Step 4: Run all suites. Commit.** `feat(web): add v1 trusted adult routes`

---

### Task 7: The Whole Ride, and Carry-Over Fixes

**Files:**
- Modify: `apps/web/e2e/api-v1-rides.spec.ts`, `apps/web/src/lib/error-monitoring-policy.ts`, `apps/web/src/lib/api-v1/sign-in-limits.ts`, `apps/web/src/lib/app-attest/store.ts`, `.github/workflows/web-build.yml`, `apps/web/tests/ci-workflows.test.ts`
- Create: `apps/web/tests/api-v1-fixture-drift.test.ts`
- Modify: `docs/API-V1.md`, `docs/TEST_AUTOMATION.md`, `CHANGELOG.md`

**Interfaces:**
- Produces:
  - One route test that is the plan's Done When: two accounts in one community run a full ride through v1 only (ask, offer, accept, On My Way, Arrived, Picked Up, Complete) and a third account in another community is refused at every step with `not_found` or `not_allowed`
  - The same ride run half through v1 and half through the website's `api/product` route, proving app to web
  - Carried from Phase 2A's review: report redaction leaves runs of only lowercase letters and underscores alone, so database constraint names stay readable; a Redis failure in the gate's challenge store shorter than three in a row leaves one log line; sign-in counters report once per outage, not once per request
  - A CI step that runs both v1 route specs over HTTP with the gate open, on a server labelled as a test deployment (the same label rule `integrityMode` uses), so the open-gate tests stop being skipped in CI
  - A test that fails when `buildOpenApiDocument()` differs from `apps/mobile/__tests__/fixtures/openapi.json`, with the command to refresh the fixture in its failure message. The fixture is refreshed in this task.

- [ ] **Step 1: Write the failing tests** for each bullet.
- [ ] **Step 2: Run and watch them fail. Step 3: Implement. Step 4: Run all suites and both route specs in both gate modes. Commit.** `feat(web): prove a whole ride through v1 and close the Phase 2A carry-overs`

---

## Done When

- A script signed in as two accounts completes a full ride through v1, and a third account in another community can do nothing to it.
- The same ride works half through v1 and half through the website.
- No v1 answer contains an exact address except the audited location view.

## Not in This Plan

- The app's screens: Phase 3B.
- The pickup check (QR, four digit code, Wallet): Phase 5. A ride that needs a checked pickup answers `not_allowed` on Picked Up until then, and the pickup is confirmed on the website.
- Route Assist, match refresh and event proposals: the app does not show them in its first release.
- Push alerts: Phase 4. Ride actions already queue the website's alerts through the same router.
