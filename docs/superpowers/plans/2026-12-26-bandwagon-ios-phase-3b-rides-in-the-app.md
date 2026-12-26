# BandWagon - iOS Phase 3B: Rides in the App Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A family asks for a ride, a driver offers and drives it, and both follow it on ride day, all inside the iPhone app.

**Architecture:** All app work, inside `apps/mobile`, against the ride routes from Phase 3A. One small store holds the ride overview for the community on screen. Every action posts, takes the fresh overview from the answer and redraws. The phone decides nothing: which buttons show comes from the server's `nextStatuses`, and every rule stays on the server.

**Tech Stack:** Expo SDK 58, Expo Router, TypeScript, jest-expo, @testing-library/react-native 14. No new package unless a task names it.

**Spec:** [docs/superpowers/specs/2026-12-25-bandwagon-ios-design.md](../specs/2026-12-25-bandwagon-ios-design.md), sections 1, 5 and 8.

**Depends on:** [Phase 3A](2026-12-26-bandwagon-ios-phase-3a-ride-routes.md) on this same branch stack. Tasks 1 to 6 are built against a fake server in tests. Task 7's guide needs the real one on staging.

## Global Constraints

- Every Phase 2B constraint still binds: exact version pins for new packages, no analytics or tracking packages, no over-the-air updates, the token only in the Keychain, every string through `t(key)` with Title Case labels, standard iPhone controls, 44-point targets, a label and role on every control, every screen scrolling at the largest text size, light and dark, and the offline and unavailable screens.
- Nothing about rides is saved on the phone. The overview, a typed address, a note and a revealed pickup address live in memory only and are gone when the app closes or locks. No ride data goes into the Keychain, a file, or a problem report.
- An exact address is shown only after the person taps to see it, comes from the server's location view route, is never logged, and is dropped from memory when the screen closes.
- The phone never decides what is allowed. Buttons come from the server's `nextStatuses`, `needsApproval`, `driver.ready` and similar fields. A refusal from the server is shown in the server's plain words.
- Every action button is disabled while its request is in flight, so a double tap sends one request. After any action the screen redraws from the overview in the answer.
- Everything a signed-in screen does goes through `authedRequest`, which already refuses while locked or signed out.
- A child's name appears only inside the app to that child's own family, their trusted adults and the matched driver, exactly as the server sends it. Never in a notification, a report, a log, a URL or the app switcher cover.
- `npm test` and `npm run typecheck` in `apps/mobile` pass after every task, and the accessibility sweep covers every new screen and state. Mobile Check stays green. No Mac runners.
- Docs use Title Case headings, plain English and no em dashes. Each task updates `CHANGELOG.md` and `apps/mobile/README.md`.

## Review Focus

1. The app locks, or the session ends, while a ride action is in flight: nothing from the answer is shown, no second request is made, and after unlocking the screen shows the server's current state. (Task 1)
2. The person switches community while an action or a load for the old one is still out: its answer never lands in the new community's screen. (Task 1)
3. Two taps on On My Way, or a tap during a slow network: one request, one status change, and the button cannot be pressed again until the answer is in. (Task 4)
4. A revealed pickup address is still on screen when the app goes to the background: the app switcher cover hides it when the lock is on, and it is gone from memory after the screen closes. (Task 4)
5. A driver who is not cleared, a ride that needs a checked pickup, and a full carpool each show a clear next step, never a dead button or a raw error. (Tasks 3, 4, 5)

---

### Task 1: The Ride Store and Carry-Over Fixes

**Files:**
- Modify: `apps/mobile/src/api/types.ts`, `apps/mobile/src/home/dashboard.ts`, `apps/mobile/src/app/(app)/home.tsx`, `apps/mobile/src/api/client.ts`, `apps/mobile/src/components/StateScreen.tsx`, `apps/mobile/src/integrity/attest.ts`, `apps/mobile/src/reporting/useFailureWords.ts`
- Create: `apps/mobile/src/rides/store.ts`, `apps/mobile/src/rides/useRideAction.ts`, `apps/mobile/src/rides/format.ts`
- Create: `apps/mobile/__tests__/rides-store.test.tsx`; Modify: `apps/mobile/__tests__/shell.test.tsx`, `api-client.test.ts`, `api-types.test.ts`

**Interfaces:**
- Consumes: the pinned `RideOverview` from 3A Task 1 (through the refreshed OpenAPI fixture), `authedRequest`, `useSession`.
- Produces:
  - `types.ts`: `RideOverview` and its parts, checked against the fixture as the other types are
  - `useRides(): { overview: RideOverview | null; state: "loading" | "ready" | "offline" | "unavailable"; refresh(): Promise<void> }`, one shared store per community, used by Home and every Rides screen. It keeps Phase 2B's behavior: answers for a community that is no longer on screen are dropped, one refetch per return from the background, nothing fetched while locked or signed out. `src/home/dashboard.ts` becomes a thin reader of this store.
  - `useRideAction(): { run<T>(call: () => Promise<{ dashboard: RideOverview }>): Promise<boolean>; busy: boolean; words: string | null }`: sends one request at a time, puts the answer's overview into the store, turns a refusal into the server's words, reports only what `useFailureWords` already reports
  - `format.ts`: `rideTime(iso)`, `rideDay(iso)`, `directionLabel(direction)`, `statusLabel(status)`, all through the string catalog and the phone's locale
  - Carried from Phase 2B's review: a timed-out or refused request says "BandWagon Isn't Answering Right Now", and only a true network failure says "You're Offline"; `StateScreen` announces offline and unavailable to VoiceOver; Try Again on Home also rechecks the session, so someone removed from a community recovers; `attest.ts` keeps Apple's error code on the problem it throws so a report can carry it; a `server_problem` is reported by its code, not the server's sentence

- [ ] **Step 1: Write the failing tests.** Store: one fetch shared by two screens; a late answer for the previous community is dropped; an action's answer replaces the overview; an action in flight when the lock engages shows nothing and does not retry; `busy` blocks a second `run`; a refusal shows the server's words. Carry-overs: a timeout and a real network failure give different words; `StateScreen` sets the announcement; Try Again after `not_allowed` reloads the session; an attest failure's report carries Apple's code; a `server_problem` report carries the code only.
- [ ] **Step 2: Run and watch them fail. Step 3: Implement. Step 4: Run tests and typecheck.**
- [ ] **Step 5: Commit.** `feat(mobile): add the ride store and close the Phase 2B carry-overs`

---

### Task 2: The Rides Tab for Families

**Files:**
- Modify: `apps/mobile/src/app/(app)/rides.tsx` (becomes a folder: `rides/_layout.tsx`, `rides/index.tsx`)
- Create: `apps/mobile/src/app/(app)/rides/ask.tsx`, `rides/request/[id].tsx`
- Create: `apps/mobile/src/rides/api.ts` (one function per ride route), `apps/mobile/src/components/rides/` (`EventRow`, `RequestCard`, `OfferRow`, `PersonPicker`)
- Create: `apps/mobile/__tests__/rides-family.test.tsx`

**Interfaces:**
- Consumes: `useRides`, `useRideAction`, 3A Tasks 2 and 3.
- Produces:
  - `rides/index.tsx`: a segmented control, "My Rides" and "Drive" (Drive is Task 3). My Rides lists Upcoming Events (tap one to ask for a ride to it), Requests (with their offers) and Rides (Task 4 fills the ride card's buttons).
  - `rides/ask.tsx`: who the ride is for (from `people`), the event or "Another Trip", direction, seats, pickup time, a pickup address and a note. "Ask for a Ride" posts and returns to the list.
  - `rides/request/[id].tsx`: the request, its offers with driver name, seats and pickup time, "Accept" on each offer, and "Approve" or "Not This Time" when `needsApproval` is set for a guardian
  - `api.ts`: `askForRide(input)`, `decideRequest(id, approve)`, `offerSeats(id, input)`, `acceptOffer(requestId, offerId)`, `setRideStatus(id, toStatus, reason?)`, `setRideSeats(id, seats)`, `viewLocation(id, rideId?)`, `joinWaitlist(rideId, passengerPersonId)`, `leaveWaitlist(entryId)`, `answerStandby(entryId, accept)`, `listTrustedAdults()`, `inviteTrustedAdult(input)`, `setTrustedAdultStatus(id, status)`, `cancelInvitation(id)`. Each is one `authedRequest` call and nothing else.

- [ ] **Step 1: Write the failing tests.** Empty states for no events, no requests and no rides; asking for a ride sends exactly the typed fields and shows the new request; a refusal shows the server's words and keeps what was typed; accepting an offer turns the request into a ride; the guardian's approve and decline; nothing typed is still in memory after the screen closes (the form state is gone on remount); large text and labels on all three screens.
- [ ] **Step 2: Run and watch them fail. Step 3: Implement. Step 4: Run tests and typecheck.**
- [ ] **Step 5: Commit.** `feat(mobile): let a family ask for a ride and accept an offer`

---

### Task 3: Drive

**Files:**
- Create: `apps/mobile/src/app/(app)/rides/drive.tsx` (the Drive segment's content), `rides/offer/[id].tsx`
- Create: `apps/mobile/src/components/rides/OpenRequestRow.tsx`, `DriverSetupCard.tsx`
- Create: `apps/mobile/__tests__/rides-drive.test.tsx`

**Interfaces:**
- Consumes: `openRequests`, `driver`, `rides` (role `driver`) from the overview; `offerSeats`.
- Produces:
  - Drive lists the driver's own upcoming rides first, then Open Requests in this community: event, day and time, direction, seats needed and the general pickup area. Never an exact address.
  - `offer/[id].tsx`: seats to offer, a pickup time and a note. "Offer a Ride" posts and returns.
  - When `driver.ready` is false: `DriverSetupCard` explains that driver setup is finished on the website, with a button that opens `driver.setupUrl` in the browser. The open requests list is hidden and no offer can be started.

- [ ] **Step 1: Write the failing tests.** A ready driver sees open requests and offers; the offer appears as pending; a driver who is not ready sees the setup card and no offer button; a server refusal for a driver the overview said was ready still shows the setup words; no exact address appears anywhere on these screens (assert against the fixture's address strings); large text and labels.
- [ ] **Step 2: Run and watch them fail. Step 3: Implement. Step 4: Run tests and typecheck.**
- [ ] **Step 5: Commit.** `feat(mobile): let a driver see open requests and offer seats`

---

### Task 4: Ride Day

**Files:**
- Create: `apps/mobile/src/app/(app)/rides/ride/[id].tsx`
- Create: `apps/mobile/src/components/rides/RideCard.tsx`, `RideDayButtons.tsx`, `AddressReveal.tsx`, `apps/mobile/src/rides/maps.ts`
- Create: `apps/mobile/__tests__/rides-day.test.tsx`

**Interfaces:**
- Consumes: `setRideStatus`, `setRideSeats`, `viewLocation`; the ride's `nextStatuses`, `role`, `pickupVerificationRequired`, `pickupLocationId`, `dropoffLocationId`.
- Produces:
  - `ride/[id].tsx`: who, when, the current status in words, and for the rider side a plain line for each step ("Your Driver Is on the Way", "Your Driver Has Arrived")
  - `RideDayButtons`: one button per entry in `nextStatuses`, labelled On My Way, I Have Arrived, Picked Up, Complete Ride, Mark No-Show and Cancel Ride. Cancel and No-Show ask first with a destructive confirm, and Cancel takes an optional reason. The main next step is the large button.
  - When Picked Up is refused because the pickup must be checked: the server's words, plus "Confirm the Pickup on the Website for Now", with a button that opens the ride on the website
  - `AddressReveal`: "Show Pickup Address" and "Show Drop-Off Address". On tap it calls `viewLocation`, shows the address, and offers "Open in Apple Maps" and "Open in Google Maps". The address is held in component state only and cleared when the screen loses focus.
  - `maps.ts`: `appleMapsUrl(address)` and `googleMapsUrl(address)`, built with `encodeURIComponent`, opened with `Linking.openURL`. Google's is offered only when `Linking.canOpenURL` says the app is there (add `comgooglemaps` to `LSApplicationQueriesSchemes` in `app.config.ts`).
  - The driver can change seats on a confirmed ride with a stepper

- [ ] **Step 1: Write the failing tests.** Buttons match `nextStatuses` exactly for each status and role; a tap disables the button until the answer lands and a second tap sends nothing; the checked-pickup refusal shows the website step; Cancel asks first and sends the reason; revealing an address calls the route once, shows it, builds both map links correctly for an address with spaces, commas and a `#`, and the address is gone after the screen blurs; a rider never sees driver-only buttons; large text and labels.
- [ ] **Step 2: Run and watch them fail. Step 3: Implement. Step 4: Run tests, typecheck, `expo config` and iOS export.**
- [ ] **Step 5: Commit.** `feat(mobile): add the ride day buttons and map handoff`

---

### Task 5: Waitlists and Carpools

**Files:**
- Create: `apps/mobile/src/components/rides/CarpoolRow.tsx`, `WaitlistCard.tsx`, `StandbyOffer.tsx`
- Modify: `apps/mobile/src/app/(app)/rides/index.tsx`, `rides/ride/[id].tsx`
- Create: `apps/mobile/__tests__/rides-waitlist.test.tsx`

**Interfaces:**
- Consumes: `carpools`, `waitlists` and a driver ride's `waitlist` from the overview; `joinWaitlist`, `leaveWaitlist`, `answerStandby`.
- Produces:
  - My Rides gains "Carpools With Room or a Waitlist": join for a chosen person, with the seats left or the waitlist length
  - `WaitlistCard`: the person's place in line and "Leave the Waitlist"
  - `StandbyOffer`: when a seat opens, "A Seat Opened Up" with Take the Seat and No Thanks, and when the offer ends, in the phone's own time format
  - The driver's ride screen shows who is waiting, by first name as the server sends it

- [ ] **Step 1: Write the failing tests.** Join and see the place in line; leave; a standby offer accepted becomes a ride; declined disappears; an ended offer shows no buttons; a full carpool shows the waitlist path, not a dead join button; large text and labels.
- [ ] **Step 2: Run and watch them fail. Step 3: Implement. Step 4: Run tests and typecheck.**
- [ ] **Step 5: Commit.** `feat(mobile): add carpools and waitlists`

---

### Task 6: Trusted Adults

**Files:**
- Create: `apps/mobile/src/app/(app)/account/trusted-adults.tsx`, `account/invite-trusted-adult.tsx`
- Modify: `apps/mobile/src/app/(app)/account/index.tsx`, `apps/mobile/src/app/(app)/account/_layout.tsx`
- Create: `apps/mobile/__tests__/trusted-adults.test.tsx`

**Interfaces:**
- Consumes: `listTrustedAdults`, `inviteTrustedAdult`, `setTrustedAdultStatus`, `cancelInvitation`.
- Produces:
  - Account gains "Trusted Adults": each adult with which children and what they may do, and Pause, Resume and Remove (Remove asks first)
  - Pending invitations with when they end and Cancel Invitation
  - "Invite a Trusted Adult": the same fields the website asks for. The screen says the person accepts from the link they are sent, on the website.
  - A person who is a trusted adult for another family sees those children in the ask-for-a-ride picker, because the server already puts them in `people`

- [ ] **Step 1: Write the failing tests.** List, invite, pause, resume, remove, cancel an invitation; the server's refusal words on a bad invite; a 429 shows the wait; nothing typed in the invite form survives the screen closing; large text and labels.
- [ ] **Step 2: Run and watch them fail. Step 3: Implement. Step 4: Run tests and typecheck.**
- [ ] **Step 5: Commit.** `feat(mobile): manage trusted adults from Account`

---

### Task 7: The Sweep and the Test Ride Guide

**Files:**
- Modify: `apps/mobile/__tests__/accessibility.test.tsx`, `apps/mobile/__tests__/strings.test.ts`
- Create: `docs/mobile/PHASE-3-TEST-RUN.md`
- Modify: `docs/README.md`, `apps/mobile/README.md`, `CHANGELOG.md`

**Interfaces:**
- Produces:
  - The accessibility sweep draws every new screen and state from Tasks 2 to 6, including error text, empty states, the setup card, the checked-pickup step, a revealed address and a standby offer
  - A test that fails if any ride field (a name, an address, a note) can reach `report()` or the Keychain: the ride modules import neither `SecureStore` nor `report` directly
  - `docs/mobile/PHASE-3-TEST-RUN.md`, in the style of the Phase 2 guide (numbered bags, a Check and a "What This Proves" line per bag, PowerShell for Windows): two iPhones or one iPhone and the website; a full test ride app to app; the same ride app to web; a ride that needs a checked pickup (finished on the website); a waitlist seat opening; a trusted adult asking for a child's ride; switching community mid-ride; airplane mode during ride day; VoiceOver through ride day; the lock engaging with an address on screen

- [ ] **Step 1: Write the failing tests. Step 2: Run and watch them fail. Step 3: Fix what the sweep finds and write the guide. Step 4: Run tests, typecheck, `expo config`, iOS export and the web guard tests.**
- [ ] **Step 5: Commit.** `feat(mobile): sweep the ride screens and add the Phase 3 test ride guide`

---

## Done When

- Harrison runs a full test ride app to app and app to web by following the Phase 3 guide (the design's Phase 3 test).
- No ride data is on the phone after the app closes.

## Not in This Plan

- Push alerts (Phase 4). Until then the rider sees ride day changes when the screen refreshes: on open, on return from the background and on pull.
- The Pass tab, the camera scanner, the four digit code and Wallet (Phase 5).
- Route Assist, match refresh, event proposals and driver documents: these stay on the website for the first release.
- Spanish (Phase 6).
