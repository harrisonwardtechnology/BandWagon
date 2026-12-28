# BandWagon Changelog

## v1.0.0-rc1 - Unreleased

### BandWagon for iPhone: Ride Pass in the App

- **Show a Pass in the App.** The Pass tab lists your rides, and a tap opens each rider's pass for the driver to scan. The screen turns to You're Checked In by itself. It says when a pass isn't on yet, and what still works while the phone is offline. A pass is only on screen while you're looking at it: it goes when the app locks, leaves the front, signs out or changes community, and it's never saved.
- **Scan Riders and Check Off.** A driver sees Your Riders and scans each pass with the app's camera. Green has the rider's name and how many are left, red says Stop with the reason and no name, and a scan with no answer says the check-in isn't confirmed, with Try Again. iOS asks for the camera once, only when the driver taps Start Scanning. Check Off is there for a rider who doesn't need a pass, after On My Way. New package: `expo-camera`, so this needs a new build.
- **Verify Pickup From Both Phones.** When the server says a ride needs a pickup check, the driver and the rider's side can each open it, compare the color, word and picture, and confirm. It's offered beside the one rider it covers. Pickup Verified shows only once the server says both sides confirmed, and a lost answer leaves no error above it.
- **Add to Apple Wallet.** A pass can be added to Wallet once the server is set up for it. The link opens in Safari and is kept nowhere. The button isn't there on a server that can't make a pass.
- **A Ride Pass Test Guide and a Wider Sweep.** The [Phase 5 Test Run](docs/mobile/PHASE-5-TEST-RUN.md) turns Wallet passes on in staging and tries Ride Pass on two iPhones. The accessibility test draws every pass, scan and pickup check state in light and dark, and a test fails if a pass file could save, copy, share, log or report what it holds. Not yet tried on a real iPhone.

### BandWagon for iPhone: Ride Pass Routes

- **Ride Passes in the API.** The iPhone app can now get what the website's Ride Passes have. `GET /api/v1/rides/{id}/passes` gives a rider's code and a picture of it, `GET /api/v1/rides/{id}/passes/status` says who is in, for an app to watch while the pass is on screen, `GET /api/v1/ride-passes/riders` lists a driver's riders, `POST /api/v1/ride-passes/scan` checks in the one whose pass or badge was scanned, and `POST /api/v1/rides/{id}/riders/{personId}/check-in` does it by name. The rules are the website's own, and a pass from either one scans on the other. A refused scan names no one, and someone who may not see a pass gets the same answer as for a ride that doesn't exist. Nothing in the app uses these yet. `docs/API-V1.md`.
- **The Two-Sided Pickup Check.** The app can also run the website's older check, where both phones show the same color, word and icon and each side confirms: `GET` and `POST /api/v1/rides/{id}/pickup-check`, and `POST .../pickup-check/confirm`. It's the backup when Verified Pickup is required and a child has no phone. A confirm names the check on the person's screen and counts only for the ride's newest one, and `riderPersonId` says which rider the check vouches for. No QR link or four digit code is sent. `docs/API-V1.md`.
- **A Pass for Apple Wallet.** `POST /api/v1/rides/{id}/passes/{personId}/wallet-link` makes a link that adds a rider's pass to Apple Wallet. It works once, for 60 seconds. The server builds and signs the pass itself, with no new package, and nothing in it names the rider, the community, the event or a place. Each link made is noted in `audit_events` with who made it, the ride and the rider's ID, and never the code. It's off until `WALLET_MODE`, `WALLET_PASS_TYPE_ID`, `WALLET_PASS_CERT`, `WALLET_PASS_KEY` and `WALLET_WWDR_CERT` are set beside `APPLE_TEAM_ID`, and Platform Health then names each one that's wrong without showing it, and says so when `REDIS_URL`, which a link needs, isn't set. All three compose files pass these through, blank until set in Coolify, with an optional `WALLET_SIGNATURE_DIGEST` (`sha256`, or `sha1`). `docs/API-V1.md` has the checklist for turning it on. Not yet tried on a real iPhone.
- **One Connection for a Confirm.** Each pickup check confirmation, on the website or in the app, now does all its work on one database connection.
- **Badges in Two Communities.** Scanning a child's badge on a community's own address now looks only at the driver's rides in that community. On the main site and in the app's API, it looks at the driver's rides in every community the driver is in, and no others.

### BandWagon for iPhone: Alerts in the App

- **Turn Alerts On in the App.** The Alerts tab says what alerts are for, and iOS is only asked when you tap Turn On Alerts. You can send a test, switch alerts off for this iPhone, choose what you get and see recent alerts. If alerts are off in iOS Settings, the tab says so and opens Settings. Email, texts and recent alerts are there either way.
- **Off Means Off.** If the server hasn't heard that alerts are off for this iPhone, the tab tells it again, or says so with Try Again. If a sign-out can't reach the server, Sign In says what's left to do.
- **A Tap Opens the Right Place.** A tapped alert switches to its community if needed and opens the screen it's about, after Face ID when the lock is on. An alert that arrives while the app is open refreshes your rides and doesn't move you.
- **A Test Alert Guide.** The [Phase 4 Test Run](docs/mobile/PHASE-4-TEST-RUN.md) creates the Apple push key, sets it on staging and tries alerts on a real iPhone. It needs a new build. With no community, the Alerts tab, Rides and Trusted Adults now have the Check Again button their message asks for. Not yet tried on a real iPhone.

### BandWagon for iPhone: Alerts

- **The App Keeps the Server in Step.** The iPhone app now sends the phone's own Apple push token when alerts are allowed in iOS, and tells the server to forget it when they're turned off there or the person signs out. It checks on sign-in, after an unlock and each time the app comes to the front. The token is only ever in memory, and Expo's push service is never used. Signing out also has the iPhone itself stop taking alerts, so it works with no network. It waits 5 seconds at most for the server, and always goes on. It can no longer end the session of someone who signed in while it was waiting. Nothing asks for permission yet: the Alerts tab will. New package: `expo-notifications`, so this needs a new build. `apps/mobile/README.md`.
- **Alert Settings in the API.** `GET` and `PUT /api/v1/alert-settings` let the app read and change the same alert switches as the website, and show whether this phone and the server can get alerts, with the person's 20 newest deliveries. Saving a switch, here or on the website, now writes only what was named, so two changes at once are both kept. All three compose files now pass `APNS_MODE`, `APNS_KEY_ID` and `APNS_PRIVATE_KEY` through, blank until set in Coolify, and `docs/API-V1.md` has the checklist for turning Apple push on.
- **A Phone's Push Token.** The app can turn alerts on for its own iPhone with `PUT /api/v1/devices/current/push-token` and off with `DELETE`. Migration `066_app_device_push.sql` keeps Apple's token on the phone's row, one phone for each token. It's cleared when the phone signs out, is removed, loses its sign-in or its account is deleted, and when another account registers the same iPhone. No answer, export or log holds it. Your Phones on the website and the data export show whether alerts are on. `docs/API-V1.md`.
- **Alerts Straight to Apple, With Pinned Words.** The server can now send an alert to an iPhone through Apple's own push service, with no third party and no new package. The words come from a fixed table picked by the alert's type, so no name, place, time or link can reach Apple. It's off until `APNS_MODE`, `APNS_KEY_ID` and `APNS_PRIVATE_KEY` are set beside `APPLE_TEAM_ID` and `IOS_BUNDLE_ID`. `docs/API-V1.md`.
- **Alerts Reach a Person's iPhones.** The notification router now sends to a person's signed-in iPhones beside web push, and an alert that arrives on either means no fallback text or email. A phone with alerts off or no working sign-in is never sent to, and a token Apple calls dead is forgotten. `POST /api/v1/alert-settings/test` sends a test alert to the phone that asks, 3 an hour. Nothing changes for people with no iPhone registered, and nothing is sent until the Apple settings are in place. `docs/NOTIFICATION-ROUTING.md`.
- **Fewer Missed Alerts.** An iPhone whose app hasn't been used for 3 days still gets the alert, but no longer holds back the fallback text or email, because Apple goes on accepting alerts for a deleted app. Driver credential and event proposal alerts aren't sent to iPhones, so their emails with the link always go when there's no web push. A quiet connection to Apple is replaced after 5 minutes, and Apple is skipped for 30 seconds after a connection to it can't be made. A ride match or a community removal is no longer marked as told when only such an iPhone got the alert. `docs/NOTIFICATION-ROUTING.md`.
- **Why Apple Push Is Off.** Platform Health names each Apple push setting that's wrong, without showing any value, once `APNS_MODE` is set. A space around `on` no longer turns push off. The basic Coolify compose file now passes `NOTIFICATION_DELIVERY` through. `docs/API-V1.md`.
- **Alerts Hold Up Less.** Offering a ride and accepting an offer now hand their alerts to the job queue when it's on, like every other ride action, and accepting gives its database connection back first. Everyone in a safety alert is told at the same time, and an immediate text never waits for Apple.
- **A Student Is Signed Out With the Last Consent.** Deleting the account of the guardian who gave a student's only consent now signs the student out everywhere, as ending that consent already did.

### BandWagon for iPhone: Rides in the App

- **Staging Can Look Up Addresses.** The staging compose file now passes `GOOGLE_MAPS_SERVER_API_KEY` to the app, so asking for a ride with an address can work there once the key is set in Coolify.
- **A Test Ride Guide and a Wider Sweep.** The [Phase 3 Test Run](docs/mobile/PHASE-3-TEST-RUN.md) tries rides on a real iPhone against staging, and it needs a new build. The accessibility test now draws every ride and trusted adult state, checks that text can be read, and runs again in Dark Mode. A test fails if a ride file could save, log or report a name, address or note. Not yet tried on a real iPhone.
- **Trusted Adults in the App.** Account now has Trusted Adults. It shows each one's children, what they may do and when it ends, with Pause, Resume and Remove, plus waiting invitations and the families you help. You can invite someone by email, and they accept on the website. If the email can't be sent, the app says so and lets you cancel the invitation. Removing, cancelling and leaving a family ask first.
- **Carpools and Waitlists in the App.** The Rides tab lists the community's upcoming carpools. One with room leads to asking for a ride, and a full one takes a place in line when the community uses waitlists. Your places in line show at the top, with Leave the Waitlist. When a seat opens you can take it or pass before the offer ends. A driver sees who is waiting, with seats needed and a general pickup area.
- **Ride Day in the App.** Tapping a ride opens it. The driver gets On My Way, I Have Arrived, Picked Up, Complete Ride and Mark No-Show, and the family sees each step in plain words. Only the buttons the server allows are there. Cancelling and marking a no-show ask first. A pickup that must be checked first says so and opens the website. An exact pickup or drop-off address shows only after a tap, which the server records, and it's gone when you leave the screen or the app. It can be opened in Apple Maps, or Google Maps when that's installed. A driver can also change the car's seats before leaving. Pulling down shows the latest step, and a request now shows its event's day even when the event isn't in the list.
- **Offer a Ride in the App.** The Rides tab's Drive view lists the rides you're driving and the community's open requests, with a general pickup area and never an address. A driver can offer seats with a pickup time and a note. Someone who hasn't finished driver setup sees how to finish it on the website instead. The ask form now picks a rider for you only when there's one to pick. A ride or request with no set time shows its event's day, only the day for an all-day event, and never the evening before.
- **Ask for a Ride in the App.** The Rides tab lists upcoming events, open requests and rides. A family can ask for a ride to an event or for another trip, see who has offered and accept one, and a guardian can approve or decline a request that waits for them. The buttons follow what the server says, and a refusal is shown in its words. A typed address or note is only kept while the form is open. The pickup date and time use the iPhone's own picker, declining a request asks first, and Home's "Open Requests" now counts only requests still waiting for a driver or a guardian.
- **One Ride Overview for Every Screen.** Home reads the new field names, so it works with the server again. Its rides now come from one shared store that later ride screens will use too. The store is only in memory, and it's emptied when the app locks, signs out or changes community. A ride action sends one request at a time, waits up to 30 seconds and carries an `Idempotency-Key`, so trying it again after a lost answer doesn't do it twice. An answer that arrives after a lock or for another community is never shown.
- **Clearer When Something Fails.** A server that takes too long now says "BandWagon Isn't Answering Right Now", and only a failed network says "You're Offline". VoiceOver reads both out. Try Again on Home also checks your communities, so someone removed from one isn't stuck. Problem reports now carry the problem's code and Apple's code, never the server's sentence.
- **The Saved API Document Can't Fall Behind.** A website test now fails when the app's saved copy of the API document differs from the one the server builds, and gives the command that fixes it.

### BandWagon for iPhone: Ride Routes

- **All Day Events Keep Their Day.** The overview now says `eventAllDay` wherever it says when a ride's event starts, and places in line now say when too. The app can show the date without moving it to the evening before. A carpool or place in line for an all-day event has no `departureAt` unless somebody set a time.
- **Seat Totals and Request Event Times.** A ride the person drives now says how many seats it has in all (`seatsTotal`), and ride requests say when their event starts. A seat change takes 1 to 12, the same as the website, so that total can always be sent back.
- **Writes That Are Safe to Repeat.** Every ride and trusted adult write now takes an optional `Idempotency-Key`. When the app sends the same tap again with the same key, nothing is written, nobody is alerted or emailed twice, and the answer is a fresh read. Redis keeps only hashes, a status and, for an invitation, one yes or no and its random ID, for 15 minutes. `docs/API-V1.md`.
- **Which Invitation Was Just Sent.** Inviting a trusted adult now answers with `invitationId`, so the app no longer has to guess which invitation is new. A repeat of the same tap gives the same ID.
- **A Driver's Address Access Ends With the Ride.** Once a ride is complete, cancelled or a no show, the app no longer gives its driver the IDs of the pickup and drop-off places, and asking for the exact address answers like a made-up place. Families still see their own.
- **What the Ride Screens Were Missing.** The overview now says when each ride's pickup is (`scheduledPickupAt`), which open requests the driver already offered on (`myOffer`), and how many seats an offer form starts from (`seatCapacity`). Open requests are only sent to people who are ready to drive. A driver with more than 25 newer rides still sees who is riding. The refusal for a wrong number of seats on a seat change now says 1 to 12, which is what it takes.
- **A Whole Ride.** A new route test takes one ride from asking to Complete through the app's routes only, and checks what the family and the driver each see after every step. Someone from another community is refused at every step and changes nothing. The same ride also passes with the driver on the website and the family in the app, and the other way around. `docs/API-V1.md` lists the calls in order.
- **CI Tests the Open Gate.** Web Build now makes a second build, labelled staging, and runs the app's route tests against it with the sign-in gate open. Those tests were skipped in CI before. The first run is unchanged and still proves that production stays closed.
- **Clearer Reports When Something Fails.** Error reports keep long database constraint names readable and still remove tokens. A Redis outage during app sign-in sends one report for the whole outage instead of one for each request. A shorter Redis failure leaves one line in the server's log for each try, with a fixed reason and nothing about who asked.
- **Trusted Adults.** A guardian can list, invite, pause, resume and remove trusted adults, and cancel an invitation, under `/api/v1/trusted-adults`. A trusted adult can see the families they help and leave one. All of it uses what the website uses. Invitations from the app go by email only, because one to a phone number needs a link that only the website shows. No answer holds an invitation's link, and an account gets 10 invitations an hour. The overview now also carries the children a person helps, marked `actingFor` with what they may do, so a trusted adult can ask for a ride, approve or decline, accept an offer and cancel through the same ride routes. They see only what the website's household page shows them, and a paused or removed one loses the child at once. In the overview, the fields that page doesn't show, such as `seatsNeeded` and `direction`, are null for those children. A trusted adult can cancel only before the driver leaves, even when their own child shares the carpool. `docs/API-V1.md`.
- **Waitlists.** The app can join a full carpool's waitlist with `POST /api/v1/rides/{id}/waitlist`, leave it with `DELETE /api/v1/waitlist-entries/{id}`, and take or pass on an open seat with `POST /api/v1/waitlist-entries/{id}/standby`. All three use what the website uses. A second tap answers 200 and changes nothing. The overview's waitlists and carpools now also carry what the website's page shows, such as direction, departure and why a place ended. `docs/API-V1.md`.
- **Ride Day.** The app can press the ride day buttons with `POST /api/v1/rides/{id}/status`, change a driver's seats with `PUT /api/v1/rides/{id}/seats`, and show an exact address with `POST /api/v1/locations/{id}/view`. All three use what the website uses. The same button again, even twice at once, answers 200 with one change and one set of alerts. The location view is the only route that shows a ride's exact address. Each view is recorded, and an account gets 30 an hour. `docs/API-V1.md`.
- **Offering Seats and Accepting an Offer.** The app can offer seats with `POST /api/v1/ride-requests/{id}/offers` and accept an offer with `POST /api/v1/ride-requests/{id}/offers/{offerId}/accept`. Both use what the website uses and answer with the new overview. A driver who isn't cleared is told to finish driver setup on the website. Accepting the same offer again, even twice at once, answers 200 and makes one ride. `docs/API-V1.md`.
- **Asking for a Ride.** The app can ask for a ride with `POST /api/v1/ride-requests` and approve or decline a waiting one with `POST /api/v1/ride-requests/{id}/approval`. Both use what the website uses and answer with the new overview. An ID that isn't in the caller's own overview for that community is answered like a made-up one. Addresses and notes are never sent back. `docs/API-V1.md`.
- **A Pinned Ride Overview.** `GET /api/v1/dashboard` now answers with a short, named list of fields and never a database row. People are limited to the selected community. Events for a group and private events are left out, along with their open requests and carpools. Families sharing a carpool don't see each other's names or places, and an open request doesn't name the rider. The app gets the buttons a person may use on each ride from the server's own rules. The field names changed, so the iPhone app needs its matching update before Home works again. The website is unchanged.
- **Plain Ride Errors.** Ride routes answer known problems in plain words from one table. An ID that doesn't exist and one that belongs to another family or community get the same answer. Anything else is reported and answers "Something went wrong. Try again." Ride writes are limited to 60 a minute for each account. `docs/API-V1.md`.

### BandWagon for iPhone: App Shell

- **Fixes From the Final Review.** A passkey that can't use Face ID now says to turn it on in Settings or sign in with a code. A failure shown only as "Something went wrong" sends one cleaned report, so a problem on a real iPhone can be looked into. The Face ID lock also locks when iOS stops the app before it hears about the background, nothing can be asked of the server while it's up, and turning it off takes Face ID. Home refreshes when the app comes back, so a phone removed on the website signs out. Your Phones shows when each was last used, and About names the server in a test build. The type check fails when app code uses something only Node has. The [Phase 2 Test Run](docs/mobile/PHASE-2-TEST-RUN.md) covers more and says what each bag proves. Not yet tried on a real iPhone.
- **A Reinstall Starts Clean.** The iPhone keeps Keychain entries after an app is deleted, so the first start after an install now wipes the sign-in token, the Face ID Lock setting, any pending code and the App Attest key IDs. An empty file in the app's documents folder marks an install that has already started.
- **Staging Builds for TestFlight.** Mobile Build now asks for a profile, `production` or `staging`. A `staging` build talks to `staging.bandwagon.club` and goes to TestFlight.
- **Problem Reports and Accessibility.** A screen that breaks now shows "Something Went Wrong" with Try Again instead of going blank, and sends one report to BandWagon's own `/api/v1/client-errors`: the error, the screen's route and the app version, cleaned on the phone first. No third party is involved. A test draws every screen and state and fails on an unlabeled or small control, fixed height text or a screen that doesn't scroll. Added the [Phase 2 Test Run](docs/mobile/PHASE-2-TEST-RUN.md) guide for a real iPhone. Not yet tried on a real iPhone.
- **Account and Face ID Lock.** Account now has Your Phones, Passkeys, a Face ID Lock switch, Privacy and Data, About and Sign Out. You can remove a phone, add a passkey, download your data as a file that's deleted from the phone after sharing, and schedule or cancel account deletion. With the lock on, the app asks for Face ID at start and after 60 seconds away. A cover with only the app's name is drawn for the app switcher, lock on or off, except while one of the app's own system sheets is open. Added `expo-file-system` 58.0.18 and `expo-sharing` 58.0.25, pinned exactly. Not yet tried on a real iPhone.
- **Tabs, Communities and Home.** Signed in, the app has five tabs: Home, Rides, Pass, Alerts and Account. Home shows the next event, your next ride and how many of your requests are open, counted as the website counts them, refreshes when pulled down and saves none of it on the phone. With more than one community, the header switches between them and wears the community's color when it can be read. With none, it links to the website, and Check Again or pulling down finds a community joined since. Account shows your name and signs you out. Rides, Pass and Alerts say what's coming. The old one-screen home is gone. Not yet tried on a real iPhone.
- **Foundations.** The app now has one API client that every network call goes through. It turns each failure into the same kind of problem, gives up after 10 seconds, refuses any server that isn't `https`, and sends the sign-in token only in the `Authorization` header to that server. Preview builds talk to staging and production builds talk to `bandwagon.club`. The build asks for App Attest's production environment and explains the Face ID prompt. Screen text is read through one `t()` helper, and a test fails when a screen holds a sentence of its own.
- **App Attest on the Phone.** The app makes a key in the phone's Secure Enclave, registers it with the server once, and signs each sign-in request with it. It keeps the key when Apple's service is down, replaces one the phone no longer holds, and tries a refused request once more with a new key. It gives up on Apple after 60 seconds, so Try Again works. An iPhone that can't do the check gets a plain message. Not yet tried on a real iPhone.
- **The Session.** The app keeps the sign-in token in the iPhone Keychain, readable only while this phone is unlocked, and remembers the last community picked by its ID. If the server stops accepting the token, the app clears it once and signs out without retrying. If the app starts offline or the server isn't available, it keeps the token and offers Try Again. Signing out clears the token even when the server can't be reached. The screens that use it are below.
- **Signing In.** The app opens on Sign In, with "Sign In With a Passkey" first, then a code by email or text. A code can be typed for 10 minutes, even after closing the app, and "Send a New Code" appears after 30 seconds. Every refused code or passkey reads the same, and nothing shows whether an address has an account. After three refused codes the app points to passkeys and the website. After a code sign-in it offers once to add a passkey. An iPhone that can't pass the security check is told so. A refused app check says to update the app. Preview builds are also associated with `staging.bandwagon.club`, so staging passkeys can work there. "Sign-In Is Coming Soon" is gone. Added `expo-device` 58.0.5 and `expo-application` 58.1.2, pinned exactly, for the phone's model and app version. Not yet tried on a real iPhone.
- **Uploads.** EAS uploads follow the root `.gitignore`, which keeps signing keys and local settings out. There is deliberately no `.easignore`, and a test fails if one appears.
- **Packages.** Added `expo-secure-store` 58.0.4, `expo-local-authentication` 58.0.3, `@expo/app-integrity` 58.0.2 and `react-native-passkeys` 0.4.2, pinned exactly, for the sign-in work that follows. Removed template packages the app didn't use.

### Ride Passes

- **Rider shows a QR, driver scans it.** New `/app/rides/pass` and `/app/rides/scan`, `/api/ride-pass`, migration `063_ride_passes.sql`. Each carpool rider has their own one-time pass. The ride moves to Picked Up when everyone is in. `docs/RIDE-PASSES.md`.
- **Printed rider badges** for kids without a phone, at `/app/household/badge`. Guardian only, no name on it, can be replaced or turned off.
- **Verified Pickup** now accepts the primary rider's scanned pass as well as the two-sided check. Badges and names tapped from the list don't count.
- **Fix:** the driver now gets a Picked Up button once a required pickup is verified. Before, only the automatic step could move the ride on.
- **Camera allowed on one page.** `Permissions-Policy` is `camera=(self)` on `/app/rides/scan` only.
- **New notification type** `rider_checked_in` (important: push, then email, with a text only for people who chose texts for more than critical alerts).
- **New dependency:** `jsqr` 1.4.0 (Apache-2.0, no dependencies of its own), loaded only when the camera opens.

### Bills and Renewals Check

- **New private health route: `GET /api/health/upkeep`.** Checks the renewal date of the `APP_URL` domain and any in `WATCH_DOMAINS` (public RDAP), and whether GitHub actually ran the last build on `GITHUB_BRANCH` (read-only `GITHUB_STATUS_TOKEN`). Names billing in plain words when GitHub never started the jobs. 200 when all is well, 503 when something is red, cached 6 hours. A plain 404 unless the request carries `Authorization: Bearer <UPKEEP_TOKEN>` (24+ characters, constant-time compare). `apps/web/src/lib/upkeep.ts`.
- **Settings.** `UPKEEP_TOKEN`, `GITHUB_STATUS_TOKEN`, `GITHUB_REPO`, `GITHUB_BRANCH` and `WATCH_DOMAINS` in the compose examples, `config/env.schema.example.ts` and `docs/COOLIFY.md`. Uptime Kuma setup in `docs/operations/UPTIME-KUMA-PLAYBOOK.md`.
- **Tests.** `tests/upkeep.test.ts` (all network mocked).

### BandWagon for iPhone: API Foundation

- **App Sessions and Devices.** Migration `063_app_devices.sql` adds an `app_devices` table and marks every session as website, iPhone, or Android. A website session never works as an app session, an app session never works as the site's cookie, and removing a device ends its sessions. Website and passkey sign-in work as before.
- **One Way Into `/api/v1`.** Every app route goes through a single wrapper, `src/lib/api-v1/handler.ts`. It accepts an app sign-in token and never a cookie, confirms the person is an active member of the community named in `X-BandWagon-Organization`, and answers every problem in one shape. A community you aren't in and one that doesn't exist get the same answer. Failures that look like ours (database, Redis, network, encryption or missing settings) are reported and answered with "Something went wrong. Try again." Other messages from `src/lib` are passed on as written.
- **Support Mode and the App.** The Support Mode write block no longer covers `/api/v1/`, which never reads the support cookie. Every other API write is still blocked during Support Mode, apart from ending Support Mode.
- **Limits per Account.** The app gets 120 requests a minute for each account, never counted by network address. Over that, the answer is 429 with `retry-after`. CI now gives the test server Redis so this is tested.
- **First Route: `GET /api/v1/ping`.** Confirms a sign-in and a community. `e2e/api-v1.spec.ts` covers the wrapper through it.
- **App Integrity Gate, Closed by Default.** `src/lib/app-integrity.ts` is where Apple's App Attest check will go, for the app sign-in routes to call before they look at what you sent. A body over 16 KB or broken JSON still answers `bad_request` with the gate closed. Until it ships, the gate answers "BandWagon for iPhone isn't available yet." `APP_ATTEST_MODE=off` opens it for local, test and staging only. It stays closed in production, and the readiness check fails there if it's set. The three compose files and `docs/COOLIFY.md` carry the variable, blank by default.
- **Three Gate Modes.** `APP_ATTEST_MODE` is now `closed` (blank or anything unrecognized), `enforce` or `off`. `enforce` needs a well formed `APPLE_TEAM_ID` and `IOS_BUNDLE_ID`, otherwise the gate stays closed and the readiness check fails. The sign-in routes now hand the gate the request body exactly as it was sent.
- **App Attest Registration.** `POST /api/v1/attest/challenge` and `POST /api/v1/attest/register` let a copy of the app register its hardware key. The server follows Apple's steps: the certificates must lead to Apple's App Attest root, for our app ID, for a challenge we issued, with an unused key. Challenges are signed and not stored, last 5 minutes and work once. Verifying never uses the network. Production refuses development keys, and both routes answer "BandWagon for iPhone isn't available yet." while the gate is closed. Migration `064_app_attest_keys.sql` adds `app_attest_keys` and `app_attest_used_challenges`.
- **Signed Sign-In Requests.** With `APP_ATTEST_MODE=enforce`, both code routes accept only requests signed by a registered copy of the app. The signature covers the method, path, body and a fresh challenge, and each one works once. Every refusal gives the same answer. The gate stays closed if Apple's root certificate in the code isn't the expected one, and the readiness check fails for that and for a mode that's almost right, like `Enforce`. The image now carries the certificate file that check reads. Production stays closed until `enforce` is set, which waits for the list in `docs/API-V1.md`.
- **Sign-In Limits That Hold.** Through the app, an address gets 10 wrong codes in 24 hours, a copy of the app gets 10 codes an hour, 30 codes a day and 10 wrong codes a day, and everyone together gets `APP_SIGNIN_DAILY_CAP` codes a day (2000 when blank). The app and the website count codes apart, and a code only works where it was asked for. Refused codes take at least 600 ms, the app can't finish a new person's sign-up, and a failure right after sign-in leaves no session or phone behind. `enforce` now needs `REDIS_URL`, and the readiness check fails without it. The website's limits and answers are unchanged. Migration `065_otp_channel_and_failures.sql` adds `channel` and `failed_attempts` to `auth_otp_challenges`. Run it before the new code takes traffic, because website sign-in needs it too.
- **Passkeys in the App.** `POST /api/v1/auth/passkey/options` and `/verify` sign a phone in with a passkey, and `POST /api/v1/passkeys/options` and `/verify` add one while signed in. A passkey made on `bandwagon.club` or any community address under it works in the app. The relying party comes from `APP_URL` and not from the request. The sign-in routes sit behind the integrity gate, a copy of the app can start 20 an hour, and every refused passkey gets one answer, "That passkey didn't work." App and website flows can't be mixed. Passkey errors now keep their status in `/api/v1`. The website's passkeys work as before. `docs/PASSKEYS.md`.
- **Your Account in the App.** `GET /api/v1/account` shows export and deletion requests and what blocks deletion, `GET /api/v1/account/export` returns the same data as the website's download (5 an hour for each account), `POST /api/v1/account/deletion` schedules deletion with the same words and grace period as the website, and `DELETE /api/v1/account/deletion/{id}` cancels it. Someone else's request and one that doesn't exist get the same answer. The website is unchanged.
- **Sturdier Edges.** Unknown paths under `/api/v1/` answer `not_found` and wrong methods answer `bad_request`, both in the v1 shape with the private headers. The v1 limits and the used-challenge check give Redis 150 ms. The limit on every signed-in request still lets people through when Redis is down, stops asking it for 30 seconds after 3 failures in a row, and sends one report for each outage. Sign-in counts and used challenges still let nobody past a check that couldn't be made, and a hung Redis no longer holds a database connection.
- **Problem Reports from the App.** `POST /api/v1/client-errors` passes a problem in the app on to GlitchTip, cleaned the same way as the website's reports and stored nowhere. It takes 8 KB, 20 reports an hour for each account or copy of the app, and answers `unavailable` while the gate is closed. `docs/API-V1.md`.
- **Easier to Diagnose.** A sign-in code from the app that couldn't be delivered is closed and reported with only its challenge ID and channel. Errors in `/api/v1` group by route and leave out the ID in the path. With `APP_ATTEST_MODE=enforce`, the log says why a signed request or a registration was refused, as a short code and nothing else.
- **OpenAPI Ready for a Client.** Every operation has an `operationId`, `challengeId` and `{id}` are marked as UUIDs, and 429 answers declare `retry-after`.
- **Fixes from the Final Review.** A wrong code now counts against its address even when Redis can't count it. Error reports leave out session tokens and any other run of 32 or more token characters, and keep IDs that are exactly a UUID. The first app code past half of `APP_SIGNIN_DAILY_CAP` each day sends one error report. Every refused registration is logged as a short code. With `enforce` and Redis down, app sign-in answers `unavailable` instead of `server_problem` and sends one report for each outage. The Security page says when phones can't be loaded or removed, and lets you try again. `docs/API-V1.md` and `docs/COOLIFY.md` spell out what a registered key is, how to revoke one, the order to deploy in and how to roll back.
- **App Sign-In by Code.** `POST /api/v1/auth/code/request` sends a code and `POST /api/v1/auth/code/verify` trades it for an app session. Both call the integrity gate before they look at what you sent (apart from a body over 16 KB or broken JSON, which answer `bad_request`), so they answer "BandWagon for iPhone isn't available yet." in production. Neither shows whether an address has an account: the request answers without waiting for the email or text, and every code that doesn't work gets the same answer.
- **Session and Communities.** `GET /api/v1/session` answers with the person, their household and the active communities they belong to, each with only the look its public home page already shows. A student is signed out as soon as guardian consent ends.
- **Only Active Communities.** `/api/v1` refuses a community that is suspended, pending or closing with the same answer as one you aren't in.
- **Too Many Codes.** Asking for more than 5 codes in 15 minutes for one email or phone answers 429 with `retry-after` in the app. The website's answer is unchanged.
- **Sign-Out Stays in Its Lane.** `DELETE /api/v1/session` signs out one phone, takes it off the device list and writes an `app_signed_out` audit row. Website sign-out now only ends website sessions, and app sign-out only ends app sessions.
- **Smaller Requests Only.** `/api/v1` refuses a body over 16 KB before reading it as JSON.
- **Your Phones.** `GET /api/v1/devices` lists the phones signed in to your account, newest first, and marks the one you're using. `DELETE /api/v1/devices/{id}` removes one, ends its sessions and writes an `app_device_removed` audit row, all in one step. Someone else's phone and one that doesn't exist get the same answer.
- **Phones on the Website.** Settings, Security has a new "Your Phones" section, so a lost phone can be signed out without the phone. `GET /api/auth/devices` and `DELETE /api/auth/devices/{id}` use the website sign-in, follow the same rules as the app routes and are read-only in Support Mode. The device list marks a phone with no working session with `signedIn: false`. Signing out on a phone now writes its audit row in the same step, and removing a phone locks its sessions first, so the two can't deadlock.
- **Honest Phone Names.** Invisible and right-to-left override characters are removed from phone names, and long names are cut without splitting an emoji.
- **Phones in Your Data Export.** Download My Data now lists your app phones: name, platform, app version, and when each was added, last seen and removed.
- **Gate Label Check.** A server labelled "Production" or "production " (any capitals or extra spaces) keeps the app gate closed.
- **Two Ways to Test Sign-In.** `docs/TEST_AUTOMATION.md` explains running the app route tests with the gate closed (the default, and CI) or open (local only).
- **A Family's Rides.** `GET /api/v1/dashboard` answers with the website's dashboard minus the identity block, limited to the community named in `X-BandWagon-Organization`. The app gets who's signed in from `GET /api/v1/session`. Tests check that one community's events, rides and ride requests never appear under another's.
- **A Published Description.** `GET /api/v1/openapi.json` is an OpenAPI 3.1 document of every `/api/v1` route, built from the zod schemas in `src/lib/api-v1/schemas.ts`. It needs no sign-in and holds shapes only. A test fails if a route is added without it. Adds the `zod-to-json-schema` package.
- **Stricter Sign-In Input.** The two code routes now refuse fields they don't know, and an email or phone longer than 254 characters or with control characters, with "Check what you entered and try again." With the gate closed they still answer "BandWagon for iPhone isn't available yet."
- **API Guide.** `docs/API-V1.md` explains sign-in, the community header, problems, limits, every route, Support Mode and what to do before rolling back.

### BandWagon for iPhone: Setup

- **Blank iPhone app.** `apps/mobile` is a new Expo project named BandWagon (`club.bandwagon.app`), iPhone only, light and dark by device setting, with every label in one string catalog. It shows the name, the tagline and "Sign-In Is Coming Soon". No tracking packages and no over-the-air updates.
- **Apple site association file.** `/.well-known/apple-app-site-association` tells Apple the iPhone app belongs to `bandwagon.club`, so passkeys made on the site will work in the app. It answers 404 until `APPLE_TEAM_ID` and `IOS_BUNDLE_ID` are set. The three compose files and `docs/COOLIFY.md` carry both variables.
- **Workflows.** `Mobile Check` runs type checks and tests on Linux when `apps/mobile` changes. `Mobile Build` starts by hand only, asks Expo's build service for an iPhone build, sends it to TestFlight, and skips with a notice until `EXPO_TOKEN` is set. No Mac runners.
- **Docs.** `docs/mobile/SETUP-GUIDE.md` walks through the accounts, keys, first build and TestFlight in five bags. The V2 roadmap records the December 2026 decision to start the iPhone app now.

### December 2026 Security Updates

- **Next.js 15.5.29.** Moves the web app from 15.5.23 to 15.5.29, past the 15.5.28 floor the Coolify image scan asked for. Patch release only, no code changes. Typecheck, all 322 tests and a full build pass.
- **Demo site base image.** `demo/Dockerfile` now starts from `nginx:1.31-alpine` instead of `nginx:1.27-alpine`, as the image scan asked.

### Analytics And Error Tracking Setup

- **Compose examples pass the settings through.** `docker-compose.coolify.example.yml`, `.ha.yml` and `.staging.yml` now take `GLITCHTIP_DSN` and `GLITCHTIP_ENVIRONMENT` (blank means off), and the example and HA files pass the Umami build arguments the staging file already had. No values are committed.
- **Docs.** `docs/COOLIFY.md` lists the Umami and GlitchTip variables, and `docs/operations/ANALYTICS.md` has a side-by-side summary of what each tool sends and never sends.
- **Tests.** `tests/analytics-policy.test.ts` now checks the root layout renders the snippet, the compose files wire the variables without a real DSN, and a blank or non-https config renders nothing.

### October 2026 Known Issue Fixes

- **Safety page fixed.** `/app/safety` sent every signed-in person back to the sign-in page. Its query used `SELECT DISTINCT` with an `ORDER BY` column that was not selected, Postgres rejected it, and the API reported the failure as "not signed in". The query is fixed, and a real failure now returns a plain message instead of a redirect or database text.
- **Pickup verification adoption** on Usage And Cost Trends read a table that does not exist and always showed 0. It now reads `ride_pickup_handshakes`.
- **New check: `npm run db:check-sql`.** Prepares every fixed SQL string in `src/` against the migrated database (nothing is run). CI runs it after migrations. It found the three queries above plus one unused function, which was removed.

Messaging:

- **Brand name in every text.** Every SMS/RCS body now starts with `BandWagon: ` (waitlist offers, route assist, "Your driver is on the way.", and the rest). Bodies that already start with "BandWagon" are left alone. Push and email are unchanged. `docs/SMS-CONSENT-AND-TEXTS.md`.
- **Web opt-in after a carrier STOP.** Opting in on the web no longer reports success while Twilio is still blocking the number. Nothing is changed, no welcome text is sent, and the person is told to text START. A carrier STOP is never cleared from the web.
- **Delivery log shows the real channel.** The Twilio status callback now corrects `notification_deliveries.channel` to `rcs` or `sms`, and keeps the requested channel in `metadata`.
- **One rule for picking a phone row.** The send path, the settings status, and the router all use `verifiedPhoneOrderBy`.
- **Trusted adult notifications have router policies.** `household_delegate_activity` (important, push then email) and `household_delegate_invitation` (email only). Neither is ever texted. A new test keeps the table in `docs/NOTIFICATION-ROUTING.md` in step with the code.
- **Waitlist texting docs corrected.** `docs/WAITLISTS.md` now says what really happens: standby offers are push or email for most people, and a cancelled carpool texts every waitlisted rider who agreed to texts. No behavior change.

Security:

- **No hard-coded fallback hash key.** Rate-limit and IP hashes no longer fall back to a fixed string when `AUTH_SECRET` and `DATA_ENCRYPTION_KEY` are both unset. The code now throws (`apps/web/src/lib/private-hash.ts`) and the affected public forms answer 503. Fixed in `feature-requests.ts`, `organization-requests.ts`, `routing-provider.ts`, and five API routes with the same pattern. Hash values are unchanged for a configured deployment. `docs/SECURITY-DEPLOYMENT.md`.
- **Demo security headers.** `demo/nginx.conf` now repeats `Referrer-Policy`, `X-Frame-Options` and `Permissions-Policy` in every location that sets its own headers, so they are no longer dropped on the page, service worker, manifest, and static files.

Households and events:

- **Request-only trusted adults see their own requests.** A delegate with only "Ask For Rides" now sees a short status line for requests they created. No pickup details, drivers, offers, or other people's requests.
- **The organization's trusted adult setting can no longer be skipped.** `canActForChild` refuses every delegate grant when no organization is passed. Guardians and the child are not affected.
- **Settings permissions are consistent.** Turning trusted adults off for an organization now needs an owner or admin, the same as event proposal settings. Managers can still see the setting. (Behavior change for managers.)
- **No inviting your own phone number.** The self-invite check now covers phone invites as well as email.
- **Stale event proposals.** Approving a proposal whose start time has passed gives a clear message. Turning proposals off puts queued ones on hold (kept, declinable, not approvable until the feature is back on) and tells the admin how many are waiting. Nothing is deleted. `docs/EVENT-PROPOSALS.md`.

Config and docs:

- **Synthetic check skips cleanly.** `production-synthetic.yml` no longer fails every hour when `PRODUCTION_URL` is unset. It finishes green with a notice. The schedule is unchanged.
- **Reserved example domain.** `docs/operations/CHANGING-TENANT-DOMAIN.md` now uses `example.org` instead of `bandwagonrides.com`.

### September 2026 Wave (PRs #35 to #50)

- **New logo: Route To The Show** (#46). Site icons, PWA icons, header wordmark, Stripe logo, share card, BIMI, README image, Google sign-in logo (`/brand/google-oauth-logo-120.png`) and RCS images (`/brand/rcs-*.png`, #49). File list in `docs/BRANDING.md`.
- **SMS welcome and opt-in links** (#45). One carrier-compliant welcome text on a new opt-in; HELP text constant; Terms, Privacy and Messaging links at every opt-in; `/sms-opt-in` has an enabled button. `docs/SMS-CONSENT-AND-TEXTS.md`.
- **Next wave features** (#37): SEO (sitemap, robots, JSON-LD, X-Robots-Tag), feature request form, passkeys, seat waitlists, member event proposals, trusted household delegates. Migrations 057 to 062.
- **Demo refresh** (#39, #47, #48): moved to `demo.bandwagon.club`, new logo and icons, BandWagon naming, phone layout fix, nginx caching, service worker, and automatic content-hash cache busting.
- **Custom hostname certs pinned to Google CA** (#38).
- **Contact emails on bandwagon.club** (#35), `security.txt`, BIMI SVG (#36).
- **Status page link** in header and footer (#41). Old `harrisonward.net`/`.org` crumbs removed from docs (#40).
- **Title Case everywhere** (#42, #43, #44) with a guard test; HSTS header and 7-day cache on `/icons` and `/brand` (#44).
- **Docs refresh**: docs index, new ops guides (email, Cloudflare, Google verification), new feature guides, notification routing table rebuilt from code, stale setup notes moved to `docs/archive/`.

### October 2026 Style Standards Pass

- **Dark mode.** The whole app follows the device setting: public site, sign-in, family and driver screens, and every admin screen. Colors come from theme tokens in `globals.css`; about 960 fixed colors in 74 page files were replaced. Light mode looks the same apart from slightly darker gray text for contrast. `docs/BRANDING.md` has the token table.
- **Main buttons are gold in dark mode** (navy in light), matching the logo.
- **Dark logo.** `bandwagon-logo-dark.svg` is swapped in so "Band" stays readable.
- **System font.** `Inter` is no longer named first, so every device uses its own font.
- **Lucide icons** in the app menu and in place of arrow, check and close symbols.
- **Friendly state screens:** branded 404, "Something Went Wrong" (reports to GlitchTip), and loading screens for the signed-in areas.
- **Footer:** "Built By Harrison Ward Technology" credit, and footer links are now full-size tap targets.
- **Touch targets:** buttons, fields and menu links are at least 44 points tall. Sign Out moved up beside the logo.
- **Pickup check card keeps fixed colors** in both themes so two phones always match.
- **Install icons** split into `any` (rounded) and `maskable` (full bleed).
- **Offline page** has a dark version.
- **Guard test:** `tests/theme-tokens.test.ts` fails on a hard-coded neutral color in a page.

### October 2026 Demo Stays Current

- **The demo deploys itself** on every merge that touches `demo/` or What's New (`.github/workflows/deploy-demo.yml`). It needs a deploy-only Coolify token as a GitHub secret. Setup: `docs/operations/DEMO-DEPLOY.md`.
- **What's New in the demo**, copied from the site by `npm run demo:sync` and checked by a test.
- **Dark mode and the dark logo in the demo**, matching the site.
- **Reminder on pull requests** that change screens without touching the demo.

### October 2026 Address Reuse

- **Removed communities free their web address** once outside cleanup finishes, instead of holding it for the 30-day retention period. A new community can sign up with the same address. Tested end to end on Postgres.
- FloMoGo's default home is now `flomogo.bandwagon.club`, and the SaaS Tenants form no longer pre-fills FloMoGo.

### October 2026 Standards Gaps

- **What's New page** at `/whats-new`, linked in the footer and listed in the sitemap. Entries live in `apps/web/src/lib/whats-new.ts` and are written for families, not developers.
- **`/.well-known/change-password`** now redirects to `/app/settings/security`, so password managers land on the passkey and sign-in security page.
- **README screenshots** of the main screens in light and dark (`docs/assets/screenshots/`).
- **Anonymous analytics (Umami, self-hosted).** On for everyone once `NEXT_PUBLIC_UMAMI_WEBSITE_ID` is set; off until then. No cookies, Do Not Track honored, query strings and invite tokens removed. Cookie, privacy, subprocessor pages, the home page and the privacy banner now say so, and the banner version is bumped so everyone sees it once. Setup: `docs/operations/ANALYTICS.md`.
- **Native app decision** recorded at the top of `docs/V2-ROADMAP-AND-SPRINT-MAP.md`: web first, measure, optional wrapped app, then full native.

### Earlier In RC1

- GlitchTip error tracking (Sentry-compatible, self-hosted): server request errors, browser errors (via same-origin `/api/client-errors`), dead worker jobs, failed scheduled tasks, and unhandled process errors are sent as redacted Sentry envelopes when `GLITCHTIP_DSN` is set. No SDK, no third-party browser script, per-process flood guard, 3 s timeout. Platform Health shows GlitchTip status and has a "Send GlitchTip test event" button. Setup: `docs/operations/ERROR-MONITORING.md`.

- Domain: BandWagon moves to `bandwagon.club` (product site) and `<slug>.bandwagon.club` (communities). Old `bandwagon.harrisonward.net` and `<slug>.harrisonward.org` page visits redirect (308); API calls and webhooks on old hosts keep working, and Twilio signatures validate for both. `npm run tenants:move-domain` moves existing communities. Runbook: `docs/operations/MOVE-TO-BANDWAGON-CLUB.md`.
- HA compose web router now matches every hostname at the lowest priority, so tenant subdomains and custom domains reach the app.

- High availability: one image now runs as `APP_ROLE=web`, `worker`, or `all` (default, unchanged behavior). New `docker-compose.coolify.ha.yml` runs a one-shot migrate, two load-balanced web containers, and two workers. See `docs/operations/HIGH-AVAILABILITY.md`.
- Durable job queue (`background_jobs`): SKIP LOCKED claims, renewable leases (crashed workers' jobs are retaken in ~90s), backoff retries, dead-lettering, and dedupe keys.
- Built-in scheduler replaces external cron timers; each task fires once per interval across all workers and runs under an advisory lock (also applied to `/api/cron/*`).
- `NOTIFICATION_DELIVERY=queue` moves ride notifications off the request path.
- Race-safe migrations (advisory lock), Stripe event-id dedupe, DoDomain insert-on-conflict dedupe, and worker/queue/Redis rows in `/api/health/deep`.

- SMS consent: verifying a phone number no longer opts a person in to ride texts. A separate, unchecked-by-default checkbox (signup and Notifications settings) records affirmative consent with the exact text shown.
- SMS opt-outs: STOP/START are recorded in Postgres in a number-level registry (`sms_opt_outs`) that also covers numbers not yet on an account. Keyword fallback works even without Twilio Advanced Opt-Out, and a failed write returns 500 so Twilio retries.
- The send path checks consent even when `LOOKUP_HASH_KEY` is unset (fails closed).

- Completed the v1 ride, household, managed-student, driver, safety, pickup-verification, calendar, privacy, tenant, and operations contract.
- Added organizer-created manual events; ordinary member publishing remains disabled for v1.
- Added production readiness profiles that keep Twilio and Google as explicit FloMoGo launch gates.
- Added privacy-safe error monitoring, staged key rotation, backup/restore verification, PWA/accessibility safeguards, and a repeatable load smoke.
- Added fail-closed AI governance with organization opt-in, budgets, bounds, timeouts, and audited manual fallback.
- Added an authoritative v1 launch checklist and release-candidate notes; general availability remains blocked on the recorded production and human-verification gates.

## v0.8 - Current consolidation
- Consolidated deployed production scaffold and all incremental update packs.
- Added public Privacy, Terms, Messaging and SMS Opt-In pages.
- Added Twilio messaging, delivery status, voice and voice-status webhooks.
- Added Twilio signature validation and Redis idempotency.
- Improved voice greeting pacing and neural voice configuration.
- Added protected platform Messaging Test console.
- Consolidated environment-variable example.
- Documented non-sequential `/r/{8-char}` public ride URL convention.
- Added GitHub social-preview artwork to docs assets.

## Earlier build increments
- v0.7 Messaging admin test
- v0.6 Voice greeting improvements
- v0.5 Twilio webhooks
- v0.4 Strengthened Terms
- v0.3 Public SMS opt-in
- v0.2 Public policy routes
- v0.1 Production scaffold
