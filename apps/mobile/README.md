# BandWagon for iPhone

<img src="assets/icon.png" alt="BandWagon app icon" width="120" />

The native iPhone app for BandWagon, for parents, kids and drivers. Community admin stays on the website.

**Status:** Phase 5. You can sign in with a passkey or with a code sent by email or text. Signed in, there are five tabs. Home shows the next event, your next ride and your open requests, and you can switch communities. Account has your phones, passkeys, trusted adults, the Face ID lock, your data and account deletion, About and Sign Out. On Rides a family asks for a ride and accepts a driver's offer, and on its Drive view a driver offers seats. Tapping a ride opens it, with the ride day buttons and the exact addresses. On Alerts you turn alerts on for this iPhone, send a test, choose what you get and see recent alerts. On Pass a rider shows a pass, and a driver scans it, checks riders off or verifies a pickup. There are no screenshots yet, because the app has not run on a real iPhone.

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
| `src/home/` | What Home shows |
| `src/rides/` | The ride overview every ride screen shares, ride actions, one function for each ride route, and the words for times and statuses |
| `src/components/rides/` | The pieces of the ride screens |
| `src/alerts/` | The iPhone's alert permission, its Apple push token, and telling the server about both |
| `src/pass/` | Ride passes: showing one, scanning, checking off, the two-sided pickup check and Apple Wallet |
| `src/components/pass/` | The pieces of the pass screens |
| `src/account/` | Loading and messages for the Account screens, and Download My Data |
| `src/reporting/` | Problem reports and the cleaning done before one is sent |
| `src/theme.ts` | A community's colors and the contrast check |
| `src/session/` | The sign-in token, who is signed in, signed-in requests and the Face ID lock |
| `src/integrity/` | App Attest: the phone's registered key and the headers that sign a request |
| `src/strings/en.ts` | Every label the app shows |
| `src/strings/index.ts` | `t(key)`, the one way screens read a label |
| `__tests__/` | Unit tests |
| `__mocks__/` | The made-up `expo-notifications` every test gets |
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

## Native Modules

Packages with their own iPhone code, so a change to one needs a new build:

| Package | What For |
| --- | --- |
| `@expo/app-integrity` | App Attest |
| `react-native-passkeys` | The passkey sheet |
| `@react-native-community/datetimepicker` | The pickup date and time picker |
| `expo-notifications` | Alerts: iOS's permission, Apple's own token, and receiving |
| `expo-camera` | The driver's scanner. It reads QR codes only, with no microphone |
| Expo's own modules | Keychain, Face ID, files, sharing, device and app details |

`expo-camera` also brings three packages into the lockfile for its web scanner: `barcode-detector`, `zxing-wasm` and `@types/emscripten`. None of them is in the iPhone app.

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

The Keychain holds the token, the ID of the last community picked, whether the Face ID lock is on and whether alerts are switched off here (plus a pending sign-in code's challenge, below, and the App Attest key's ID). `src/session/keys.ts` lists every key, and a test fails when one is used that isn't listed.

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

- **Home.** `useDashboard()` in `src/home/dashboard.ts` picks the next event, the next ride and the open requests out of the shared ride overview, below. Pulling down or **Try Again** asks again, and also reloads your communities with `reload()` from the session. With no community, **Check Again** does the same.
- **Open Requests.** The count is the requests still `open` or `pending_approval`, the same ones **My Rides** lists. A matched one shows as its ride. The website's home counts matched ones too.
- **Communities.** The header button opens a sheet of your other communities. With one community there's no button.
- **Colors.** `communityColors()` in `src/theme.ts` puts white or navy on the community's color, whichever reads better. Under 4.5 to 1 it uses navy and gold. Only the Home header uses it.
- **In Place of Content.** `StateScreen` covers offline, unavailable, no communities and coming soon. VoiceOver reads out the first two when they appear.
- **Offline or Not Answering.** "You're Offline" is only for a failed network. A server that takes too long, sends the app elsewhere or refuses says "BandWagon Isn't Answering Right Now". iOS doesn't say in a way the app can rely on that a server refused the connection, so that one still reads as offline.

## Rides

- **Reading.** `useRides()` in `src/rides/store.ts` gives `overview`, `state` (`loading`, `ready`, `offline` or `unavailable`) and `refresh()`. Every screen that calls it shares one `GET /api/v1/dashboard` for the community on screen. It asks again once each time the app comes back from the background, after any unlock. The overview is only in memory, and it's emptied when the app locks, signs out or changes community.
- **Doing Something.** `useRideAction()` in `src/rides/useRideAction.ts` gives `run()`, `busy` and `words`. Send the write with `safeWrite()`, which adds the key and the community and waits 30 seconds:

  ```ts
  const body = { toStatus: "arrived" };
  await run(`status:${ride.id}`, body, (key, communityId) =>
    safeWrite("POST", `/api/v1/rides/${ride.id}/status`, key, communityId, body),
  );
  ```

  It sends one at a time for a community, whichever screen asks, and `busy` is true on all of them meanwhile. It puts the answer in the store. A failure sets `words`, for `ErrorText`. If the app locks, signs out or changes community first, nothing from the answer is shown.
- **Trying Again.** After a failure, the same action with the same body reuses its `Idempotency-Key`, so a lost answer doesn't make two rides. Every screen shares the keys, so that holds for a form that was closed and opened again, and after a lock. A key lasts until any action works in that community, because that answer shows what is true and a later tap is a new one. Signing out or closing the app forgets them all. The key isn't a secret, it's only in memory, and only a hash of the body is kept beside it. See [Sending a Write Again](../../docs/API-V1.md#sending-a-write-again).
- **Other Writes.** `useKeyedAction()` is the same without the store, for a route that doesn't answer with the overview.
- **Words.** `src/rides/format.ts` has the day, time, direction and status labels. A value the server adds later still gets plain words, because `t()` throws without a key.
- **When.** `rideWhen()` in the same file is the one rule for when a ride, request, carpool or place in line happens: a set time if there is one, otherwise the event's day and time, with the day alone for an all-day event, otherwise "Time Not Set". A request card says nothing when its event's time isn't sent, because then it's unknown and not unset.
- **Routes.** `src/rides/api.ts` has one function for each ride and trusted adult route. A write takes the key and community from `run()`. `__tests__/rides-api.test.ts` fails when a path, method or field isn't in the saved API document.
- **The Rides Tab.** The screens are in `src/app/(app)/rides/`. **My Rides** lists every event the server sends (tap one to ask for a ride to it), open requests and rides. A request's screen has **Accept** on each offer, and **Approve** and **Not This Time** when `needsApproval` is true. **Not This Time** asks first, because it can't be undone. A helped child's matched request that has no ride to show is listed with the rides. Tapping a ride here or in **Drive** opens it. `listedEvents()` in `src/home/dashboard.ts` puts the started events last, and they say so. Home's next event is only ever one that hasn't started.
- **Driving.** **Drive** lists the rides you're driving that aren't over, then the community's open requests with their general pickup area. **Offer a Ride** opens a form with seats (it starts from your driver profile), an optional pickup time and a note. A request you've offered on says so, and changing that offer stays on the website. When `driver.ready` is false there are no requests or offers, only a card about finishing driver setup. Its button shows only for an `https` address on the server the app talks to. If the server refuses an offer as not allowed or not found, its words are shown and the overview is read again.
- **Ride Day.** `ride/[id].tsx` shows one ride and a button for each of its `nextStatuses`, with the next step large. **Cancel Ride** and **Mark No-Show** ask first, and Cancel takes an optional reason, kept only until it's sent. Once the status changes, every one of these buttons waits a second, so a second tap can't press the next step, and VoiceOver says the new status. A driver whose pickup must be checked is told so from the start. After a refusal the server's words are shown until the ride's status changes, and the overview is read again. When the ride is On My Way or Arrived and the server says it needs a pickup check this person may do, **Verify Pickup** opens it (see [Ride Pass](#ride-pass)). Where that isn't offered and **Picked Up** isn't allowed, a button opens the Rides page of the website the build talks to. Pulling down reads the overview again.
- **Carpools.** **My Rides** ends with the community's upcoming carpools. The waitlist route refuses a carpool with open seats, so one with room offers an ask button, which opens the form going the same way (a direction the form doesn't know has to be chosen) and on the carpool's event when exactly one listed event has its title and start. When none or several do, the event has to be chosen. A row says when your family already rides in it. A full one offers **Join the Waitlist** for the person's own family only, never for a child they help, and nobody is chosen for them when there's more than one. A full one with `waitlistsEnabled` false only says it's full.
- **Places in Line.** They're listed first. A waiting one shows the place and **Leave the Waitlist**, and an ended one says why. An offered one has **Take the Seat** and **No Thanks** until `standbyOfferExpiresAt` has passed by the phone's clock, which `useNow()` reads each time the list draws. It opts out of the React Compiler, which would otherwise keep the first answer. Leaving and passing ask first. `useWaitlistActions()` keeps a refusal with its card and reads the overview again.
- **Who's Waiting.** The driver's ride screen lists the ride's `waitlist`, with nothing to press.
- **Exact Addresses.** `AddressReveal` asks for an address only on a tap, and the server records every look. The address is in that component's state and nowhere else. It's dropped when the screen loses focus, the app stops being active (lock on or off), the app locks or the community changes, and an answer that comes after any of those is never shown. Never pass it to a route, a log, `report()` or `useFailureWords()`.
- **Maps.** `src/rides/maps.ts` builds the Apple Maps and Google Maps links. A maps app gets the address only when its button is tapped. Google's shows only when iOS says the app is there, which needs `comgooglemaps` in `LSApplicationQueriesSchemes`. iOS puts the link in its error when a map can't be opened, so that error isn't reported.
- **Changing Seats.** The driver of a confirmed ride can set how many seats the car has for riders. The stepper starts from the ride's `seatsTotal`, which counts the taken seats too, and sends the new total, from 1 to 12.
- **Moving On.** `useStillInFront()` in `src/rides/useStillInFront.ts` says whether a screen may still navigate once its action has worked. Use it instead of `isFocused()`, which stays true when a change of community has drawn the screen afresh.
- **Asking.** **Add a Pickup Time** opens the iPhone's own picker, which starts at the event (noon for an all-day one). `src/rides/pickupTime.ts` has that start and the time sent. A start that has passed becomes now, and a past time is never sent. The start is worked out from the moment the time is added, so it doesn't move on its own and trying again after a lost answer sends the same one. A rider is picked for you only when there's just one. The form never puts one choice in another's place: a rider or event that's no longer listed has to be chosen again. The offer form uses the same picker (`src/components/rides/PickupTime.tsx`), starting at the time the family asked for, or the event. Every choice on both forms is held while it's sent, because a changed one would be a new request after a lost answer. What's typed lives in the form only, so it's gone when the screen closes, the app locks or the community changes. A trusted adult asking for a child gets no seats or drop-off fields.
- **Hidden Tabs.** The tab bar draws every tab, so Rides draws nothing until it's first opened and shows a problem only while it's in front. Otherwise VoiceOver would read it twice.

## Account

The screens are in `src/app/(app)/account/`, under the iPhone's own header with its Back button.

- **Your Phones.** `GET /api/v1/devices`. Each shows when it was last used. The one you're using says "This iPhone". **Remove** asks first, and removing this iPhone signs it out. An alert left open across a lock does nothing.
- **Passkeys.** Adds a passkey to this iPhone. The server allows it for 10 minutes after sign-in.
- **Download My Data.** `src/account/export.ts` writes the export to a JSON file in the cache folder, opens the share sheet and deletes the file, even if sharing fails. A file left behind by a closed app is deleted at the next start. It's never logged. If the app locks or signs out before the share sheet opens, nothing is shared.
- **Delete My Account.** Shows what blocks deletion, or takes the phrase `DELETE MY ACCOUNT`. A scheduled deletion shows its date and **Cancel Deletion**. A blocked one lists why and gives the date as the next try. One being processed can't be cancelled.
- **About.** Version and build, the server when it isn't `bandwagon.club`, who built it, and Privacy and Terms on the build's server, opened in the browser.
- **Trusted Adults.** `trusted-adults.tsx` lists `GET /api/v1/trusted-adults`: the household's trusted adults (which children, what they may do, when it ends), invitations still waiting, and the families you help. It reads again each time it comes to the front, and when a write it didn't send itself finishes, and keeps nothing once it closes, locks or the community changes. **Pause** and **Resume** send at once. **Remove**, **Cancel Invitation** and **Stop Helping This Family** ask first. Someone who manages no household sees only the families they help. Every permission and status has words in `src/rides/format.ts`, and a test fails when the saved API document gains one without them.
- **Inviting.** `invite-trusted-adult.tsx` invites by email only, and the person accepts on the website. No permission or child is chosen for you, only your own children are offered, and a past end is never sent. The typed address lives in the form only. While an invitation is being sent the form is locked and both ways back are off. Afterwards only the server's masked hint is shown, and only for the invitation the answer's `invitationId` names. When that one isn't listed, no address or card is shown. Cancelling asks with the address in the question. When `emailSent` is false the screen says so and offers **Cancel Invitation** right there.
- **After a Change.** These writes answer with the trusted adults lists, not the ride overview, so `useTrustedAction()` in `src/rides/useTrustedAction.ts` reads the overview again. That keeps who you may ask for a ride for up to date.

## Alerts

- **In Step.** `useAlertSync()` in `src/alerts/sync.ts` is mounted once in `src/app/_layout.tsx`. It checks after a sign-in or an unlock, each time the app comes to the front, and when Apple hands over a token. Allowed in iOS and switched on, the server gets the phone's token. Turned off in iOS Settings or switched off here, the server is told to forget it. Never asked for, nothing is sent. A failed send waits for the next check.
- **Asking.** `askForAlerts()` in `src/alerts/permission.ts` is the only code that can make iOS show its prompt, and a test fails if any other file could. Only the Alerts tab's **Turn On Alerts** button calls it. Never call it at launch or sign-in.
- **The Switch for This iPhone.** `switchAlerts(on)` and `alertsSwitchedOn()` in `src/alerts/sync.ts`. "Off" is one word in the Keychain (`alertsOff`), so it's still off when the app starts again. It goes whenever the sign-in token goes, and a new sign-in clears it too. Until it has been read, nothing is sent. `syncAlerts()` checks again right away, for after the prompt.
- **When the Server Has It Wrong.** `tellServerAgain()` sends the token, or the off, again. Call it once when what the server says of this phone isn't what the phone wants.
- **The Token.** It comes straight from Apple. `getExpoPushTokenAsync()` is never called, so Expo's push service never hears of the phone. The token is only in memory and only sent to `/api/v1/devices/current/push-token`. Never log, report, save or show it. `__tests__/strings.test.ts` holds `src/alerts/`, `src/components/alerts/` and the Alerts tab to the same rule as ride data.
- **Which Apple Service.** `pushEnvironment()` in `src/alerts/token.ts` reads it from the running build's provisioning profile. Apple takes the profile out of TestFlight and App Store builds, and those always use production. When it can't tell, such as on a simulator, no token is sent.
- **Signing Out.** `signOut()` first has iOS stop taking alerts for the app, which needs no network, and asks the server to forget the token. It waits 5 seconds at most and goes on whatever happens. The alerts already on the iPhone are taken off as well, so the next person can't see or tap them. A sign-out the server forced, and a start with no sign-in, do both too. A lock, another community or the switch going off takes nothing off. The next sign-in starts them again. When a tapped sign-out can't reach the server, Sign In says this iPhone is still listed as signed in, and how to finish (`signOutUnheard` in `useSession()`). That's in memory only and goes with the next sign-in.
- **The Tab.** `src/app/(app)/alerts.tsx` asks the phone first: never asked, turned off in iOS Settings (with **Open Settings**), or allowed, with the switch for this iPhone. A simulator says alerts aren't available on it. The title says alerts are on only once the server has said so, and **Checking** until it has answered. The same goes for off. The person's own switches and Recent Alerts show in every one of these states. It reads both again when the app comes to the front.
- **The Settings.** `useAlertSettings()` in `src/alerts/useAlertSettings.ts` reads `GET /api/v1/alert-settings` for the community on screen each time the tab comes to the front, and drops it on a lock, a sign-out or another community. A tap sends only the switch it changed, one at a time, and the screen shows the server's answer. **Send a Test Alert** shows a refusal in the server's words.
- **Out of Step.** When this iPhone wants alerts and the server says they're off, or the other way around, a load tells the server again once, reads once more, and otherwise says so with **Try Again**. That covers a real iPhone that has no token yet. The tab asks `canRegisterToken()` in `src/alerts/sync.ts` first and never asks Apple for a token itself.
- **Waiting on Apple.** The tab never stays busy more than 10 seconds for a token.
- **No Community.** The switch for this iPhone still works, and **Check Again** asks who you're in, as on Home (`src/session/useCommunityCheck.ts`).
- **Trying It.** Alerts need a real iPhone, an Apple push key and the server settings. The [Phase 4 Test Run](../../docs/mobile/PHASE-4-TEST-RUN.md) goes through all of it.
- **Recent Alerts.** `src/components/alerts/RecentAlerts.tsx` words each type, channel and status. A test fails when the website's router gains a type without words.
- **An Alert While the App Is Open.** `src/alerts/incoming.ts` sets the library's handler as the file loads: banner and sound, no badge. `useIncomingAlerts()`, mounted once in `src/app/_layout.tsx`, then reads the rides again for the community on screen. It never moves to another screen or community. Locked or signed out, the banner shows and nothing is read.
- **A Tap.** Only the alert's type (`t`) and community (`o`) are read, from the notification trigger's `payload`. On iOS, `content.data` is empty for our alerts. The tap is held in memory, the newest one only, until the app is signed in, unlocked and in front, and no screen is holding itself open. Invite a Trusted Adult does that with `useHoldOpen()` from `src/session/holding.ts`, while it sends and until its result is closed. Then the community is switched if need be and the screen opens, once. It's dropped after 5 minutes, on sign-out and when the account changes. Nothing from an alert is saved, logged or reported.
- **Where a Tap Goes.** `destinationFor()` in `src/alerts/destination.ts` has one row for each type the server has words for. `other`, the server's word for the rest, opens Home in its community. Anything else, or a community the person isn't in, opens Home and switches nothing. A test in `apps/web` fails when the server gains a type without a row.
- **The Build.** The plugin in `app.config.ts` adds one entitlement, `aps-environment`, set to `production`. There is no background mode.
- **In Tests.** `test-support/notifications.ts` is a made-up iPhone: set its permission and token, hand over a new token, or have an alert arrive or be tapped.

## Ride Pass

The screens are in `src/app/(app)/pass/`. The server decides who may show a pass, who may scan it and what a refusal says: [Ride Passes](../../docs/API-V1.md#ride-passes).

- **The Tab.** The riders the person drives now come first, under **Your Riders**, then the rides they can show a pass for. Someone who drives nothing sees only the passes.
- **Showing a Pass.** `usePasses()` in `src/pass/usePasses.ts` reads `/passes` once, then `/passes/status` every 5 seconds until everyone is in. The code and its picture are in that hook's memory only. They're dropped when the screen loses focus, and on a lock, a sign-out or another community. A pass that's used, or whose ride is over, loses them too. When a status leaves out a rider the screen holds, `/passes` is read again once, and only that answer can say passes are off. An answer with no ride or no list counts as BandWagon not answering. The screen says when a pass isn't on yet: before On My Way, and until the server's `opensAt`, with that day and time.
- **One Picture at a Time.** With two riders on a ride, only one card draws its picture, so the camera can't read the wrong one. The other has a button that shows it instead, and once the open rider is in, the next one opens.
- **Interrupted.** Control Center or another app isn't leaving. While the app isn't active the hook gives the screen nothing to draw, lock on or off, and asks the server nothing. On coming back the held pass is drawn at once and read again. The Face ID lock is checked then too: after 60 seconds or more away the pass is dropped, and read afresh after the unlock. With the lock off, it's held for as long as iOS keeps the app.
- **Offline.** A pass already held stays up, because the driver can still scan it, and the words say this screen won't turn.
- **The Camera.** `askForCamera()` in `src/pass/camera.ts` is the only code that can make iOS ask, and a test fails if any other file could. Only **Start Scanning** calls it. The camera is on from that tap to the first code it reads. Turned off in Settings, the screen says so with **Open Settings**.
- **Scanning.** `useScan()` in `src/pass/useScan.ts` sends what the camera read, once, and forgets it. It's never parsed, shown or opened. Nothing more is read until **Scan Next Rider**.
- **The Answer.** Green, with the rider's name and how many are left, is only ever the server's `checked_in`. `already` has its own color. A refusal is a red **Stop** with the server's words and no name. No answer at all says the check-in isn't confirmed, with **Try Again**.
- **Check Off.** Only for a rider who doesn't need a pass, and only after On My Way. It asks first, in the rider's own row, so the privacy cover is over the question too.
- **The Pickup Check.** `usePickupCheckOffers()` in `src/pass/usePickupCheck.ts` asks the server about a ride that may need one. **Verify Pickup** shows only when the answer says the check is `required`, and on **Your Riders** only beside `riderPersonId`, the one rider it covers. `usePickupCheck()` reads the check every 3 seconds while it's open, and holds it through an interruption as a pass is. A confirm sends the ID of the check on screen, so a new one in its place has to be compared first, and its button is held for a second. **Pickup Verified** is only ever the server's `verified`.
- **After a Lost Answer.** A confirm that fails reads the check again at once. The server's refusal stays up over what it says now. Once this side has confirmed or the pickup is verified, no failure is shown. A confirm that got no answer says it didn't go through once a read shows this side hasn't confirmed. An answer with no check in it counts as BandWagon not answering.
- **Apple Wallet.** **Add to Apple Wallet** shows only when the server says `walletReady`. Each tap asks for a link that works once, for a minute, and `Linking.openURL()` hands it to Safari. The link has to be on the server the app talks to, or it isn't opened, so the server's public site address has to match the build's. It's never kept, logged or reported.
- **Nothing Leaves.** `__tests__/strings.test.ts` holds these files to the same rule as ride data. Never pass a code, a link or a name to a route, a log or `report()`.
- **Trying It.** The camera and Wallet need real iPhones. The [Phase 5 Test Run](../../docs/mobile/PHASE-5-TEST-RUN.md) goes through all of it.

## Face ID Lock and the Privacy Cover

- **The setting.** Turning it on or off takes a successful Face ID. `src/session/lock.ts` keeps it in the Keychain.
- **When It Locks.** At start, and on coming back after 60 seconds or more away, counted from when the app stopped being in front, in case iOS stops it before it hears about the background. `LockScreen` has **Try Again** and **Sign Out**, and signing out needs no unlock. iOS offers the passcode if Face ID keeps failing.
- **While Locked.** `authedRequest()` and Download My Data refuse to start. Only the session's own load and sign-out go through. The load uses `sessionRequest()`, and so does sign-out's forgetting of the push token. Sign-out ends the session with `request()` and the token it read first.
- **The Cover.** Whether the lock is on or not, a cover with only the app's name is drawn while the app isn't active, for the app switcher to show. It's skipped while one of the app's own system sheets is open. How the app switcher really looks is unproven until the [Test Run](../../docs/mobile/PHASE-2-TEST-RUN.md).
- **System Sheets.** The passkey and Face ID prompts make the app "inactive". Wrap any call that opens a system sheet in `withSystemSheet()` from `src/session/sheets.ts`, so the cover doesn't draw over it. The cover still draws if the app goes to the background.
- **Above Everything.** Both use `FullWindowOverlay` from `react-native-screens`, so they sit over sheets and modals too. Jest can't show how that looks. It needs a check on a real iPhone.

## Problem Reports

`report(error, screen)` in `src/reporting/report.ts` sends `POST /api/v1/client-errors`. It holds the error's message and stack, the screen's route (such as `(app)/home`, never its values) and the app version.

- **Cleaning.** `scrub()` removes email addresses, phone numbers, street addresses, runs of 20 or more token characters, six digit codes and quoted words with a space in them. A name that isn't quoted can't be recognized, so never put anything from the server or a person into an error's message. An `ApiError` is reported by its code and any code from Apple, never by its sentence.
- **Limits.** At most 5 a minute. Offline, signed out, too many tries and unavailable are normal and aren't reported. A report that can't be sent is dropped.
- **Who It Counts Against.** The sign-in token, and the App Attest key's ID for when the server no longer takes the token. With neither, nothing is sent.
- **When.** A failure a screen shows only as "Something went wrong" is reported by `useFailureWords()` in `src/reporting/useFailureWords.ts`, which gives the words to show. Use it wherever a screen catches a failure. `ErrorBoundary` in `src/components/ErrorBoundary.tsx` reports a screen that breaks while drawing, and shows **Something Went Wrong** with **Try Again**. It sits under the lock.

## Accessibility

`__tests__/accessibility.test.tsx` draws every screen and state and fails on a control with no label or role, a touch target under 44 points, a fixed or capped text size, or anything outside a scroll view. It also fails when a route file is added without being listed there. It also fails on text with no color of its own, or under 4.5 to 1 against what's behind it, and `__tests__/accessibility-dark.test.tsx` runs the whole sweep again in Dark Mode. It can't judge how VoiceOver sounds or how large text looks, which the [Phase 2](../../docs/mobile/PHASE-2-TEST-RUN.md), [3](../../docs/mobile/PHASE-3-TEST-RUN.md), [4](../../docs/mobile/PHASE-4-TEST-RUN.md) and [5](../../docs/mobile/PHASE-5-TEST-RUN.md) test runs check on a real iPhone.

## Where Ride Data May Go

Names, addresses and notes stay in memory. `__tests__/strings.test.ts` fails when a file under `src/rides/`, `src/components/rides/`, `src/components/trusted/`, `src/app/(app)/rides/`, the alert and pass folders or either trusted adult screen imports the Keychain, files, AsyncStorage, the clipboard, the share sheet or problem reporting, or uses `console`. The one exception is `useFailureWords()`, which only reports a failure shown as "Something went wrong", by the screen's route.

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

`src/api/types.ts` is written by hand, and `__tests__/api-types.test.ts` compares it with `__tests__/fixtures/openapi.json`, a saved copy of the server's OpenAPI document. `apps/web/tests/api-v1-fixture-drift.test.ts` fails when the copy is out of date. When an API route changes, save a new copy and fix any type the test names. With `npm install` done in `apps/web`:

```powershell
cd apps\web
node --experimental-strip-types -e "import('./src/lib/api-v1/openapi.ts').then(m => require('fs').writeFileSync('../mobile/__tests__/fixtures/openapi.json', JSON.stringify(m.buildOpenApiDocument(), null, 2) + '\n'))"
```

## Make a Build

There is no Mac in the loop. Builds run on Expo's build service and land in TestFlight.

- **First build:** follow the [Setup Guide](../../docs/mobile/SETUP-GUIDE.md).
- **Trying it on staging:** follow the [Phase 2 Test Run](../../docs/mobile/PHASE-2-TEST-RUN.md), then the [Phase 3 Test Run](../../docs/mobile/PHASE-3-TEST-RUN.md) for rides, the [Phase 4 Test Run](../../docs/mobile/PHASE-4-TEST-RUN.md) for alerts and the [Phase 5 Test Run](../../docs/mobile/PHASE-5-TEST-RUN.md) for Ride Pass. All use a `staging` build, installed from TestFlight.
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
