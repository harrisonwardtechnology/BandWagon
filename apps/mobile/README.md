# BandWagon for iPhone

<img src="assets/icon.png" alt="BandWagon app icon" width="120" />

The native iPhone app for BandWagon, for parents, kids and drivers. Community admin stays on the website.

**Status:** Phase 2. You can sign in with a passkey or with a code sent by email or text. Signed in, there are five tabs. Home shows the next event, your next ride and your open requests, and you can switch communities. Account has your phones, passkeys, the Face ID lock, your data and account deletion, About and Sign Out. Rides, Ride Pass and Alerts say they're coming in later phases. There are no screenshots yet, because the app has not run on a real iPhone.

## Where Things Are

| Path | What |
| --- | --- |
| `app.config.ts` | App name, bundle ID, icon, linked site for passkeys |
| `eas.json` | Build profiles for Expo's build service, with each one's server |
| `src/app/` | Screens. Every file is a route. |
| `src/config.ts` | The server this build talks to |
| `src/api/` | The API client, its problems and the answer types |
| `src/auth/` | Sign-in by passkey and by code, and the messages for when it fails |
| `src/components/` | Pieces the screens share, the community switcher and the offer to add a passkey |
| `src/home/` | What Home shows and how it's fetched |
| `src/account/` | Loading and messages for the Account screens, and Download My Data |
| `src/reporting/` | Problem reports and the cleaning done before one is sent |
| `src/theme.ts` | A community's colors and the contrast check |
| `src/session/` | The sign-in token, who is signed in, signed-in requests and the Face ID lock |
| `src/integrity/` | App Attest: the phone's registered key and the headers that sign a request |
| `src/strings/en.ts` | Every label the app shows |
| `src/strings/index.ts` | `t(key)`, the one way screens read a label |
| `__tests__/` | Unit tests |
| `test-support/` | Helpers the tests share |
| `assets/` | Icon and splash mark, made from the website's icon |

## Run the Checks

```powershell
cd apps\mobile
npm install
npm run typecheck
npm test
```

The type check runs twice: the app without Node's types, because the iPhone has no Node, then the tests with them (`__tests__/tsconfig.json`). Expo's own types let any member of `process` through, so `__tests__/node-globals.test.ts` allows only `process.env`.

## App Attest

The server only takes sign-in requests from a real copy of the app. Wrap each one in `withAttestRetry` from `src/integrity/attest.ts`, and send the same body text that was signed:

```ts
withAttestRetry((headers) => request(path, { method: "POST", bodyText, headers }), "POST", path, bodyText);
```

It registers a key the first time, signs a fresh challenge for every request, sends signed requests one at a time, and tries once more with a new key if the server answers `not_allowed`. The key's ID is kept in the Keychain. Tests mock Apple's side, so signing is only proven by a run on a real iPhone.

## The Session

`useSession()` from `src/session/SessionProvider.tsx` is how a screen learns who is signed in. `status` is `loading`, `signedOut`, `signedIn` or `locked`. When the server can't be reached at start, `status` stays `loading`, `problem` says why, the token is kept and `retry()` tries again.

Make signed-in requests with `authedRequest()` from `src/session/store.ts`. It adds the token and the community header. If the server answers `not_signed_in`, the token is cleared, the app signs out and nothing is retried. `signOut()` always signs the app out. It rejects if the Keychain won't delete or blank the token, so the screen calling it has to catch that.

Before something slow or left waiting, such as a download or an alert with a destructive button, take `sessionPass()` from the same file, and check it before going on. It turns false once the app locks or signs out.

The Keychain holds the token, the ID of the last community picked and whether the Face ID lock is on (plus a pending sign-in code's challenge, below, and the App Attest key's ID). `src/session/keys.ts` lists every key, and a test fails when one is used that isn't listed.

The Keychain outlives deleting the app. `clearIfFreshInstall()` in `src/session/freshInstall.ts` wipes every listed key on the first start after an install, which it knows by a missing empty file in the documents folder. Await it before reading the Keychain at start. If that file can't be read or written, nothing is wiped.

## Signing In

`src/app/_layout.tsx` decides which screens exist: signed in gets the tabs in `src/app/(app)/`, anyone else gets `src/app/(auth)/`.

- **Passkey.** `signInWithPasskey()` in `src/auth/passkey.ts` hands the server's options to the iPhone's passkey sheet. Closing the sheet shows nothing. When Face ID isn't set up, or is off for BandWagon, `react-native-passkeys` fails before any sheet, and the message says to turn it on or use a code.
- **Code.** `src/auth/code.ts` asks for a code and trades it for a token. For 10 minutes the Keychain also holds the pending challenge's ID and when it was issued, so reopening the app returns to the code screen. The address and the code are never stored.
- **Messages.** `src/auth/message.ts` gives every refused code or passkey the same words, so a screen never shows whether an address has an account. A refused app check, after its one retry, says to update the app instead.
- **Adding a Passkey.** After a code sign-in the app offers it once. The server allows it for 10 minutes after sign-in.

The server only takes `label` and `appVersion` about the phone, and the label is the model name.

## Tabs, Communities and Home

`src/app/(app)/_layout.tsx` sets up the iPhone's own tab bar (Expo Router's `NativeTabs`) with SF Symbols: Home, Rides, Pass, Alerts and Account. `src/app/index.tsx` sends a signed-in person from `/` to `/home`.

- **Home.** `useDashboard()` in `src/home/dashboard.ts` asks `GET /api/v1/dashboard` for the community on screen and drops an answer for any other. It asks again when the app comes back from the background, after any unlock. Pull down to ask again, which also reloads your communities with `reload()` from the session. With no community, **Check Again** does the same. Nothing from it is saved on the phone. The answer's fields aren't in the OpenAPI document, so the `Dashboard` type follows `apps/web/src/lib/product.ts` and no test compares them.
- **Open Requests.** The count uses the same statuses as the website's home: `open`, `pending_approval` and `matched`.
- **Communities.** The header button opens a sheet of your other communities. With one community there's no button.
- **Colors.** `communityColors()` in `src/theme.ts` puts white or navy on the community's color, whichever reads better. Under 4.5 to 1 it uses navy and gold. Only the Home header uses it.
- **In Place of Content.** `StateScreen` covers offline, unavailable, no communities and coming soon.

## Account

The screens are in `src/app/(app)/account/`, under the iPhone's own header with its Back button.

- **Your Phones.** `GET /api/v1/devices`. Each shows when it was last used. The one you're using says "This iPhone". **Remove** asks first, and removing this iPhone signs it out. An alert left open across a lock does nothing.
- **Passkeys.** Adds a passkey to this iPhone. The server allows it for 10 minutes after sign-in.
- **Download My Data.** `src/account/export.ts` writes the export to a JSON file in the cache folder, opens the share sheet and deletes the file, even if sharing fails. A file left behind by a closed app is deleted at the next start. It's never logged. If the app locks or signs out before the share sheet opens, nothing is shared.
- **Delete My Account.** Shows what blocks deletion, or takes the phrase `DELETE MY ACCOUNT`. A scheduled deletion shows its date and **Cancel Deletion**. A blocked one lists why and gives the date as the next try. One being processed can't be cancelled.
- **About.** Version and build, the server when it isn't `bandwagon.club`, who built it, and Privacy and Terms on the build's server, opened in the browser.

## Face ID Lock and the Privacy Cover

- **The setting.** Turning it on or off takes a successful Face ID. `src/session/lock.ts` keeps it in the Keychain.
- **When It Locks.** At start, and on coming back after 60 seconds or more away, counted from when the app stopped being in front, in case iOS stops it before it hears about the background. `LockScreen` has **Try Again** and **Sign Out**, and signing out needs no unlock. iOS offers the passcode if Face ID keeps failing.
- **While Locked.** `authedRequest()` and Download My Data refuse to start. Only the session's own load and sign-out, which use `sessionRequest()`, go through.
- **The Cover.** Whether the lock is on or not, a cover with only the app's name is drawn while the app isn't active, for the app switcher to show. It's skipped while one of the app's own system sheets is open. How the app switcher really looks is unproven until the [Test Run](../../docs/mobile/PHASE-2-TEST-RUN.md).
- **System Sheets.** The passkey and Face ID prompts make the app "inactive". Wrap any call that opens a system sheet in `withSystemSheet()` from `src/session/sheets.ts`, so the cover doesn't draw over it. The cover still draws if the app goes to the background.
- **Above Everything.** Both use `FullWindowOverlay` from `react-native-screens`, so they sit over sheets and modals too. Jest can't show how that looks. It needs a check on a real iPhone.

## Problem Reports

`report(error, screen)` in `src/reporting/report.ts` sends `POST /api/v1/client-errors`. It holds the error's message and stack, the screen's route (such as `(app)/home`, never its values) and the app version.

- **Cleaning.** `scrub()` removes email addresses, phone numbers, street addresses, runs of 20 or more token characters, six digit codes and quoted words with a space in them. A name that isn't quoted can't be recognized, so never put anything from the server or a person into an error's message.
- **Limits.** At most 5 a minute. Offline, signed out, too many tries and unavailable are normal and aren't reported. A report that can't be sent is dropped.
- **Who It Counts Against.** The sign-in token, and the App Attest key's ID for when the server no longer takes the token. With neither, nothing is sent.
- **When.** A failure a screen shows only as "Something went wrong" is reported by `useFailureWords()` in `src/reporting/useFailureWords.ts`, which gives the words to show. Use it wherever a screen catches a failure. `ErrorBoundary` in `src/components/ErrorBoundary.tsx` reports a screen that breaks while drawing, and shows **Something Went Wrong** with **Try Again**. It sits under the lock.

## Accessibility

`__tests__/accessibility.test.tsx` draws every screen and state and fails on a control with no label or role, a touch target under 44 points, a fixed or capped text size, or anything outside a scroll view. It also fails when a route file is added without being listed there. It can't judge how VoiceOver sounds or how large text looks, which the [Test Run](../../docs/mobile/PHASE-2-TEST-RUN.md) checks on a real iPhone.

## Which Server a Build Uses

| Build Profile | Server |
| --- | --- |
| `preview` | `https://staging.bandwagon.club` |
| `production` | `https://bandwagon.club` |
| `staging` | `https://staging.bandwagon.club` |

`staging` is a store build like `production`, so it goes to TestFlight. It shares the app record with production builds, so offer only one of them to outside testers at a time. `preview` installs from Expo's link instead.

Each profile in `eas.json` sets `EXPO_PUBLIC_API_BASE_URL`. With nothing set, as in local tests, the app uses production. An address that doesn't start with `https://` stops the app at startup.

Passkeys work for `bandwagon.club`, and a build for another `bandwagon.club` host is associated with that host too (`app.config.ts`). Staging must have `APPLE_TEAM_ID` and `IOS_BUNDLE_ID` set, so it serves the site association file.

## The Saved API Document

`src/api/types.ts` is written by hand, and `__tests__/api-types.test.ts` compares it with `__tests__/fixtures/openapi.json`, a saved copy of the server's OpenAPI document. When an API route changes, save a new copy and fix any type the test names. With `npm install` done in `apps/web`:

```powershell
cd apps\web
node --experimental-strip-types -e "import('./src/lib/api-v1/openapi.ts').then(m => require('fs').writeFileSync('../mobile/__tests__/fixtures/openapi.json', JSON.stringify(m.buildOpenApiDocument(), null, 2) + '\n'))"
```

## Make a Build

There is no Mac in the loop. Builds run on Expo's build service and land in TestFlight.

- **First build:** follow the [Setup Guide](../../docs/mobile/SETUP-GUIDE.md).
- **Trying it on staging:** follow the [Phase 2 Test Run](../../docs/mobile/PHASE-2-TEST-RUN.md). It uses a `staging` build, installed from TestFlight.
- **Every build after that:** on GitHub, open **Actions**, pick **Mobile Build**, then **Run Workflow**. Pick the `production` or `staging` profile.

## House Rules

- No text literals in screens. Add the label to `src/strings/en.ts` and read it with `t()`. `__tests__/strings.test.ts` catches any text of two or more words in `src/app` and `src/components`.
- Every network call goes through `request()` in `src/api/client.ts`. Signed-in ones go through `authedRequest()`.
- Labels and headings use Title Case with small words lowercase.
- No ad, analytics or tracking packages. `__tests__/config.test.ts` catches the common ones by name in this app's own dependency list. Read what a new package does before adding it.
- No over-the-air updates. Every change ships through a build and TestFlight.
- Nothing secret in this folder: no tokens, no key files, no Apple Team ID.
- Uploads to EAS follow the `.gitignore` at the top of the repository. There is deliberately no `.easignore`: EAS reads one only from the top folder, and it would replace every `.gitignore`.
- Expo changes with every SDK release. Before using an Expo API, check the docs for the SDK version in `package.json`.

## More

- [Design](../../docs/superpowers/specs/2026-12-25-bandwagon-ios-design.md)
- [Phase 0 Plan](../../docs/superpowers/plans/2026-12-25-bandwagon-ios-phase-0-setup.md)

Built by Harrison Ward Technology
