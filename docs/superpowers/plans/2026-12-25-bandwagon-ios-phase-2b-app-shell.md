# BandWagon - iOS Phase 2B: App Shell Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Harrison signs in on his iPhone with a passkey or an emailed or texted code, switches communities, and manages his account, with VoiceOver on.

**Architecture:** All app work, inside `apps/mobile`, against the `/api/v1` routes from Phase 1 and Phase 2A. One small typed API client owns every network call. The session token lives only in the iPhone Keychain. Nothing about rides, family or addresses is saved on the phone. Screens are thin: logic sits in plain TypeScript modules that jest can test without a phone.

**Tech Stack:** Expo SDK 58, Expo Router, TypeScript, `expo-secure-store`, `expo-local-authentication`, `@expo/app-integrity`, `react-native-passkeys`, jest-expo, @testing-library/react-native 14.

**Spec:** [docs/superpowers/specs/2026-12-25-bandwagon-ios-design.md](../specs/2026-12-25-bandwagon-ios-design.md), sections 1, 3 and 8.

**Depends on:** [Phase 2A](2026-12-25-bandwagon-ios-phase-2a-open-the-gate.md) merged and live on staging. Tasks 1 to 6 can be built against a fake server in tests. Task 8 needs the real one.

## Global Constraints

- New packages are installed with `npx expo install` so versions match SDK 58, and are pinned exactly in `package.json`. `react-native-passkeys` is the one package outside Expo's own set; pin it exactly and note its version in the pull request.
- No analytics, tracking, crash or advertising SDKs. No over-the-air updates (`expo-updates` stays out). Problem reports go only to BandWagon's own `/api/v1/client-errors`.
- The session token is stored only with `expo-secure-store`, with `keychainAccessible: WHEN_UNLOCKED_THIS_DEVICE_ONLY`. It is never logged, never put in a URL and never sent to any host but the configured API host.
- The App Attest key ID is stored the same way. Nothing else is stored on the phone except two plain settings: the last community picked and whether Face ID lock is on.
- The API host comes from the build profile: `preview` uses `https://staging.bandwagon.club`, `production` uses `https://bandwagon.club`. Plain `http` is refused at startup.
- Every string a person sees lives in `src/strings/en.ts`, read through one `t(key)` helper, so Spanish in Phase 6 is one new file. A test fails when a screen file holds a quoted sentence of its own. Title Case for titles, buttons and labels.
- Standard iPhone controls, SF Symbols, system font, light and dark by device setting. Touch targets at least 44 by 44 points. Every control has an accessibility label and role. Every screen scrolls at the largest text size.
- A community's colors apply only inside that community, and only when they pass a 4.5 to 1 contrast check against the text drawn on them. Otherwise the default navy and gold are used.
- Offline, or the server answering `unavailable`: a plain "You're Offline" or "BandWagon Isn't Available Right Now" screen with a Try Again button. Never a blank screen or a raw error.
- `npm test` and `npm run typecheck` in `apps/mobile` pass after every task. Mobile Check stays green. No Mac runners.
- Docs use Title Case headings, plain English and no em dashes. Each task updates `CHANGELOG.md` and `apps/mobile/README.md`.

## Review Focus

1. The server answers 401 in the middle of a session (phone removed from the website): the app clears the token and shows Sign In, once, without a loop of retries. (Task 3)
2. A wrong code, a used code and a refused passkey all show the same calm message and never say whether the address has an account. (Task 4)
3. The app is closed between asking for a code and typing it: on reopening, the person can still enter the code. (Task 4)
4. Face ID fails or is cancelled with the lock on: the app stays locked and offers Try Again and Sign Out, and shows nothing from the account behind the lock, including in the app switcher. (Task 6)
5. An iPhone without App Attest support, or Apple's attestation service being down: a clear message, no crash, and no endless spinner. (Task 2)

---

### Task 1: Foundations

**Files:**
- Modify: `apps/mobile/package.json`, `apps/mobile/app.config.ts`, `apps/mobile/eas.json`, `apps/mobile/__tests__/config.test.ts`
- Create: `apps/mobile/src/config.ts`, `apps/mobile/src/api/client.ts`, `apps/mobile/src/api/problem.ts`, `apps/mobile/src/api/types.ts`
- Create: `apps/mobile/src/strings/index.ts` (`t(key)`), `apps/mobile/__tests__/strings.test.ts`, `apps/mobile/__tests__/api-client.test.ts`
- Create: `apps/mobile/.easignore`; Modify: `apps/web/tests/ci-workflows.test.ts` (guard that `.easignore` lists key files)

**Interfaces:**
- Produces:
  - `apiBaseUrl(): string` from `expo-constants` `extra.apiBaseUrl`; throws at startup unless it starts with `https://`
  - `type Problem = { code: "bad_request" | "not_signed_in" | "not_allowed" | "not_found" | "too_many_requests" | "unavailable" | "server_problem" | "offline"; message: string; retryAfterSeconds?: number }`
  - `class ApiError extends Error { problem: Problem }`
  - `request<T>(path: string, options?: { method?: string; body?: unknown; token?: string | null; organizationId?: string; headers?: Record<string, string>; timeoutMs?: number }): Promise<T>` (10 second default timeout; a network failure becomes `offline`; a body that is not the v1 problem shape becomes `server_problem`)
  - `types.ts`: the response types the screens use, written by hand from `/api/v1/openapi.json`, with a test that fetches nothing and instead checks them against a copy of the document saved at `__tests__/fixtures/openapi.json`
  - Config: `ios.entitlements["com.apple.developer.devicecheck.appattest-environment"]` is `production`; `ios.infoPlist.NSFaceIDUsageDescription` is "Use Face ID to Unlock BandWagon"; `extra.apiBaseUrl` set per build profile through `EXPO_PUBLIC_API_BASE_URL` in `eas.json`

- [ ] **Step 1: Write the failing tests**

```ts
test("request turns a v1 problem into an ApiError", async () => {
  mockFetch(403, { error: { code: "not_allowed", message: "You can't do that here." } });
  await expect(request("/api/v1/session")).rejects.toMatchObject({ problem: { code: "not_allowed", message: "You can't do that here." } });
});
test("a network failure is offline, and a strange body is server_problem", async () => {
  mockFetchReject(new TypeError("Network request failed"));
  await expect(request("/api/v1/ping")).rejects.toMatchObject({ problem: { code: "offline" } });
  mockFetch(502, "<html>");
  await expect(request("/api/v1/ping")).rejects.toMatchObject({ problem: { code: "server_problem" } });
});
test("the token goes in the Authorization header and nowhere else", async () => {
  const spy = mockFetch(200, {});
  await request("/api/v1/session", { token: "t".repeat(43) });
  expect(spy.mock.calls[0][0]).not.toContain("t".repeat(43));
  expect(spy.mock.calls[0][1].headers.authorization).toBe("Bearer " + "t".repeat(43));
});
test("a 429 carries retry-after", async () => { /* retryAfterSeconds: 30 */ });
test("t returns the string, and an unknown key fails loudly in tests", () => {
  expect(t("appName")).toBe("BandWagon");
  expect(() => t("nope" as never)).toThrow();
});
test("no screen file holds its own sentence", () => {
  // every file under src/app and src/components: no JSX text or string prop of two or more words
});
test("an http API address is refused", () => { /* apiBaseUrl throws */ });
```

- [ ] **Step 2: Run and watch them fail.** `npm test` in `apps/mobile`.
- [ ] **Step 3: Install packages and implement.** Remove template packages nothing imports (check each with a search before removing). `.easignore` lists `*.p8`, `*.p12`, `*.mobileprovision`, `credentials.json`, `.env*`, `__tests__/`, `coverage/`.
- [ ] **Step 4: Run tests, typecheck, `npx expo config --type public` and `npx expo export --platform ios`. Expected: all exit 0.**
- [ ] **Step 5: Commit.** `feat(mobile): add the API client, build settings and the string helper`

---

### Task 2: App Integrity on the Phone

**Files:**
- Create: `apps/mobile/src/integrity/attest.ts`, `apps/mobile/src/integrity/payload.ts`, `apps/mobile/__tests__/integrity.test.ts`

**Interfaces:**
- Consumes: 2A's `POST /api/v1/attest/challenge`, `POST /api/v1/attest/register`, the three `X-BandWagon-Attest-*` headers and `signedPayload`.
- Produces:
  - `signedPayload(method, path, bodyText, challenge): string`, byte-for-byte the same as the server's; the test uses the same sample values as 2A Task 3
  - `ensureAttestedKey(): Promise<string>`: returns the stored key ID, or makes a key, gets a challenge, attests it, registers it, and stores the ID. On `ERR_APP_INTEGRITY_SERVER_UNAVAILABLE` it keeps the key and throws `ApiError` `unavailable`. On any other attestation error it discards the key.
  - `attestHeaders(method, path, bodyText): Promise<Record<string, string>>`: a fresh challenge, an assertion over the payload, and the three headers. If the server answers `not_allowed`, the stored key is cleared and the call is retried once with a new key.
  - `integritySupported(): boolean`

- [ ] **Step 1: Write the failing tests** with `@expo/app-integrity` and the API client mocked: first run registers and stores a key; second run reuses it; Apple being down keeps the key; another attestation error discards it; `not_allowed` clears the key and retries exactly once; an unsupported phone throws a `Problem` with the string `integrityUnsupported`.
- [ ] **Step 2: Run and watch them fail. Step 3: Implement. Step 4: Run tests and typecheck.**
- [ ] **Step 5: Commit.** `feat(mobile): register and use an App Attest key`

---

### Task 3: The Session

**Files:**
- Create: `apps/mobile/src/session/store.ts`, `apps/mobile/src/session/SessionProvider.tsx`, `apps/mobile/__tests__/session.test.tsx`
- Modify: `apps/mobile/src/app/_layout.tsx`

**Interfaces:**
- Produces:
  - `saveToken(token)`, `readToken()`, `clearToken()` over `expo-secure-store`
  - `useSession(): { status: "loading" | "signedOut" | "signedIn" | "locked"; account: Account | null; communities: Community[]; communityId: string | null; signIn(token: string): Promise<void>; signOut(): Promise<void>; pickCommunity(id: string): void; unlock(): Promise<boolean> }`
  - `authedRequest<T>(path, options)`: adds the token and the community header; on `not_signed_in` it clears the token once, sets `signedOut`, and rethrows
  - On start: read the token, call `GET /api/v1/session`; `offline` keeps the token and shows the offline screen
  - Sign-out calls `DELETE /api/v1/session`, then clears the token even when the call fails

- [ ] **Step 1: Write the failing tests:** start with no token; start with a good token; start with a token the server refuses; a 401 mid-session clears once (ten calls at once produce one sign-out); offline at start keeps the token; sign-out clears the token when the server call fails.
- [ ] **Step 2: Run and watch them fail. Step 3: Implement. Step 4: Run tests and typecheck.**
- [ ] **Step 5: Commit.** `feat(mobile): keep the session in the Keychain`

---

### Task 4: Sign-In Screens

**Files:**
- Create: `apps/mobile/src/app/(auth)/_layout.tsx`, `sign-in.tsx`, `code.tsx`
- Create: `apps/mobile/src/auth/passkey.ts`, `apps/mobile/src/auth/code.ts`, `apps/mobile/src/auth/device.ts`
- Create: `apps/mobile/__tests__/sign-in.test.tsx`; Delete: the Phase 0 "Sign-In Is Coming Soon" text and its test

**Interfaces:**
- Consumes: Tasks 1 to 3; 2A's passkey and code routes.
- Produces:
  - `signInWithPasskey(): Promise<string>` (options, the system passkey sheet through `react-native-passkeys`, verify, returns the token). A cancelled sheet returns quietly to the screen.
  - `requestCode(address: string): Promise<{ challengeId: string }>` and `verifyCode(challengeId, code): Promise<string>`; both send `attestHeaders`
  - `deviceInfo(): { platform: "ios"; label: string; appVersion: string }` (label is the model name, never the phone's personal name)
  - Sign In screen: a "Sign In With a Passkey" button first, then "Email or Mobile Number" with "Send Me a Code". Code screen: six digits, one-time-code autofill, "Send a New Code" after 30 seconds.
  - The pending `challengeId` is held in memory and in secure storage for 10 minutes so reopening the app returns to the code screen
  - Messages: refused code or passkey shows `signInRefused` ("That Didn't Work. Check It and Try Again."); 429 shows `tooManyTries` with the wait; `unavailable` shows `notAvailableYet`

- [ ] **Step 1: Write the failing tests:** a good passkey lands on Home; a cancelled passkey sheet shows no error; a good code lands on Home; wrong code, used code and refused passkey render the identical message; the request screen shows the same "Check Your Messages" text whether or not the server knows the address; a pending challenge survives a remount; the code field has `textContentType="oneTimeCode"`; both screens pass at the largest text size.
- [ ] **Step 2: Run and watch them fail. Step 3: Implement. Step 4: Run tests and typecheck.**
- [ ] **Step 5: Commit.** `feat(mobile): add passkey and code sign-in`

---

### Task 5: Tabs, Communities and Home

**Files:**
- Create: `apps/mobile/src/app/(app)/_layout.tsx` (tabs), `home.tsx`, `rides.tsx`, `pass.tsx`, `alerts.tsx`, `account/index.tsx`
- Create: `apps/mobile/src/components/CommunitySwitcher.tsx`, `StateScreen.tsx`, `apps/mobile/src/theme.ts`
- Create: `apps/mobile/__tests__/shell.test.tsx`, `apps/mobile/__tests__/theme.test.ts`

**Interfaces:**
- Consumes: `useSession`, `GET /api/v1/dashboard`.
- Produces:
  - Five tabs in this order: Home, Rides, Pass, Alerts, Account, each with an SF Symbol and a label
  - `CommunitySwitcher`: a header button showing the current community; a sheet listing the rest; hidden when there is one community
  - Home: from the dashboard's `events`, `rides` and `requests` lists, the next event, the family's next ride and how many requests are still open; pull to refresh; nothing saved to disk
  - Rides, Pass and Alerts: a `StateScreen` saying what is coming, with no dead buttons
  - `communityColors(branding): { background: string; text: string }` with the contrast fallback from Global Constraints
  - `StateScreen({ kind: "offline" | "unavailable" | "empty" | "comingSoon", onRetry? })`

- [ ] **Step 1: Write the failing tests:** tabs render in order with labels; switching community refetches the dashboard with the new community header; one community hides the switcher; no communities shows "You're Not in a Community Yet" with a link to the website; a low-contrast brand color falls back to the default; offline shows `StateScreen` with Try Again.
- [ ] **Step 2: Run and watch them fail. Step 3: Implement. Step 4: Run tests and typecheck.**
- [ ] **Step 5: Commit.** `feat(mobile): add tabs, the community switcher and Home`

---

### Task 6: Account

**Files:**
- Create: `apps/mobile/src/app/(app)/account/phones.tsx`, `passkeys.tsx`, `privacy.tsx`, `delete.tsx`, `about.tsx`
- Create: `apps/mobile/src/session/lock.ts`, `apps/mobile/src/components/LockScreen.tsx`
- Create: `apps/mobile/__tests__/account.test.tsx`, `apps/mobile/__tests__/lock.test.tsx`

**Interfaces:**
- Consumes: 2A's device, passkey, account, export and deletion routes; `expo-local-authentication`; `expo-sharing` for the export file.
- Produces:
  - Account list: Your Phones, Passkeys, Face ID Lock (a switch), Privacy and Data, About, Sign Out
  - Your Phones: this phone marked "This iPhone"; Remove asks first; removing this phone signs out
  - Passkeys: "Add a Passkey to This iPhone"
  - Privacy and Data: "Download My Data" (writes a JSON file to the cache folder, opens the share sheet, deletes the file after) and "Delete My Account"
  - Delete My Account: shows what blocks deletion if anything does; otherwise asks the person to type the confirmation phrase the server expects; shows the date the deletion takes effect and a Cancel Deletion button
  - Face ID Lock: `lockEnabled()`, `setLockEnabled(on)`, `unlock(): Promise<boolean>`; with the lock on, returning to the app after 60 seconds away shows `LockScreen`; a blank cover is drawn whenever the app is not active, so the app switcher shows nothing
  - About: version and build, "Built by Harrison Ward Technology", links to Privacy and Terms on bandwagon.club

- [ ] **Step 1: Write the failing tests:** removing another phone refreshes the list; removing this phone signs out; export writes, shares and deletes the file; a blocked deletion lists the blockers and hides the confirm field; a wrong phrase shows the server's message; the lock shows after 60 seconds away and not after 10; a failed or cancelled Face ID keeps the lock up with Try Again and Sign Out; turning the lock on requires a successful Face ID first; the cover renders when the app state is `inactive`.
- [ ] **Step 2: Run and watch them fail. Step 3: Implement. Step 4: Run tests and typecheck.**
- [ ] **Step 5: Commit.** `feat(mobile): add Account with phones, passkeys, privacy and Face ID lock`

---

### Task 7: Problem Reports and the Accessibility Pass

**Files:**
- Create: `apps/mobile/src/reporting/report.ts`, `apps/mobile/src/reporting/scrub.ts`, `apps/mobile/src/components/ErrorBoundary.tsx`
- Create: `apps/mobile/__tests__/reporting.test.ts`, `apps/mobile/__tests__/accessibility.test.tsx`
- Modify: `apps/mobile/src/app/_layout.tsx`

**Interfaces:**
- Consumes: 2A's `POST /api/v1/client-errors`.
- Produces:
  - `scrub(text: string): string` removes email addresses, phone numbers, anything shaped like a token (20 or more URL-safe characters) and street-address-like runs
  - `report(error: unknown, screen: string): void` sends at most 5 reports a minute, never throws, and sends nothing when offline
  - `ErrorBoundary` shows "Something Went Wrong" with Try Again and reports once
  - An accessibility test that renders every screen and fails on any pressable without a label and role, any fixed-height text container, and any touch target under 44 points

- [ ] **Step 1: Write the failing tests:** scrub cases (an email, `+1 214 555 0100`, a 43-character token, "1234 Park Bend Dr"); the sixth report in a minute is dropped; a thrown render error shows the boundary and sends one report; the accessibility sweep over all screens.
- [ ] **Step 2: Run and watch them fail. Step 3: Implement and fix what the sweep finds. Step 4: Run tests and typecheck.**
- [ ] **Step 5: Commit.** `feat(mobile): report problems to BandWagon and check every screen for accessibility`

---

### Task 8: Proof on a Real iPhone

**Files:**
- Create: `docs/mobile/PHASE-2-TEST-RUN.md` (LEGO style, one bag per check)
- Modify: `docs/API-V1.md` (tick "proven on a real iPhone" with the date and build number), `docs/mobile/SETUP-GUIDE.md`, `CHANGELOG.md`

This task is done by Harrison with the build from TestFlight. Nothing here can be proven in CI.

- [ ] **Step 1: Staging is set to `APP_ATTEST_MODE=enforce`, with `APPLE_TEAM_ID` and `IOS_BUNDLE_ID` set.**
- [ ] **Step 2: A `preview` build is installed from TestFlight.**
- [ ] **Step 3: Work the bags in the test run doc:** sign in by code; add a passkey; sign out; sign in by passkey; switch communities with VoiceOver on; largest text size on every screen; dark mode; airplane mode; turn on Face ID lock and fail it once; remove the phone from the website and watch the app sign out; download data; start and cancel an account deletion.
- [ ] **Step 4: From a PC, run the script in the doc that asks staging for a code without an iPhone. Expected: refused.**
- [ ] **Step 5: Record results in the doc. Any failed bag is a bug to fix before production is set to `enforce`.**

---

## Done When

- Harrison has signed in on his iPhone both ways and switched communities with VoiceOver on (the design's Phase 2 test).
- A script without a real iPhone cannot get a code from staging.
- Production is still `closed`. Opening it is a separate decision after Task 8.

## Not in This Plan

- Ride lists and ride actions (Phase 3), push alerts (Phase 4), the Ride Pass and scanner (Phase 5), NFC (roadmap).
- Spanish, the App Store listing and review (Phase 6).
- Sign-up inside the app. New people start on the website or by invite.
