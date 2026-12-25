# BandWagon - iOS: Design

**Date:** December 25, 2026
**Status:** Approved by Harrison on December 25, 2026. Build plans: [Phase 0](../plans/2026-12-25-bandwagon-ios-phase-0-setup.md), [Phase 1](../plans/2026-12-25-bandwagon-ios-phase-1-api-foundation.md).
**Replaces:** the "Native App Decision (October 2026)" note in [V2-ROADMAP-AND-SPRINT-MAP.md](../../V2-ROADMAP-AND-SPRINT-MAP.md), which said "not yet."

Lines marked **(Harrison)** are decisions he made. Lines marked **(My Call)** are choices made for him to check. Everything else comes from the existing roadmap or the code.

## Why

Two things the web app can't do well on an iPhone:

1. **Alerts.** On iPhone, web alerts only work after a family adds BandWagon to the Home Screen and turns alerts on. Most families won't. A store app gets Apple alerts with one tap.
2. **Ride Passes.** The rider shows a pass, the driver scans it, the right kid gets in the right car. That needs the camera, Apple Wallet and, later, a tap.

## What Success Looks Like

A FloMoGo parent installs BandWagon from the App Store, signs in with a passkey, sees their family's rides, gets an alert when the driver is on the way, and the pickup is confirmed with one scan.

## Goals

- **(Harrison)** A real native iPhone app. Not the website in a shell.
- **(Harrison)** One app named BandWagon for every community. Sign in, pick your community, its colors load.
- **(Harrison)** For parents, kids and drivers. Community admin stays on the web.
- **(Harrison)** Apple push alerts from day one.
- **(Harrison)** Ride Pass: the rider's QR pass lives in Apple Wallet, the driver scans it with the camera. Built on the pickup check that already exists.
- **(Harrison)** Passkeys with Face ID to sign in.
- **(Harrison)** NFC stays on the roadmap and gets worked on (see NFC below).
- **(Harrison)** Same privacy rules as the site: no tracking, no background location, nothing saved on the phone.
- **(Harrison)** Lives in the BandWagon repo, on a branch, through pull requests. TestFlight to Harrison first, then FloMoGo families, then the App Store.

## Non-Goals (For Now)

- Android. The codebase is picked so Android comes later without a rewrite.
- iPad layout. iPhone only at first. **(My Call)**
- Admin screens, platform owner screens, Support Mode.
- Moving the website onto the new API. The site keeps working exactly as it does today.
- Roadmap extras the website doesn't have yet: push sign-in approvals, live location sharing, camera capture of driver documents, widgets and Live Activities. First release matches what the site does for families and drivers, plus alerts, passkeys and Ride Pass. **(My Call)**

## Anti-Goals

These would make the app a failure even if it works:

- Any ad or tracking SDK, or any data sent to a company that doesn't need it.
- Safety or privacy rules copied into the app. The server stays the only place those rules live.
- One community's data showing up in another.
- A kid's name, address or photo in an alert, a pass or a crash report.
- An app Apple rejects for being thin, for donation links, or for missing account deletion.

## Constraints

- **No Mac in the loop.** Builds run in the cloud and get tested on a real iPhone.
- **One maintainer.** Less to keep up beats more features.
- **v1 web is still at rc1.** The server is still moving, so the app's API needs its own stable, versioned contract.
- **No app-ready API today.** Every route under `apps/web/src/app/api/` trusts the `bw_session` browser cookie (`src/lib/auth.ts`). There is no `/api/v1`.
- **Sign-in code requests need Turnstile** (`api/auth/otp/route.ts`). Turnstile is a web check and has no native iPhone version.
- **Alerts are web push only** (`src/lib/push.ts`, VAPID). No Apple push path exists.
- **Communities are picked by web address** (`src/lib/tenant.ts`). A native app has no address bar, so it must say which community it means on each request.
- **Passkeys already line up.** The platform and every `{community}.bandwagon.club` address share one passkey home, `bandwagon.club` (`src/lib/passkey-policy.ts`). Custom domains like `flomogo.app` use their own.
- **Standing rules from the V2 roadmap apply:** WCAG 2.2 AA, VoiceOver, Dynamic Type, English and Spanish, feature flags, tests for community isolation.

## Approaches

| Approach | What It Is | Trade-Offs |
| --- | --- | --- |
| A. App Shell | The current site inside an App Store app, with push, scanner and Wallet bolted on | Fastest, one codebase. Feels like the site. Apple often rejects thin shells. |
| **B. Full Native With Expo (Picked)** | A real native app in TypeScript and React Native, talking to a new versioned API | True iPhone feel. Android nearly free later. Needs the API first, and a second front end to keep up. |
| C. Swift Only | Apple's own language and tools | Best iPhone feel. iPhone only forever, and hardest without a Mac. |

**Picked: B. (Harrison)** He chose full native over the shell. Expo is the tool **(My Call)**: the roadmap already named it the leading candidate, BandWagon is already TypeScript and React, and Expo builds iPhone apps in the cloud from any computer.

## The Design

### 1. The App

- **Name:** BandWagon. **Bundle ID:** `club.bandwagon.app`. **(My Call)**
- **Folder:** `apps/mobile` next to `apps/web`. Named "mobile" since the same code becomes the Android app later. **(My Call)**
- **Built with:** Expo (latest stable SDK on the day the project is created), TypeScript, Expo Router.
- **Look:** Standard iPhone navigation and controls, Apple's SF Symbols for icons, system font, light and dark by device setting. Each community's colors apply once you're inside it. Follows the Human Interface Guidelines and the Title Case rule for labels. **(My Call on SF Symbols in place of Lucide)**
- **Tabs:** Home, Rides, Pass, Alerts, Account. **(My Call)**
- **Words:** Every label comes from one string catalog from day one. English first. Spanish lands before the public release, as the roadmap requires.

### 2. The API (Server Work, Comes First)

A new `/api/v1` on `bandwagon.club`, used by the app only at first.

- **Thin layer.** Each v1 route calls the same `src/lib` functions the site uses today. No rule is written twice.
- **Signed in by token.** The app gets a random session token, stored hashed on the server in the existing session table (`auth_sessions`) and in the iPhone Keychain on the phone. Not a JWT, so one tap revokes it. **(My Call)**
- **Device list.** Each app sign-in is a named device a person can see and sign out from Account.
- **Community per request.** The app sends the community ID. The server checks the person is an active member before anything else. Wrong or missing means a clean "not allowed."
- **One alert format** for problems, input checks on every route, limits per account (never per network), audit log entries, and auto-made OpenAPI docs.
- **Tests per route**, including "can't read another community" tests.

### 3. Sign-In

- **Passkey first.** The app is linked to `bandwagon.club` with Apple's site association file, so passkeys made on any `{community}.bandwagon.club` page work in the app.
- **Code by email or text** as the backup, same as the site.
- **Bot check:** Apple App Attest stands in for Turnstile on app sign-ins. It proves the request came from the real BandWagon app on a real iPhone. Per-account limits stay. **(My Call)**
- **Face ID lock:** optional, after sign-in.
- **Known gap:** a passkey made on a custom domain (like `flomogo.app`) won't show up in the app. Those people sign in with a code once, then add a passkey in the app.
- **Kids:** same rules as the site. A student account only works with guardian consent on file.

### 4. Alerts

- **Straight to Apple.** BandWagon's own server sends to Apple Push Notification service. No relay through Expo or Google. **(My Call, for privacy)**
- **Same router.** Wherever the notification router sends a push today (`src/lib/notification-router.ts`), it also sends to the person's iPhones. Text and email fallbacks don't change.
- **Generic on the lock screen.** No kid's name, no address. Details show after the app opens. **(My Call)**
- **Settings:** people choose which alerts they get, like the site, plus an on or off switch per iPhone.

### 5. Rides

Same things the site does for families and drivers: see events, ask for a ride, offer seats, accept an offer, waitlists, trusted adults, and the ride day buttons (On My Way, I Have Arrived, Picked Up, Complete Ride). Maps hand off to Apple Maps or Google Maps. No map tracking inside the app.

### 6. Ride Pass

Built on the pickup check in `src/lib/pickup-handshake.ts`: it opens when the driver is on the way or has arrived, lasts 10 minutes, and both sides confirm.

- **Rider side:** the Pass tab shows the ride's QR code, the matching color, word and icon, and the four digit code.
- **Driver side:** a camera scanner in the app. The server confirms the driver is the one assigned to that ride.
- **Backup:** the four digit code, typed in. Always available.
- **Apple Wallet:** each confirmed ride can add a pass to Wallet. The pass carries a ride token only. No name, no address. The server only accepts it from the assigned driver during the ride window, so a screenshot is useless to anyone else. **(My Call on the token rules)**
- **Shared with the site.** The pass rules live on the server so the website gets the same Ride Pass.

### 7. NFC (Roadmap, Worked in Steps)

- **Step 1, a short test build:** prove an iPhone can tap a cheap NFC sticker and open the right pickup check.
- **Step 2, Tap to Confirm:** a driver gets a BandWagon NFC sticker or card for the car. The rider taps it, the app opens that ride's pickup check, and the same server confirm runs. QR and the code stay as backups.
- **Step 3, phone to phone:** making an iPhone act like a tap card needs a signed agreement with Apple and a special permission. Track it, apply when BandWagon has real usage to show.

NFC never blocks a release.

### 8. Privacy and Security

- Only the session token is stored on the phone, in the Keychain. No ride, family or address data is cached. Offline shows a friendly "You're Offline" screen. (The roadmap's offline ride cache is a later decision.)
- No location permission in the first release.
- Problem reports go to the self-hosted GlitchTip with names, addresses, phone numbers and tokens scrubbed. No other SDKs that phone home.
- Anonymous usage counts go to the self-hosted Umami with no device or person ID. **(My Call; builder confirms Umami accepts app events)**
- Account deletion and data export start inside the app. Apple requires in-app deletion. Export already has a route (`api/privacy/export`). If deletion isn't self-service on the server yet, Phase 2 adds it with the Account screen.
- No donation asks or payment links in the app at launch. They stay on the website until Apple's payment rules are checked. **(My Call)**
- Not in Apple's Kids Category. Age rating comes from Apple's questions, answered honestly.
- Over-the-air code updates are off at launch. Every change goes through a build and TestFlight. **(My Call)**

### 9. Building and Shipping

- **Cloud builds** with Expo's build service, then TestFlight. Expo's free plan covers 15 iPhone builds a month.
- **Signing keys** are held by Expo's build service, since there's no Mac to hold them. The App Store Connect key gets the smallest role that works. **(My Call; this is the one outside party trusted with signing)**
- **GitHub Actions:** type checks and tests for `apps/mobile` run on the normal Linux runner, only when that folder changes. No Mac runners.
- **App Review account:** a review-only community with made-up families, so Apple can sign in without touching real data.
- **Seller name:** the App Store lists "Harrison Ward" as the seller, since the Apple developer account is a personal one. **(Harrison)** A company name there needs a legal entity, such as an LLC, plus a D-U-N-S number. Apple doesn't accept a DBA. The account can be converted later if that changes.
- **US App Store only at launch.** Communities are US based, and an EU listing can put a personal developer's address and phone number on the public store page. **(My Call, for privacy)**
- **Docs:** a README with screenshots for `apps/mobile`, a What's New entry and CHANGELOG lines with every change, as CONTRIBUTING.md asks.

## Order of Work

| Phase | What | Done When |
| --- | --- | --- |
| 0. Setup | Expo account, App Store Connect app record, Apple push key, site association file | A blank BandWagon app installs from TestFlight |
| 1. API Foundation | `/api/v1`, token sessions, device list, a closed-by-default App Attest gate, docs, isolation tests | A script can sign in and read a family's rides, and can't read another community |
| 2. App Shell | Sign-in (passkey and code), the App Attest check, community switcher, tabs, Account (with deletion and export), GlitchTip | Harrison signs in on his iPhone and switches communities with VoiceOver on |
| 3. Rides | Events, ask, offer, accept, waitlist, ride day buttons | A full test ride works app to app and app to web |
| 4. Alerts | Apple push end to end, per-device settings | "Your driver is on the way." lands on a locked iPhone |
| 5. Ride Pass | Pass tab, camera scanner, code backup, Wallet pass | Wrong ride, wrong driver, expired and replayed passes are all refused |
| 6. Beta and Store | Spanish, accessibility pass, privacy answers, review account, FloMoGo beta, submit | Approved and live in the App Store |
| 7. NFC | Test build, then Tap to Confirm | A tap confirms a pickup, with QR still working |

Each phase is its own pull request or small set of them.

## Things Only Harrison Can Do

Step by step guides will come with Phase 0:

1. Create the Expo account for Harrison Ward Technology.
2. Create the app record and bundle ID in App Store Connect.
3. Create the Apple push key and, in Phase 5, the Wallet pass certificate.
4. Approve each pull request.
5. Test on his own iPhone.

## Where This Differs From the V2 Roadmap

- iOS starts before v1 web launch. The roadmap said after.
- iOS first, Android later. The roadmap had both together.
- No offline ride cache at first. The roadmap had one in Sprint 2.
- The October "measure Home Screen installs first" step is skipped.

The roadmap doc gets updated to match in the Phase 0 pull request.

## Left to the Builder

- Exact Expo SDK version and lowest iOS version supported (use Expo's default).
- Passkey library choice. `react-native-passkeys` is the leading pick.
- App Attest library choice and the server check that goes with it.
- Route by route list for v1, taken from what the app screens need.
- Table changes for devices and Apple push tokens.
- Wallet pass layout and how passes update or expire.
- How the review-only community is seeded and reset.

## Risks

- **Server still changing before v1 launch.** v1 routes are a contract with tests, so site changes can't break the app quietly.
- **Two front ends for one person.** Kept small by leaving admin on the web and matching the site feature for feature.
- **Apple review and kids.** Students use the app. Privacy answers, consent flow and the review account need to be right the first time.
- **Expo holds the signing keys.** Accepted for now. A Mac or a self-run build machine removes it later.

## Sources

- Expo plans and cloud builds: https://expo.dev/pricing and https://expo.dev/blog/apple-developer-program-explained-free-vs-paid
- Sending straight to Apple push from Expo apps: https://docs.expo.dev/push-notifications/sending-notifications-custom/
- Passkeys in Expo apps: https://www.npmjs.com/package/react-native-passkeys
- Apple's rule on in-app account deletion: https://developer.apple.com/support/offering-account-deletion-in-your-app
- Apple's NFC agreement and permission: https://developer.apple.com/support/nfc-se-platform
- Apple's seller name and enrollment rules: https://developer.apple.com/support/enrollment/
- Apple's EU trader contact rules: https://developer.apple.com/help/app-store-connect/manage-compliance-information/manage-european-union-digital-services-act-trader-requirements
