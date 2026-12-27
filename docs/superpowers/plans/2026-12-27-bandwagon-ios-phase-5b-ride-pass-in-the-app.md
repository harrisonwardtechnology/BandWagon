# BandWagon - iOS Phase 5B: Ride Pass in the App (iPhone) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A rider opens the Pass tab and shows a QR; the assigned driver scans it with the app's camera and both screens turn green; when a pass cannot be used, Check Off and the two-sided pickup check still get a rider home; and a pass can be added to Apple Wallet.

**Architecture:** All app work, inside `apps/mobile`, against the Phase 5A routes. A small `src/pass/` module owns the calls and the hooks. The Pass tab has two sides chosen by the person's rides: passes to show (for rides they or their riders are on) and riders to check in (for rides they drive). The QR is a picture the server drew; the app draws nothing itself. The scanner uses `expo-camera`, the one new package, and asks for the camera only when the driver taps Start Scanning. A scanned code goes straight to the server and is never kept. "Add to Apple Wallet" asks the server for a one-time link and opens it in Safari, which shows Apple's own add sheet.

**Tech Stack:** Expo SDK 58, React Native, Expo Router, TypeScript, jest-expo, @testing-library/react-native. One new package: `expo-camera`, pinned exactly to the version `expo/bundledNativeModules.json` names.

**Spec:** [docs/superpowers/specs/2026-12-25-bandwagon-ios-design.md](../specs/2026-12-25-bandwagon-ios-design.md), sections 1, 6 and 8, and its Anti-Goals, read with "Changed Since the Design Doc" in the [Phase 5A plan](2026-12-27-bandwagon-ios-phase-5a-ride-pass-routes.md).

**Stacked on:** Phase 5A.

## Global Constraints

- Every Phase 2B, 3B and 4B constraint still binds: the session token is the only credential on the phone; nothing about rides, people or addresses is saved, logged or passed to `report()`; lists are dropped on lock, sign-out and a community switch; every string goes through `t(key)`; every control has a label and a role, targets are at least 44 points, and every screen scrolls at the largest text size in light and dark; the React Compiler is on, so no clock or outside state is read during render without a hook built for it.
- **A pass code is a secret until it is used.** A code and its QR picture live in component or hook memory only, for as long as the pass screen is in front. They are never saved, logged, reported, copied to the clipboard, shared, or put in a navigation parameter. They are dropped on lock, sign-out, a community switch and when the screen is left.
- **A scanned code goes to the server and nowhere else.** The app does not parse it for meaning, show it, keep it after the answer, or act on any link inside it. A QR that is not a BandWagon code is just a refusal from the server. The scanner never opens a web page.
- **The camera is asked for once, by one button.** Only "Start Scanning" on the scan screen can make iOS show the camera prompt. The app asks for no microphone. Camera frames are read on the phone and never leave it.
- **Green means the server said so.** "Checked In" with a name is shown only from the server's answer to this driver's own scan or check-off. A refusal shows the server's words on a red Stop screen with no name.
- **Wallet is optional and off by default.** The button shows only when the server says `walletReady`. The app handles the link as an address to open and nothing more; it never downloads, stores or inspects the pass.
- No new package beyond `expo-camera`. No QR library, no Wallet library, no brightness, haptics or screen capture package.
- `npm test` (no warnings), `npm run typecheck`, `npx expo config --type public` and the iOS export pass after every task. The fixture drift tests in `apps/web` pass.
- Docs use Title Case headings, plain English and no em dashes.

## Review Focus

1. **A pass on the wrong screen.** A locked phone, the app switcher, a sign-out, a community switch, a second account on the same phone: none shows or keeps the last pass. A pass that was used shows "You're Checked In", never a code.
2. **A scan that is not a pass.** A web link, a Wi-Fi code, a payment code, a very long code, an emoji: the app sends at most 400 characters to the server, shows the server's refusal, and never opens, stores or shows what it read.
3. **A fast or double scan.** The camera reads the same code many times a second. One code makes one request; a second read while the first is out is dropped; the result screen stops the camera until "Scan Next Rider".
4. **The camera at the wrong time.** No path other than "Start Scanning" asks for the camera; a denied camera shows plain words, Open Settings, and the Check Off list still works.
5. **Two phones, one check.** In the two-sided check, each side confirms once, a late answer after leaving the screen changes nothing, and "Pickup Verified" shows only when the server says both sides confirmed.

---

### Task 1: The Rider's Side of the Pass Tab

**Files:**
- Create: `apps/mobile/src/pass/api.ts`, `apps/mobile/src/pass/usePasses.ts`, `apps/mobile/src/pass/rides.ts`
- Create: `apps/mobile/src/components/pass/PassCard.tsx`, `apps/mobile/src/components/pass/PassRideRow.tsx`
- Create: `apps/mobile/src/app/(app)/pass/index.tsx`, `apps/mobile/src/app/(app)/pass/show/[rideId].tsx`, `apps/mobile/src/app/(app)/pass/_layout.tsx` (replacing `pass.tsx`)
- Modify: `apps/mobile/src/strings/en.ts`, `apps/mobile/src/api/types.ts` (only if 5A left a gap)
- Test: `apps/mobile/__tests__/pass-rider.test.tsx`, `apps/mobile/test-support/` (fake server routes)

**Interfaces:**
- Consumes: 5A's `GET /api/v1/rides/{id}/passes`; the ride store from `src/rides/` for the list of the person's rides and each ride's `role` and `status`.
- Produces: `passRides(rides)` (pure: which rides belong on the rider's side, soonest first: role `rider`, not over); `usePasses(rideId)` returning `{ state, ride, passes, walletReady, refresh }`, which reads again every 5 seconds while the screen is in front and stops when it is not, when the app locks, and once every pass is checked in.

- [ ] **Step 1: Write the failing tests:** the tab lists the person's rides to show a pass for, and says so plainly when there are none; opening one shows each rider's name with a QR picture labelled for VoiceOver ("Ride Pass for Sam Sample"); before On My Way the screen says the pass will work once the driver is on the way; when the server reports a check-in the screen turns to "You're Checked In" and no picture is drawn; a ride whose community has passes off shows the server's words; a lock, a sign-out and a community switch remove the code and picture from the tree; the 5 second reads stop on blur and on lock; nothing with a code reaches `report()`, the console or storage.
- [ ] **Step 2: Run them.** Run: `npx jest pass-rider`. Expected: FAIL.
- [ ] **Step 3: Implement.** The QR is an `Image` from the server's data URL at a fixed square size on a white card in both themes. The pass screen keeps its data in the hook; it takes only the ride's ID as a route parameter.
- [ ] **Step 4: Run** `npm test`, `npm run typecheck`. Expected: PASS.
- [ ] **Step 5: Commit.**

### Task 2: The Driver's Side: Riders, Scanner and Check Off

**Files:**
- Create: `apps/mobile/src/pass/useRiders.ts`, `apps/mobile/src/pass/useScan.ts`, `apps/mobile/src/pass/camera.ts`
- Create: `apps/mobile/src/components/pass/RidersCard.tsx`, `apps/mobile/src/components/pass/ScanResult.tsx`
- Create: `apps/mobile/src/app/(app)/pass/scan.tsx`
- Modify: `apps/mobile/src/app/(app)/pass/index.tsx`, `apps/mobile/app.config.ts`, `apps/mobile/package.json`, `apps/mobile/src/strings/en.ts`
- Create: `apps/mobile/test-support/camera.ts`, `apps/mobile/__mocks__/expo-camera.ts`
- Test: `apps/mobile/__tests__/pass-driver.test.tsx`

**Interfaces:**
- Consumes: 5A's `GET /api/v1/ride-passes/riders`, `POST /api/v1/ride-passes/scan`, `POST /api/v1/rides/{id}/riders/{personId}/check-in`.
- Produces: `cameraPermission()` and `askForCamera()` in `camera.ts` (the only code that can make iOS show the camera prompt); `useScan()` returning `{ phase: "idle" | "scanning" | "sending" | "checkedIn" | "already" | "refused" | "failed", message, riderName, ridersLeft, onCode(code), next() }`.

For every library fact (what `expo-camera` exports, how a QR is reported, what the config plugin adds), read the installed package's own type definitions and source under `node_modules`.

- [ ] **Step 1: Write the failing tests:** the tab shows "Your Riders" only for rides the person drives now, with each rider checked in or not; "Scan Riders" opens the scan screen, which does not ask for the camera until "Start Scanning"; a denied camera shows plain words and Open Settings; a read code makes exactly one request, a second read while it is out makes none, and the result stops the camera; `checked_in` shows a green screen with the name and how many riders are left; `already` says so; `refused` shows a red Stop screen with the server's words and no name; a code longer than 400 characters is not sent; "Scan Next Rider" starts again; Check Off asks "Check Off Sam Sample?" first, sends once, and is not offered for a rider who needs a pass; a lock or sign-out mid-scan drops everything; a source scan fails if any file but `camera.ts` references the library's permission request; nothing scanned reaches `report()`, the console or storage.
- [ ] **Step 2: Run them.** Expected: FAIL.
- [ ] **Step 3: Add `expo-camera`** with `npm install --save-exact` at the bundled version, and its config plugin with the camera words "BandWagon Uses the Camera to Scan a Rider's Pass at Pickup." and no microphone use. Read `npx expo config --type introspect` and say in the report exactly what the plugin adds.
- [ ] **Step 4: Implement.** QR codes only. The scan screen keeps the phone awake only if the library does that by itself; add nothing for it.
- [ ] **Step 5: Run** `npm test`, `npm run typecheck`, `npx expo config --type public`, the iOS export. Expected: PASS.
- [ ] **Step 6: Commit.**

### Task 3: The Two-Sided Check and Add to Apple Wallet

**Files:**
- Create: `apps/mobile/src/pass/usePickupCheck.ts`, `apps/mobile/src/pass/wallet.ts`
- Create: `apps/mobile/src/components/pass/PickupPhrase.tsx`
- Create: `apps/mobile/src/app/(app)/pass/check/[rideId].tsx`
- Modify: `apps/mobile/src/app/(app)/rides/ride/[id].tsx` (a "Verify Pickup" button), `apps/mobile/src/app/(app)/pass/show/[rideId].tsx` (the Wallet button), `apps/mobile/src/components/pass/RidersCard.tsx` (a way into the check for a rider who needs a pass and has none), `apps/mobile/src/strings/en.ts`
- Test: `apps/mobile/__tests__/pass-check.test.tsx`, `apps/mobile/__tests__/pass-wallet.test.tsx`

**Interfaces:**
- Consumes: 5A's `GET` and `POST /api/v1/rides/{id}/pickup-check`, `POST .../pickup-check/confirm`, `POST /api/v1/rides/{id}/passes/{personId}/wallet-link`; the ride store (a verified check answers with the dashboard).
- Produces: `usePickupCheck(rideId)` returning `{ state, check, start(), confirm(), refresh }`, reading again every 3 seconds while in front; `addToWallet(rideId, personId): Promise<"opened" | "failed">`.

- [ ] **Step 1: Write the failing tests for the check:** "Verify Pickup" shows on a ride only when the server's ride row says a pickup check is required and the ride is On My Way or Arrived; opening it starts or joins the check and shows the color, word and icon large, with a spoken label ("Blue Rocket"); "Yes, It Matches" confirms once (a double tap sends one); the screen then waits and says who it is waiting for; when the server says both confirmed it shows "Pickup Verified" and the ride store has the new dashboard; an expired check offers "Start Again"; a refusal shows the server's words; leaving the screen stops the reads and a late answer changes nothing; lock and sign-out drop it.
- [ ] **Step 2: Write the failing tests for Wallet:** the button shows only when `walletReady` and the pass still has a code; a tap asks for the link once and opens exactly the returned address with `Linking.openURL`; an address that is not `https` on the app's own server host is not opened; a refusal shows the server's words; the link is never stored, logged or reported; a double tap asks once.
- [ ] **Step 3: Run them.** Expected: FAIL.
- [ ] **Step 4: Implement.** The Wallet button is a plain labelled button, "Add to Apple Wallet". (Apple's own badge art is a Phase 6 store-review item.)
- [ ] **Step 5: Run** `npm test`, `npm run typecheck`. Expected: PASS.
- [ ] **Step 6: Commit.**

### Task 4: The Sweep and the Ride Pass Test Guide

**Files:**
- Modify: `apps/mobile/__tests__/accessibility.test.tsx`, `apps/mobile/__tests__/strings.test.ts`
- Create: `docs/mobile/PHASE-5-TEST-RUN.md`
- Modify: `docs/mobile/SETUP-GUIDE.md`, `apps/mobile/README.md`, `docs/README.md`, `CHANGELOG.md`

- [ ] **Step 1: Extend the sweep and the guards.** Every Pass tab state is drawn at the largest text size in light and dark with labels and roles: no rides; a pass waiting for On My Way; a pass ready; checked in; passes off; the riders list; the scan screen before the camera, camera denied, scanning, checked in, already, refused, failed; the check waiting, confirmed by one side, verified, expired. The import guard covers `src/pass/` and `src/components/pass/` (no SecureStore, file system, clipboard, sharing or `report` import).
- [ ] **Step 2: Write `docs/mobile/PHASE-5-TEST-RUN.md`** in the style of `PHASE-4-TEST-RUN.md` (numbered bags, one **Check:** and one **What This Proves:** each). Bags, in order: the settings and build (the Wallet certificate from a Windows PC with the `openssl` that comes with Git for Windows, the five settings in Coolify, Platform Health, the new build); show a pass; scan it (both phones go green); scan it again (already); a second driver scans it (red, no name); a pass for another ride (red); a pass before On My Way; a pass the day after; a non-BandWagon QR; Check Off; a rider who needs a pass cannot be checked off; the two-sided check end to end; a printed badge; the website scans the app's pass and the app scans the website's pass; add to Wallet, scan the Wallet pass, and check the pass shows no name; the camera turned off in Settings; lock and app switcher with a pass showing; VoiceOver; record the results. Then "How to Turn Wallet Passes Off Again" and "If Something Goes Sideways". No certificate, key or Team ID value is shown or asked for anywhere but Coolify and the owner's password manager.
- [ ] **Step 3: Update the setup guide, READMEs and changelog.**
- [ ] **Step 4: Run** `npm test`, `npm run typecheck`, `npx expo config --type public`, the iOS export, and `npm test` in `apps/web`. Expected: PASS.
- [ ] **Step 5: Commit.**

## Done When

Harrison shows a pass on one iPhone and scans it with the driver's iPhone, and both go green. The same pass again says already; a second driver, a pass for another ride, a pass before On My Way and a pass the day after are each refused on a red screen with no name.

## Not in This Plan

- Server work (Phase 5A).
- Making, printing or replacing a badge in the app.
- Apple's "Add to Apple Wallet" badge art, a native add sheet inside the app, and pass updates.
- Raising screen brightness for the pass, haptics, and blocking screenshots.
- Spanish (Phase 6). Phone to phone NFC (design doc section 7). Android.
