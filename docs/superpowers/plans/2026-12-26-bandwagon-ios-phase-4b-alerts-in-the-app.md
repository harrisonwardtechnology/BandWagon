# BandWagon - iOS Phase 4B: Alerts in the App (iPhone) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A family turns alerts on with one tap, "Your driver is on the way." lands on a locked iPhone, and tapping it opens the right community and screen.

**Architecture:** All app work, inside `apps/mobile`. One small module (`src/alerts/`) owns the iPhone's alert permission, the Apple push token and keeping the server in step with both. The Alerts tab is the only place that asks for permission, and it explains first. An alert carries only its type and a community ID, so a tap switches community if needed and opens a tab; every detail is then read from the server as usual. Nothing from an alert is saved.

**Tech Stack:** Expo SDK 58, React Native, Expo Router, TypeScript, jest-expo, `expo-notifications` (one new native module, exact pin from Expo's bundled list).

**Spec:** [docs/superpowers/specs/2026-12-25-bandwagon-ios-design.md](../specs/2026-12-25-bandwagon-ios-design.md), sections 1, 4 and 8, and its Anti-Goals.

**Companion plan:** [Phase 4A: Apple Push (Server)](2026-12-26-bandwagon-ios-phase-4a-apple-push.md) builds the routes this plan calls.

**Stacked on:** the Phase 4A branch.

## Global Constraints

- Every Phase 2B and 3B constraint still binds: strings through `t(key)` in `src/strings/en.ts`, Title Case labels, plain English, no em dashes; every control has a label and a role; targets at least 44 points; every screen scrolls at the largest text size; light and dark; nothing about rides, people or addresses saved on the phone, logged or reported; no analytics, no tracking, no over-the-air updates; exact version pins; the React Compiler is on, so no clock or outside state is read during render without a hook built for it.
- **One new package:** `expo-notifications`, at the exact version in `node_modules/expo/bundledNativeModules.json`, with its config plugin in `app.config.ts`. It is used only for the device's own Apple token, permission, and receiving. `getExpoPushTokenAsync` is never called and no Expo push service is contacted.
- **Ask in context, once.** The app never shows iOS's alert permission prompt on launch or sign-in. Only a tap on "Turn On Alerts" in the Alerts tab asks, after words that say what alerts are for. If the person said no before, the app does not nag: the Alerts tab explains how to turn alerts on in Settings and offers a button that opens the app's page in Settings.
- **The server always matches the phone.** If alerts are allowed and switched on, the server has this phone's current token. If iOS permission is off, the switch is off, or the person signs out, the server has no token for this phone, so text and email fallbacks keep working. The app checks this on sign-in, on coming to the foreground, and when Apple hands it a new token.
- **An alert is a nudge, not data.** The app reads only `t` (the alert type) and `o` (a community ID) from an alert, checks both against what it already knows (a known type, a community the person belongs to), and otherwise ignores them. Nothing from an alert is stored, logged or reported. Details come from the usual signed-in reads.
- **Locked means locked.** A tap on an alert while the app is locked does nothing until Face ID unlock succeeds, then goes where the alert pointed. A signed-out app ignores alerts.
- The push token is held in memory only and sent only to `PUT /api/v1/devices/current/push-token`. It is never logged, reported or shown.
- `npm test`, `npm run typecheck`, `npx expo config --type public` and the iOS export pass after every task, with no test warnings. `npm test` in `apps/web` passes (the API fixture drift test).

## Review Focus

1. **Signed out but still buzzing.** After sign-out, removal of the phone from the website, or account deletion, this phone gets no more alerts for that account. The sign-out path clears the token on the server before the session ends, and still signs out if that call fails (the server also clears it when the session ends).
2. **Permission taken away in Settings.** The person turns alerts off for BandWagon in iOS Settings. On the next foreground the app tells the server, the Alerts tab says so in plain words, and the server stops counting this phone as reachable.
3. **A crafted or stale alert.** An alert whose community the person no longer belongs to, whose type the app does not know, or that arrives for a different account than the one signed in, opens the app's Home and nothing else. It never switches to a community that is not in the person's list and never crashes.
4. **A tap while locked or cold.** The app was closed, or is locked. The tap is remembered in memory only, acted on once after unlock or sign-in check, and dropped if the person signs out first.
5. **The prompt at the wrong time.** No code path other than the "Turn On Alerts" button can call the permission request.

---

### Task 1: Permission, the Token and Keeping the Server in Step

**Files:**
- Create: `apps/mobile/src/alerts/permission.ts`, `src/alerts/token.ts`, `src/alerts/sync.ts`, `src/alerts/api.ts`, `apps/mobile/__tests__/alerts-sync.test.tsx`, `apps/mobile/test-support/notifications.ts`
- Modify: `apps/mobile/package.json` and lock file, `app.config.ts`, `__tests__/app-config.test.ts` (or the test that pins the config), `src/api/types.ts`, `__tests__/fixtures/openapi.json`, `src/session/SessionProvider.tsx` (sign-out), `apps/mobile/README.md`, `CHANGELOG.md`

**Interfaces:**
- Consumes (Phase 4A): `PUT /api/v1/devices/current/push-token` `{ token, environment }`, `DELETE /api/v1/devices/current/push-token`, both answering `{ device }` with `alertsOn`.
- Produces: `alertPermission(): Promise<"allowed" | "denied" | "notAsked">` and `askForAlerts(): Promise<"allowed" | "denied">` in `permission.ts` (the only caller of the library's permission request).
- Produces: `deviceToken(): Promise<string | null>` in `token.ts` (the native Apple token as lowercase hex, null when unavailable, for example on a simulator), and `pushEnvironment(): "production" | "sandbox"` (production for store and TestFlight builds; sandbox only in a development build).
- Produces: `setServerToken(token)` and `clearServerToken()` in `api.ts`, each one `authedRequest` call.
- Produces: `useAlertSync()` in `sync.ts`, mounted once under the session: on sign-in, on each return to the foreground and when the library reports a new token, it brings the server in step (allowed and a token: `setServerToken` if it changed since the last successful send this session; not allowed: `clearServerToken` once). It never asks for permission. And `turnOffAlertsForSignOut(): Promise<void>` that the session's sign-out awaits (with a 5 second cap) before ending the session.

- [ ] **Step 1: Install and configure.** Read the exact version from `node_modules/expo/bundledNativeModules.json`, install with `npm install --save-exact`, add the `expo-notifications` plugin to `app.config.ts`, and extend the config test (the plugin is listed; no background modes are added). Refresh the OpenAPI fixture and `src/api/types.ts`.
- [ ] **Step 2: Write the failing tests** over the fake server and a typed fake of the library in `test-support/notifications.ts`: sign-in with permission allowed sends one `PUT` with the hex token and `production`; a second foreground with the same token sends nothing; a new token from the library's listener sends one `PUT`; permission denied sends one `DELETE` and no `PUT`; permission never asked sends nothing and asks nothing; sign-out sends `DELETE` before the session ends and still signs out when that call fails or takes longer than 5 seconds; a lock or community switch changes none of this; the token never reaches `report()` or a log (spy on both); `askForAlerts` is the only function in `src` that references the library's permission request (a source-scan test).
- [ ] **Step 3: Run them and see them fail.**
- [ ] **Step 4: Implement** the four modules and the sign-out hook.
- [ ] **Step 5: Run everything.** Expected: all pass, no warnings; `expo config` and the iOS export exit 0.
- [ ] **Step 6: Commit** as `feat(mobile): keep the server in step with this iPhone's alert permission and token`.

### Task 2: The Alerts Tab

**Files:**
- Create: `apps/mobile/src/alerts/useAlertSettings.ts`, `src/components/alerts/AlertsIntro.tsx`, `AlertSwitches.tsx`, `RecentAlerts.tsx`, `apps/mobile/__tests__/alerts-tab.test.tsx`
- Modify: `apps/mobile/src/app/(app)/alerts.tsx`, `src/alerts/api.ts`, `src/strings/en.ts`, `src/app/(app)/account/phones.tsx`, `__tests__/accessibility.test.tsx`

**Interfaces:**
- Consumes (Phase 4A): `GET` and `PUT /api/v1/alert-settings` (community header) answering `{ settings, thisPhone: { alertsOn }, serverReady, recent[] }`; `POST /api/v1/alert-settings/test`.
- Consumes: `alertPermission`, `askForAlerts`, `deviceToken`, `setServerToken`, `clearServerToken` (Task 1).
- Produces: `useAlertSettings()` giving `{ data, state, refresh, change(patch), busy, words }`, loaded like other Account lists, dropped on lock, sign-out and a community switch.

The tab has four states, each with one clear next step:
1. **Not asked yet:** what alerts are for ("Know When Your Driver Is on the Way"), that an alert never shows a name or an address, and one button, "Turn On Alerts". Tapping it asks iOS, and on yes registers the token and shows state 3.
2. **Turned off in Settings:** plain words and "Open Settings" (`Linking.openSettings()`).
3. **On:** "Alerts Are On for This iPhone", a switch "Alerts on This iPhone" (off clears the token on the server; on registers it again), "Send a Test Alert", then the switches the website has ("Push Alerts", "Email", "Texts", "Texts for Urgent Alerts Only", and the three reminder switches), then "Recent Alerts" (type in plain words, how it was sent, when; never a name).
4. **Server not ready** (`serverReady` false): the settings still show, with a plain line that push alerts are not turned on for this community's server yet.

- [ ] **Step 1: Write the failing tests** for each state and each control: the exact requests sent (`PUT` bodies carry only the changed switch), a double tap sends one, a refusal shows the server's words, "Send a Test Alert" shows "Sent. It Should Arrive in a Moment." or the server's words, every alert type and channel in the fixture has plain words with a fallback for an unknown one, the tab draws at the largest text size in light and dark, and Your Phones shows "Alerts On" or "Alerts Off" per phone.
- [ ] **Step 2: Run them and see them fail.**
- [ ] **Step 3: Implement** the hook, the three components and the screen.
- [ ] **Step 4: Run everything.** Expected: all pass.
- [ ] **Step 5: Commit** as `feat(mobile): turn alerts on and choose them in the Alerts tab`.

### Task 3: When an Alert Arrives and When It Is Tapped

**Files:**
- Create: `apps/mobile/src/alerts/incoming.ts`, `src/alerts/destination.ts`, `apps/mobile/__tests__/alerts-incoming.test.tsx`, `apps/mobile/__tests__/alerts-destination.test.ts`
- Modify: `apps/mobile/src/app/_layout.tsx` (mount once), `src/alerts/sync.ts`, `src/strings/en.ts`

**Interfaces:**
- Consumes: the session (signed in, locked, the person's communities and how to switch), the ride store's `refreshRides`, the router.
- Produces: `destinationFor(alert: unknown, communities: { id: string }[]): { communityId: string | null; route: "/home" | "/rides" | "/alerts" | "/account/trusted-adults" }` in `destination.ts`: a pure function. Ride, waitlist and reminder types go to `/rides`; trusted adult types to `/account/trusted-adults`; the test alert to `/alerts`; anything unknown, malformed or for a community not in the list goes to `/home` with `communityId` null.
- Produces: `useIncomingAlerts()` in `incoming.ts`, mounted once: in the foreground an alert shows as a banner (the library's handler: banner and sound, no badge) and the ride store is refreshed for the current community; a tap (warm or cold start) is held in memory until the app is signed in and unlocked, then the community is switched if the alert names another one the person belongs to, and the route is opened once.

- [ ] **Step 1: Write the failing tests for `destinationFor`**: one case per alert type in the server's table, an unknown type, a missing or non-string `t` or `o`, extra fields, a community not in the list, an empty list.
- [ ] **Step 2: Write the failing tests for `useIncomingAlerts`** with the fake library: a foreground alert refreshes rides and navigates nowhere; a tap while unlocked opens the route; a tap for another community switches first, then opens; a tap while locked waits and opens after unlock; a cold start with a tap waiting opens once after sign-in check and unlock; a sign-out before unlock drops it; the same tap delivered twice opens once; a malformed alert never throws; nothing from an alert reaches `report()` or a log.
- [ ] **Step 3: Run them and see them fail.**
- [ ] **Step 4: Implement** both modules and mount the hook.
- [ ] **Step 5: Run everything.** Expected: all pass.
- [ ] **Step 6: Commit** as `feat(mobile): open the right community and screen from an alert`.

### Task 4: The Sweep and the Alerts Test Guide

**Files:**
- Create: `docs/mobile/PHASE-4-TEST-RUN.md`
- Modify: `apps/mobile/__tests__/accessibility.test.tsx`, `__tests__/strings.test.ts` (the import guard covers `src/alerts/` and `src/components/alerts/`), `docs/mobile/SETUP-GUIDE.md`, `docs/README.md`, `apps/mobile/README.md`, `CHANGELOG.md`

- [ ] **Step 1: Sweep and guard.** Every Alerts tab state is drawn by the accessibility sweep. The guard asserts the alert modules import neither SecureStore, the file system nor `report` directly, and that `getExpoPushTokenAsync` appears nowhere in `src`.
- [ ] **Step 2: Write the guide** in the style of `docs/mobile/PHASE-3-TEST-RUN.md` (numbered bags, one **Check:** and one **What This Proves:** line each, PowerShell where a command is needed, no secret values shown or copied into chat). Bags, at least: create the Apple push key in the Apple Developer account and keep the downloaded file safe; set `APNS_MODE`, `APNS_KEY_ID`, `APNS_PRIVATE_KEY` and `APNS_ENVIRONMENT` in Coolify staging and deploy; make a new staging build (a native module was added); turn alerts on in the app; send a test alert with the phone locked; a real ride: the driver taps On My Way and "Your driver is on the way." lands on the family's locked phone with no name on it; tap it and land on Rides in the right community; two communities; alerts off on this iPhone and the fallback text arrives instead; alerts turned off in iOS Settings; sign out and confirm no alert arrives; remove the phone from the website; VoiceOver on the Alerts tab; a last bag to write down anything that did not match.
- [ ] **Step 3: Update the setup guide** with the Apple push key as a "Things Only Harrison Can Do" step, and the READMEs and changelog.
- [ ] **Step 4: Run everything** (`npm test`, typecheck, `expo config`, the iOS export, then `npm test` in `apps/web`).
- [ ] **Step 5: Commit** as `docs(mobile): add the Phase 4 alerts test guide and sweep the Alerts tab`.

## Done When

Harrison turns alerts on in the app, locks his iPhone, a test driver taps On My Way, and "Your driver is on the way." appears with no name or address. Tapping it opens Rides in the right community after Face ID.

## Not in This Plan

- Server work (Phase 4A).
- Alerts in Spanish (Phase 6), a badge count, an inbox with details, time-sensitive alerts, Live Activities, widgets.
- Deep links to one ride. A tap opens the tab; the ride is one more tap.
- Android.
