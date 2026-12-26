# BandWagon for iPhone

<img src="assets/icon.png" alt="BandWagon app icon" width="120" />

The native iPhone app for BandWagon, for parents, kids and drivers. Community admin stays on the website.

**Status:** Phase 2. You can sign in with a passkey or with a code sent by email or text. Signed in, there are five tabs. Home shows the next event, your next ride and your open requests, and you can switch communities. Account shows your name and signs you out. Rides, Ride Pass and Alerts say they're coming in later phases. Screenshots get added here in Phase 2, when there are real screens to show.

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
| `src/theme.ts` | A community's colors and the contrast check |
| `src/session/` | The sign-in token, who is signed in, and signed-in requests |
| `src/integrity/` | App Attest: the phone's registered key and the headers that sign a request |
| `src/strings/en.ts` | Every label the app shows |
| `src/strings/index.ts` | `t(key)`, the one way screens read a label |
| `__tests__/` | Unit tests |
| `assets/` | Icon and splash mark, made from the website's icon |

## Run the Checks

```powershell
cd apps\mobile
npm install
npm run typecheck
npm test
```

## App Attest

The server only takes sign-in requests from a real copy of the app. Wrap each one in `withAttestRetry` from `src/integrity/attest.ts`, and send the same body text that was signed:

```ts
withAttestRetry((headers) => request(path, { method: "POST", bodyText, headers }), "POST", path, bodyText);
```

It registers a key the first time, signs a fresh challenge for every request, sends signed requests one at a time, and tries once more with a new key if the server answers `not_allowed`. The key's ID is kept in the Keychain. Tests mock Apple's side, so signing is only proven by a run on a real iPhone.

## The Session

`useSession()` from `src/session/SessionProvider.tsx` is how a screen learns who is signed in. `status` is `loading`, `signedOut`, `signedIn` or `locked`. When the server can't be reached at start, `status` stays `loading`, `problem` says why, the token is kept and `retry()` tries again.

Make signed-in requests with `authedRequest()` from `src/session/store.ts`. It adds the token and the community header. If the server answers `not_signed_in`, the token is cleared, the app signs out and nothing is retried. `signOut()` always signs the app out. It rejects if the Keychain won't delete or blank the token, so the screen calling it has to catch that.

The Keychain holds the token and the ID of the last community picked (plus a pending sign-in code's challenge, below). `src/session/lock.ts` says the Face ID lock is off until the lock is built.

## Signing In

`src/app/_layout.tsx` decides which screens exist: signed in gets the tabs in `src/app/(app)/`, anyone else gets `src/app/(auth)/`.

- **Passkey.** `signInWithPasskey()` in `src/auth/passkey.ts` hands the server's options to the iPhone's passkey sheet. Closing the sheet shows nothing.
- **Code.** `src/auth/code.ts` asks for a code and trades it for a token. For 10 minutes the Keychain also holds the pending challenge's ID and when it was issued, so reopening the app returns to the code screen. The address and the code are never stored.
- **Messages.** `src/auth/message.ts` gives every refused code or passkey the same words, so a screen never shows whether an address has an account. A refused app check, after its one retry, says to update the app instead.
- **Adding a Passkey.** After a code sign-in the app offers it once. The server allows it for 10 minutes after sign-in.

The server only takes `label` and `appVersion` about the phone, and the label is the model name.

## Tabs, Communities and Home

`src/app/(app)/_layout.tsx` sets up the iPhone's own tab bar (Expo Router's `NativeTabs`) with SF Symbols: Home, Rides, Pass, Alerts and Account. `src/app/index.tsx` sends a signed-in person from `/` to `/home`.

- **Home.** `useDashboard()` in `src/home/dashboard.ts` asks `GET /api/v1/dashboard` for the community on screen and drops an answer for any other. Pull down to ask again, which also reloads your communities with `reload()` from the session. With no community, **Check Again** does the same. Nothing from it is saved on the phone. The answer's fields aren't in the OpenAPI document, so the `Dashboard` type follows `apps/web/src/lib/product.ts` and no test compares them.
- **Open Requests.** The count uses the same statuses as the website's home: `open`, `pending_approval` and `matched`.
- **Communities.** The header button opens a sheet of your other communities. With one community there's no button.
- **Colors.** `communityColors()` in `src/theme.ts` puts white or navy on the community's color, whichever reads better. Under 4.5 to 1 it uses navy and gold. Only the Home header uses it.
- **In Place of Content.** `StateScreen` covers offline, unavailable, no communities and coming soon.

## Which Server a Build Uses

| Build Profile | Server |
| --- | --- |
| `preview` | `https://staging.bandwagon.club` |
| `production` | `https://bandwagon.club` |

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
- **Every build after that:** on GitHub, open **Actions**, pick **Mobile Build**, then **Run Workflow**.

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
