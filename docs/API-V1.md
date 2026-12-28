# BandWagon API Version 1

The API under `/api/v1` is what BandWagon for iPhone talks to. The exact shape of every request and answer is at `/api/v1/openapi.json`, an OpenAPI 3.1 document anyone can read without signing in. It's built from `apps/web/src/lib/api-v1/schemas.ts` and holds shapes only.

## Who It's For

This API is for BandWagon's own iPhone app and the people who build it.

It isn't ready for other things yet:

- It isn't a public or partner API. There are no API keys, and there's no promise of support for outside apps.
- The iPhone app can't sign anyone in on the production site yet. See [The App Integrity Gate](#the-app-integrity-gate).
- It doesn't create accounts for new people. They sign up on the website, and a sign-up code gets the same answer here as any code that doesn't work. A managed student's first sign-in does work, because their guardian already set it up.
- It doesn't do everything the website does with rides. The [routes](#routes) below are all there is.

## How Sign-In Works

1. Send an email address or mobile number to `POST /api/v1/auth/code/request`. The answer holds a `challengeId`, whether or not the address has an account.
2. Send the `challengeId`, the code and the phone's name to `POST /api/v1/auth/code/verify`. The answer holds a `token`, when it expires and who signed in. This is the only time the token is sent.
3. Send `Authorization: Bearer <token>` with every other request.

If a request carries two separate `Authorization` headers, only the first is read.

A code lasts 10 minutes and only works where it was asked for: a code from the website doesn't work in the app, and the other way around. Every code that doesn't work gets one answer, `bad_request` with "That code didn't work. Check it, or ask for a new one.", and takes at least 600 ms to answer. If something fails right after a sign-in, the new session and phone are removed.

A sign-in ends when it expires, after a long stretch of not being used, when the phone is removed, or when the account can no longer sign in (like a student whose guardian ends consent).

### Signing In With a Passkey

1. Ask `POST /api/v1/auth/passkey/options` for a `flowId` and `options`. It needs no body.
2. Hand `options` to the phone's passkey sheet as they are.
3. Send the `flowId`, the phone's answer as `response` and the phone's name to `POST /api/v1/auth/passkey/verify`. The answer has the same shape as for a code.

A flow ID lasts 5 minutes and works once, even when the passkey is refused. A flow started on the website can't be finished in the app, or the other way around. Every passkey that doesn't work gets one answer, `not_signed_in` with "That passkey didn't work." There's no cookie and no `Origin` header to send.

A passkey made on `bandwagon.club` or any `{community}.bandwagon.club` address works in the app. One made on a community's own domain doesn't. See [Passkeys in the iPhone App](PASSKEYS.md#passkeys-in-the-iphone-app).

### Adding a Passkey

While signed in, ask `POST /api/v1/passkeys/options` for a `flowId` and `options`, then send the `flowId` and the phone's answer to `POST /api/v1/passkeys/verify`. The person has to have signed in within the last 10 minutes. After that the answer is `not_allowed` with "For your security, sign in again before adding a passkey." The flow ID only works for the sign-in that asked for it.

### App Sessions and Website Sessions

The two are kept apart. An app token is refused as a website cookie, and a website session is refused as an app token. `/api/v1` never reads a cookie. Signing out on the website leaves phones signed in, and signing out on a phone leaves the website signed in.

### The App Integrity Gate

Both code routes, both passkey sign-in routes and both App Attest routes check this gate before they look at what you sent. Two exceptions come first: a body over 16 KB and broken JSON answer `bad_request` even when the gate is closed. `APP_ATTEST_MODE` picks one of three modes:

- **Closed (the default).** Blank or anything unrecognized. All six routes answer `unavailable` with "BandWagon for iPhone isn't available yet." So does [reporting a problem](#reporting-a-problem).
- **Enforce.** `APP_ATTEST_MODE=enforce` lets through only requests [signed by a registered copy of the app](#signing-a-sign-in-request). It needs a well formed `APPLE_TEAM_ID` and `IOS_BUNDLE_ID`, and Apple's root certificate has to match its known fingerprint. Without all of that the gate stays closed and the readiness check fails. The value has to be exactly `enforce`: `Enforce` or `enforce ` keeps the gate closed, and the readiness check fails to point it out.
- **Off.** `APP_ATTEST_MODE=off` opens the gate for local development, tests and staging. It has no effect in production.

`enforce` is the only way app sign-in can open in production, and someone has to set it on purpose. Everything under [Before App Sign-In Opens](#before-app-sign-in-opens) has to be done first.

### Registering a Copy of the App

Each copy of the app makes one key inside the phone's Secure Enclave and registers it once. Neither step needs a sign-in.

1. Ask `POST /api/v1/attest/challenge` for a `challenge`. It lasts 5 minutes and works once. The server signs challenges instead of storing them, so asking for one leaves nothing behind.
2. On the phone, ask Apple to attest the key. What's attested is the SHA-256 of the challenge text, exactly as it was sent.
3. Send `keyId`, `attestation` (both base64) and `challenge` to `POST /api/v1/attest/register`. The answer is `{ "ok": true }`.

The server checks that the attestation leads to Apple's App Attest root certificate, was made for this challenge, belongs to our app and holds a new key. It never contacts an address named in a certificate. Everything that fails gets one answer: `not_allowed`, "This copy of BandWagon can't be checked. Update the app and try again." A refused registration stores nothing.

Production accepts only keys from Apple's production environment. Staging and local servers accept development keys too. Every server needs `APPLE_TEAM_ID` and `IOS_BUNDLE_ID` to register a key, even with the gate off. Registering a key again changes nothing, and a revoked key stays revoked.

### Signing a Sign-In Request

With the gate set to `enforce`, both code routes and both passkey sign-in routes need three more headers. Ask for a new challenge for every request.

| Header | What It Holds |
| --- | --- |
| `X-BandWagon-Attest-Key` | The `keyId` that was registered |
| `X-BandWagon-Attest-Challenge` | A fresh challenge from `POST /api/v1/attest/challenge`, exactly as it was sent |
| `X-BandWagon-Attest-Assertion` | Apple's assertion, in base64 |

The phone asks Apple for an assertion over the SHA-256 of this text, which is four lines joined by line breaks, with none at the end:

```text
POST
/api/v1/auth/code/request
<SHA-256 of the body, in base64url without padding>
<the challenge>
```

- The path has no host and no query. Queries aren't signed, and these routes don't read them.
- A request with no body is signed with the SHA-256 of nothing.
- Sign the body exactly as it's sent, in plain UTF-8 with no byte order mark. The server hashes the text it read. Bytes that aren't valid UTF-8 fail. A byte order mark at the start is dropped before hashing, so a body that had one added on the way still passes.
- Each request works once. Its challenge is used up, and Apple's counter has to be higher than the last one the server saw. Send one signed request at a time, because two that arrive out of order cost the earlier one.

A missing header, a key the server doesn't know or has revoked, an old or used challenge, a bad signature and a repeated counter all get one answer: `not_allowed`, "This copy of BandWagon can't be checked. Update the app and try again." Before showing that, the app can try once more with a new challenge.

The server's log says why each signed request (with the gate set to `enforce`) or registration (with `enforce` or `off`) was refused, as one short code like `bad_signature` or `unknown_key`. A registration can also be refused with `bad_challenge` (made up, expired or used), `revoked_key` or `no_app_id` (`APPLE_TEAM_ID` or `IOS_BUNDLE_ID` is missing or badly formed). The log never holds the key, the address or a token. Look there first when a real iPhone is refused.

**Not proven yet:** we're assuming the phone library hands this text to Apple as UTF-8 and that Apple signs its SHA-256. The tests use made-up keys that follow that rule. Only a run on a real iPhone can prove it.

### Revoking an App Key

To stop one registered key from being used, set `revoked_at` on it:

```sql
update app_attest_keys set revoked_at = now() where key_id = '<the key ID>' and revoked_at is null;
```

- The phone's next signed request gets the usual `not_allowed`, "This copy of BandWagon can't be checked. Update the app and try again." Registering the same key again gets the same answer.
- A phone that's already signed in stays signed in, because a session isn't tied to a key. Remove the phone to sign it out.
- The app can make a new key and register that, so this stops a key and not a person or a phone.
- Nothing stored says whose key it is.

## The Community Header

Routes about one community need `X-BandWagon-Organization` set to that community's ID. Get the IDs from `GET /api/v1/session`.

- A missing or badly formed header is `bad_request`.
- A community the person isn't in, one that's made up and one that isn't active all get the same `not_allowed` answer. The API never says which it was.

## Sending Requests

Send JSON, no larger than 16 KB, or 8 KB for a problem report. The sign-in, App Attest registration, problem report and ride routes refuse fields they don't know.

### Sending a Write Again

Every ride and trusted adult route that isn't a `GET`, apart from the two check-in routes and the Wallet link ([Ride Passes](#ride-passes)), takes an optional `Idempotency-Key` header, so the app can try again after a lost answer without doing something twice. Make up a new key for each tap, like a UUID, and send the same key and the same body when trying that tap again.

- **Check-Ins.** The scan and check-in by name routes ignore the header. They're safe to send again without it: after a check-in that worked, the same call answers `already` and changes nothing until the ride is over, and `refused` after that. A call that was refused is simply tried again.
- **Wallet Links.** This route ignores the header too, because each call makes a new link. After a lost answer, ask again: the first link ends by itself within a minute.
- **The Key.** 16 to 64 letters, digits, `-` and `_`. Anything else is `bad_request` before any work. It counts for one account, community, method and path, on any of that account's phones.
- **A Repeat.** Within 15 minutes, the same key with the same body writes nothing, sends no alert or email, and answers 200 with a fresh read of the same lists. A repeated invitation says the same `emailSent` and `invitationId` as the first.
- **A Changed Body.** The same key with another body is `bad_request` with "That was already sent with something else in it. Start again."
- **While the First Still Runs.** The repeat waits up to 5 seconds for it. After that it's `unavailable`, so try again with the same key.
- **After a Problem.** When the write wasn't made, because it was refused or failed, the key is given back and the next try with it runs. When the write was made and only reading its answer failed, the first try answers `server_problem` and the key stays used: the next try writes nothing and answers 200 with a fresh read. If the server stops halfway through a write, or Redis fails just after one, the key answers `unavailable` until its 15 minutes are over, because nobody can say whether the write was made. Look at the overview before using a new key.
- **Exact Addresses.** A repeat of `POST /api/v1/locations/{id}/view` is one more look at the address, so it's checked, counted and recorded like the first.
- **What's Kept.** Redis holds a keyed hash of the body, the status and, for an invitation, whether the email went out and the new invitation's ID, a random number that names nobody. It never holds a name, an address, any other ID, the key or anything else that was sent.
- **When Redis Is Down.** The write goes ahead as if there were no key, the same as the limits below, and the outage is part of the same one report.
- **Without a Key.** Nothing changes. The repeats each route already recognizes still answer 200.

## Problems

Every problem the API answers has one shape:

```json
{ "error": { "code": "not_allowed", "message": "You don't have access to that community." } }
```

The app should decide what to do from `code`. `message` is written for people.

| Code | Status | What It Means |
| --- | --- | --- |
| `bad_request` | 400 | Something sent was missing or wrong, or this path doesn't have that method |
| `not_signed_in` | 401 | No working sign-in, so sign in again. Also a passkey that didn't work |
| `not_allowed` | 403 | No access to that community, this copy of the app can't be checked, adding a passkey needs a newer sign-in, or something blocks deleting the account |
| `not_found` | 404 | There's no such thing on this account, or no such path |
| `too_many_requests` | 429 | Slow down. `retry-after` says how many seconds to wait |
| `unavailable` | 503 | This isn't open right now, or the first try of a [repeated write](#sending-a-write-again) is still being saved |
| `server_problem` | 500 | Something failed on our side |

A path under `/api/v1/` that doesn't exist is `not_found`, whatever is sent to it. A real path with a method it doesn't have is `bad_request`, because version 1 has no code for a 405. Neither needs a sign-in or touches the database. Three things don't follow this:

- `OPTIONS` on a real path gets Next's own empty 204 with an `allow` header.
- `/api/v1` by itself gets the website's 404 page.
- A real path with percent-encoded letters, like `/api/v1/%70ing`, is `not_found`, whatever the method.

The `not_found` answer comes from the catch-all route, `src/app/api/v1/[...rest]/route.ts`. The `bad_request` one comes from the middleware, because Next never tries a catch-all when the path is real. A new route or method has to be added to `src/lib/api-v1/route-methods.ts` too, or the middleware refuses it. A unit test checks that.

None of the API's answers may be cached. Each one carries `cache-control: no-store, private` and `x-robots-tag: noindex, nofollow`, unknown paths and wrong methods included. The `OPTIONS` and bare `/api/v1` answers above aren't the API's own, so they don't carry both.

## Limits

- **Signed-in requests:** 120 a minute for each account, shared by all of that account's phones. Limits are never counted by network address. If Redis is down, requests are let through. After 3 failures in a row the server stops asking Redis for 30 seconds, then tries it with one request at a time. An outage is reported once, when that starts, and not again until Redis has answered. The App Attest check and the sign-in counts share that report.
- **Codes for one address:** 5 in 15 minutes for one email address or mobile number. The app and the website count their own, so neither uses up the other's.
- **Wrong codes for one address:** 10 in 24 hours through the app, across all of its codes and every phone. After that even a right code gets the usual "That code didn't work" answer until the oldest wrong ones are a day past expiring. The website isn't affected, so the person can still sign in there. These are counted in the database, even when Redis fails.
- **One registered key:** 10 codes an hour, 30 codes a day and 10 wrong codes a day. These apply when the gate is set to `enforce`.
- **Passkey sign-ins:** one registered key can start 20 an hour, when the gate is set to `enforce`.
- **Adding a passkey:** 10 tries an hour for each account, shared with the website.
- **Data exports:** 5 an hour for each account through the app.
- **Turning alerts on or off:** 20 a minute for each account, both routes and all of its phones together. If Redis is down, changes are let through.
- **Changing alert settings:** 30 a minute for each account, all of its phones together. If Redis is down, changes are let through.
- **Test alerts:** 3 an hour for each account, all of its phones together. Every try counts, sent or not. If Redis is down, tests are let through.
- **Scans and check-ins by name:** 60 a minute for each account, both routes and all of its phones together. They don't use up the 60 ride writes a minute that the ride buttons share. If Redis is down, check-ins are let through.
- **Wallet links:** 20 an hour for each account, all of its phones together. Every try counts, made or not. If Redis is down, no link can be made.
- **Exact addresses:** 30 views an hour for each account. If Redis is down, views are let through, because a driver needs the address on ride day, and each one is still recorded.
- **Trusted adult invitations:** 10 tries an hour for each account. The library's own count, 10 in any hour for a person and 20 in a day for a household, takes in the website's too and holds when Redis is down.
- **Problem reports:** 20 an hour for each account, or for each registered key when nobody is signed in. With the gate off, reports with neither share 60 an hour. If Redis is down, reports are let through.
- **Everyone together:** `APP_SIGNIN_DAILY_CAP` codes a day through the app, 2000 when it's blank. The first code past half of that each day sends one error report, "App sign-in codes passed half of the daily cap", with nothing personal in it.

A registered key isn't the same as a phone. App Attest proves that a key was made by our app on a real iPhone, but doesn't tie it to one device, so one phone can register many keys and get a new count for each. Against someone doing that, the limits that hold are the ones for each address and the daily total. Using up the daily total stops sign-in by code in the app until midnight UTC. Passkeys in the app and everything on the website keep working.

Asking for too many codes is `too_many_requests` with `retry-after`. The hourly and daily counts are for clock hours and UTC days, and they live in Redis. If Redis is down, nobody gets past a sign-in or export count that can't be checked, and the answer is `unavailable`. Every limit and the used-challenge check wait 150 ms for Redis at most, so a hung Redis counts as down and can't hold a request or a database connection. With `enforce`, the App Attest check needs Redis first, and answers `unavailable` too. When Redis fails a sign-in count or the used-challenge check fewer than 3 times in a row, there's no report, but each failure leaves one line in the server's log, "Redis failed for app sign-in", with `sign_in_count` or `used_challenge` as the reason and nothing about who asked. With `enforce` and no `REDIS_URL`, both code routes and both passkey sign-in routes answer `unavailable`. With the gate off and no `REDIS_URL`, the counts kept in Redis are skipped.

## Routes

| Method | Path | Sign-In Needed | Community Header Needed | What It Does |
| --- | --- | --- | --- | --- |
| POST | `/api/v1/attest/challenge` | No | No | Gives this copy of the app a challenge to sign |
| POST | `/api/v1/attest/register` | No | No | Registers this copy of the app's key |
| POST | `/api/v1/auth/code/request` | No | No | Sends a sign-in code |
| POST | `/api/v1/auth/code/verify` | No | No | Trades a code for an app session |
| POST | `/api/v1/auth/passkey/options` | No | No | Starts a passkey sign-in |
| POST | `/api/v1/auth/passkey/verify` | No | No | Trades a passkey's answer for an app session |
| POST | `/api/v1/passkeys/options` | Yes | No | Starts adding a passkey |
| POST | `/api/v1/passkeys/verify` | Yes | No | Finishes adding a passkey |
| GET | `/api/v1/session` | Yes | No | Who's signed in, their household and communities |
| DELETE | `/api/v1/session` | Yes | No | Signs this phone out |
| GET | `/api/v1/devices` | Yes | No | Lists the phones signed in to the account |
| DELETE | `/api/v1/devices/{id}` | Yes | No | Removes a phone and signs it out |
| PUT | `/api/v1/devices/current/push-token` | Yes | No | Turns alerts on for this phone |
| DELETE | `/api/v1/devices/current/push-token` | Yes | No | Turns alerts off for this phone and forgets its push token |
| GET | `/api/v1/alert-settings` | Yes | Yes | The person's alert switches, this phone's alerts and recent alerts |
| PUT | `/api/v1/alert-settings` | Yes | Yes | Changes the person's alert switches |
| POST | `/api/v1/alert-settings/test` | Yes | No | Sends a test alert to this phone |
| GET | `/api/v1/account` | Yes | No | Export and deletion requests, and what blocks deletion |
| GET | `/api/v1/account/export` | Yes | No | Downloads the account's data |
| POST | `/api/v1/account/deletion` | Yes | No | Schedules the account for deletion |
| DELETE | `/api/v1/account/deletion/{id}` | Yes | No | Cancels a scheduled deletion |
| GET | `/api/v1/dashboard` | Yes | Yes | A family's rides in one community |
| POST | `/api/v1/ride-requests` | Yes | Yes | Asks for a ride |
| POST | `/api/v1/ride-requests/{id}/approval` | Yes | Yes | Approves or declines a waiting request |
| POST | `/api/v1/ride-requests/{id}/offers` | Yes | Yes | Offers seats on another family's request |
| POST | `/api/v1/ride-requests/{id}/offers/{offerId}/accept` | Yes | Yes | Accepts a driver's offer |
| POST | `/api/v1/rides/{id}/status` | Yes | Yes | Moves a ride to its next status, or cancels it |
| PUT | `/api/v1/rides/{id}/seats` | Yes | Yes | Changes how many seats a driver's ride has |
| POST | `/api/v1/rides/{id}/waitlist` | Yes | Yes | Puts a rider in line for a full carpool |
| DELETE | `/api/v1/waitlist-entries/{id}` | Yes | Yes | Gives up a place in line |
| POST | `/api/v1/waitlist-entries/{id}/standby` | Yes | Yes | Takes or passes on a seat that opened |
| POST | `/api/v1/locations/{id}/view` | Yes | Yes | Shows one exact address, and records it |
| GET | `/api/v1/rides/{id}/passes` | Yes | Yes | The passes the person may show for a ride |
| GET | `/api/v1/rides/{id}/passes/status` | Yes | Yes | Who is in, for the same riders. The one to read again while a pass is on screen |
| POST | `/api/v1/rides/{id}/passes/{personId}/wallet-link` | Yes | Yes | Makes a link that adds one rider's pass to Apple Wallet, once |
| GET | `/api/v1/ride-passes/riders` | Yes | Yes | The riders on a driver's own rides that are happening now |
| POST | `/api/v1/ride-passes/scan` | Yes | Yes | Checks in the rider whose pass or badge was scanned |
| POST | `/api/v1/rides/{id}/riders/{personId}/check-in` | Yes | Yes | Checks in a rider by name, when they don't need a pass |
| GET | `/api/v1/rides/{id}/pickup-check` | Yes | Yes | The two-sided pickup check for a ride |
| POST | `/api/v1/rides/{id}/pickup-check` | Yes | Yes | Starts a pickup check, or gets the open or verified one |
| POST | `/api/v1/rides/{id}/pickup-check/confirm` | Yes | Yes | Confirms the person's side of the pickup check on their screen |
| GET | `/api/v1/trusted-adults` | Yes | Yes | Lists the household's trusted adults and invitations, and the families the person helps |
| POST | `/api/v1/trusted-adults` | Yes | Yes | Invites a trusted adult |
| POST | `/api/v1/trusted-adults/{id}/status` | Yes | Yes | Pauses, resumes or removes a trusted adult |
| POST | `/api/v1/trusted-adults/{id}/leave` | Yes | Yes | Stops helping a family |
| DELETE | `/api/v1/trusted-adults/invitations/{id}` | Yes | Yes | Cancels an invitation |
| GET | `/api/v1/ping` | Yes | Yes | Checks a sign-in and a community |
| POST | `/api/v1/client-errors` | No | No | Reports a problem in the app |
| GET | `/api/v1/openapi.json` | No | No | The OpenAPI document |

## The Ride Overview

`GET /api/v1/dashboard` answers with a family's rides in the community the header names. It starts from the website's own dashboard, then picks each field by name in `src/lib/api-v1/ride-overview-map.ts`. A field that isn't in the schema is never sent, so no database row or note, and nobody's private address or coordinates, reaches a phone.

| List | What It Holds |
| --- | --- |
| `people` | The person and the children they manage, limited to active members of this community. `isSelf` marks the person asking. After them come the children they [help as a trusted adult](#acting-for-a-child-as-a-trusted-adult), with `actingFor` true and `mayDo`. |
| `events` | Upcoming events for the whole community |
| `requests` | The family's own ride requests, with the open offers on each and the accepted one. Offers that were declined, withdrawn or ran out aren't sent. `needsApproval` is true when a request waits for approval and this person may give it. |
| `rides` | Rides the family is in or the person drives |
| `waitlists` | The family's own places in line, with who each is for, the place, how long the line is, and why it waits or ended |
| `carpools` | Upcoming carpools in the community, without who drives them: direction, departure, general pickup area, seats left, the length of the line and whether there is one to join |
| `openRequests` | Other families' requests that need a driver. Empty unless `driver.ready` is true. `myOffer` is the person's own open offer on it, with its `id` and `seatsOffered`, or null. Another driver's offer is never sent. |
| `driver` | Whether the person may offer rides here. When not, `setupUrl` is where to finish setup on the website. `seatCapacity` is the seats in their driver profile for this community, at most 8, or null without a profile. An offer form starts from it. |

- **Events.** An event marked for a group or kept private isn't shown to anyone here, and neither are the open requests and carpools for it. Nothing on the website records which group an event is for yet. A family still sees its own requests and rides for such an event.
- **Times.** `scheduledPickupAt` on a ride is when the pickup is, and `eventStartsAt` is when its event starts. For a ride home they're different, so show the first one. It's null when nobody set a time.
- **All Day Events.** Everywhere the overview has `eventStartsAt`, on `requests`, `rides`, `waitlists`, `carpools` and `openRequests`, it also has `eventAllDay`. When that's true the start is stored as midnight UTC, so show its UTC date and no time. It's false without an event or its start.
- **Departures.** `departureAt` on `waitlists` and `carpools` is the time somebody set, or the event's start when nobody did. It's null when nobody set a time and there is no event or the event is all day, because an all-day event's start isn't a time. For an all-day event, show the event's day from `eventStartsAt`. For a place in line, `eventStartsAt` is also null when the event isn't one the person may see.
- **Request Events.** `eventStartsAt` on a request is null without an event, for one the person may not see, and always for a child the person helps.
- **Seats.** `seatsTotal` on a ride the person drives is every seat for riders in the car, the taken ones included. Start a [seat change](#ride-day) from it. It can be up to 12, and a seat change takes 1 to 12, so it can always be sent back. It's null on every other ride. It isn't `driver.seatCapacity`, which is what a new offer starts from and is at most 8.
- **Names.** `passengerNames` on a ride holds the family's own riders. The driver, and anyone else the website's Safety page names the rider to, also gets the ride's first rider while the ride is active. Families sharing a carpool don't see each other. `passengerName` on an open request is null, because the website doesn't name a rider to a driver before a match.
- **Places.** A family's pickup and drop-off places are private, so the overview holds a general area for them at most. The exact address comes from [one route only](#seeing-an-exact-address). `locationName` on an event is different: it's the event's own venue, in the words the website shows the same members, and it can be a street address. `pickupLocationId` and `dropoffLocationId` are IDs only, and are null when the place is another family's or the person drove a ride that's over.
- **Buttons.** `nextStatuses` lists what this person may do next with a ride, from the same rules the server applies. The app shows those and no others. When `pickupVerificationRequired` is true, `picked_up` still needs the pickup check first.
- **Driving.** `driver.ready` asks the same database function that refuses an offer from someone who isn't cleared to drive.

## Asking for a Ride

Both routes call what the website calls, and both answer `{ "dashboard": ... }`, the same overview as `GET /api/v1/dashboard`, so the app redraws from one answer.

`POST /api/v1/ride-requests` asks for a ride.

| Field | Needed | What It Takes |
| --- | --- | --- |
| `passengerPersonId` | Yes | Someone in the overview's `people` |
| `direction` | Yes | `to_event`, `from_event`, `round_trip` or `other` |
| `eventId` | No | An event in the overview's `events` |
| `seatsNeeded` | No | 1 to 8. It's 1 when left out |
| `requestedPickupAt` | No | An ISO date and time in UTC, like `2027-01-02T17:30:00.000Z` |
| `pickupNote`, `dropoffNote` | No | One line of at most 500 characters |
| `pickupAddress`, `dropoffAddress` | No | One line of at most 300 characters |

- **Addresses and Notes.** They're trimmed, and control characters are refused, line breaks included. An address is looked up and stored privately, as on the website. This route never repeats an address or a note.
- **Each Call Asks Again.** Sending the same ride twice makes two requests, as on the website, unless both carry the same [`Idempotency-Key`](#sending-a-write-again).

`POST /api/v1/ride-requests/{id}/approval` takes `{ "approve": true }` or `false` for a request whose `needsApproval` is true. Sending the same answer again changes nothing and answers 200. Any other request, and the opposite answer to one already given, is `not_found`.

## Offering Seats and Accepting an Offer

Both routes call what the website calls and answer `{ "dashboard": ... }`.

`POST /api/v1/ride-requests/{id}/offers` offers seats on a request in the overview's `openRequests`. Every field can be left out, but send at least `{}`.

| Field | What It Takes |
| --- | --- |
| `seatsOffered` | 1 to 8. It's 1 when left out |
| `note` | One line of at most 500 characters. No answer repeats it |
| `proposedPickupAt` | An ISO date and time in UTC |

- **Driver Setup.** When the overview's `driver.ready` is false, every offer answers `not_allowed` with "Finish Your Driver Setup on the Website First", whatever ID was sent.
- **Your Own Family.** A family's own requests aren't in its `openRequests`, so offering on one is `not_found`.
- **Offering Again.** As on the website, a second offer on the same request from the same driver replaces the first one's seats, note and time, and the family is told again. A repeat with the same [`Idempotency-Key`](#sending-a-write-again) does neither.

`POST /api/v1/ride-requests/{id}/offers/{offerId}/accept` takes no body. `{id}` is one of the overview's `requests` and `{offerId}` one of that request's `offers`. Accepting an offer that's already accepted changes nothing and answers 200, and two taps at once still make one ride. An offer that was passed over is no longer listed, so it's `not_found`. If the driver has stopped being cleared since offering, the answer is "That Driver Can't Drive Right Now. Choose Another Offer."

## Ride Day

Both routes call what the website calls and answer `{ "dashboard": ... }`. `{id}` is one of the overview's `rides`.

`POST /api/v1/rides/{id}/status` is every ride day button.

| Field | Needed | What It Takes |
| --- | --- | --- |
| `toStatus` | Yes | `driver_en_route`, `arrived`, `picked_up`, `completed`, `cancelled` or `no_show` |
| `reason` | No | One line of at most 300 characters. No answer repeats it |

- **Which Buttons.** Send only what the ride's `nextStatuses` lists. A driver's step sent by a rider is `not_allowed` with "Only the Driver Can Do That". A step that skips ahead or goes back is `bad_request` with "This Ride Can't Change That Way Right Now". A family that shares the carpool but didn't start it can't cancel it for everyone, and gets `not_found`.
- **Two Taps.** Sending the status the ride already has answers 200, changes nothing and alerts no one. Two taps at once make one change and one set of alerts, and both answer 200.
- **After Cancelling.** A ride the family cancelled leaves its overview. The same person cancelling it again still gets 200.
- **Checked Pickups.** When the pickup has to be checked first, `picked_up` is `not_allowed` with "This Pickup Needs to Be Checked First".

`PUT /api/v1/rides/{id}/seats` takes `{ "seats": 4 }`, from 1 to 12, the same as the website. A number outside that is `bad_request` with "Choose Between 1 and 12 Seats". Offers and ride requests still take 1 to 8. It counts every seat for riders in the car, the taken ones included. The overview's `seatsTotal` is that number now, and `remainingSeats` is what's left. Only the driver can change it, before leaving, and not below what's taken or offered. The number the ride already has answers 200 and changes nothing.

## Ride Passes

The app has the website's own [Ride Passes](RIDE-PASSES.md). The rider shows a QR code and the ride's assigned driver scans it. A pass shown in the app scans on the website, and the other way round. `src/lib/ride-passes.ts` decides who may show a pass, who may scan it and what a refusal says. These routes only pick the fields to send, in `src/lib/api-v1/ride-pass.ts`.

| Route | What It Does | What It Answers | Limit for Each Account |
| --- | --- | --- | --- |
| `GET /api/v1/rides/{id}/passes` | The passes the person may show | `{ "ride", "passes", "walletReady" }` | The 120 requests a minute every signed-in route shares |
| `GET /api/v1/rides/{id}/passes/status` | Who is in, for the same riders | `{ "ride", "passes" }` | The shared 120 a minute |
| `POST /api/v1/rides/{id}/passes/{personId}/wallet-link` | A link that adds one pass to Apple Wallet | `{ "url", "expiresAt" }` | 20 an hour |
| `GET /api/v1/ride-passes/riders` | The riders on the person's own drives | `{ "rides" }` | The shared 120 a minute |
| `POST /api/v1/ride-passes/scan` | Checks in by a scanned code | A [check-in answer](#check-in-answers) | 60 a minute, shared with check-in by name |
| `POST /api/v1/rides/{id}/riders/{personId}/check-in` | Checks in by name | A [check-in answer](#check-in-answers) | 60 a minute, shared with scans |

All six need the [community header](#the-community-header), count toward the shared 120 a minute too, and follow [Limits](#limits). None takes an `Idempotency-Key`.

**Showing a Pass.** `GET /api/v1/rides/{id}/passes` answers `{ "ride", "passes", "walletReady" }`.

- **What's in a Pass.** `code` is the exact text inside the QR, and `qr` is a 600 pixel PNG of it in a data URL, dark on white with its quiet zone, a few kilobytes in size.
- **Who Gets One.** The rider, a guardian, a trusted adult who can see ride details, or the adult who asked for another adult's ride. Everyone else gets the same `not_found` as a ride that doesn't exist, and so does someone sending the header of another community they belong to. Someone who isn't a member of the header's community gets `not_allowed` before any ride is read.
- **Where the Code Leads.** The code is a link to the scan page on the main BandWagon site (the first name in `PLATFORM_HOSTNAMES`), for every community. The website puts its own address there. A scan reads only the part after the `#`, so either one works in the app and on the website.
- **Keep It Secret.** Whoever holds a code can be checked in with it. Show it, and don't store or log it. The server keeps only a hash.
- **Wallet.** `walletReady` says whether this server can make a link to a pass for [Apple Wallet](#a-pass-in-apple-wallet): the Wallet settings are right and `REDIS_URL` is set. When it's false, don't show the button.

**Watching for the Check-In.** Show the pass from one read of `/passes`, then read `GET /api/v1/rides/{id}/passes/status` every few seconds until `checkedInAt` is set. Read `/passes` once, because it draws the pictures and sends the codes. The status answer is `{ "ride": { "id", "status" }, "passes": [{ "personId", "checkedInAt" }] }`, with the same riders in the same order and the same `not_found`. It never has a code, a picture or a name, and reading it changes nothing.

**The Driver's Riders.** `GET /api/v1/ride-passes/riders` lists the rides this person drives that are happening now, with each rider's name, `checkedInAt` and `needsPass`.

**Checking In.** `POST /api/v1/ride-passes/scan` takes `{ "code": "..." }`, the text the camera read, at most 400 characters. A badge's code works too. A driver's scan works for any ride they drive, whichever of their communities the header names. `POST /api/v1/rides/{id}/riders/{personId}/check-in` takes no body and is the website's Check Off, for a rider with no pass to scan. It works only for a ride the person drives in the header's community.

**Times.** `/passes` and `/ride-passes/riders` say `pickupAt`, `eventStartsAt` and `eventAllDay` for a ride. `pickupAt` is the time somebody set, or the event's start when nobody did. It's null when nobody set a time and there is no event or the event is all day. When `eventAllDay` is true, `eventStartsAt` is midnight UTC, so show its UTC date and no time. `opensAt` is always a real time, or null when the ride has none.

### Check-In Answers

Both check-in routes answer the same way:

| `result` | What It Means | What Comes With It |
| --- | --- | --- |
| `checked_in` | The rider is in, and their family is told | `message`, `riderName`, `rideId`, `ridersLeft`, `checkedInAt` |
| `already` | They were in before, and the ride isn't over. Nothing changes and no one is told again | The same |
| `refused` | Stop. `message` says why | `message` only, so nothing about the rider or the ride |

- **Safe to Repeat.** After a lost answer, send the same call again. For a pass or a check-in by name that already worked, it answers `already` and changes nothing until the ride is over, and `refused` after that. One exception: if a driver has two rides underway for the same child, scanning that child's badge again can check them in on the other ride.
- **A Refusal Is a 200.** It isn't a problem, because the driver has to see the words. A code that's too long, or anything but `code` in the body, is `bad_request`.
- **What a Refusal Says.** One of the library's sentences: tap On My Way first, the ride is finished or cancelled, the pass is for a different day or time, the rider needs Verified Pickup, the code isn't a BandWagon pass, or the rider isn't on your ride.
- **Someone Else's Ride.** A ride that doesn't exist, another driver's ride, a rider who isn't on it and, for a check-in by name, a ride in another community all get the same refusal.

### What Is Never Returned

- A rider's code or QR picture to the driver, unless the child is the driver's own. The list of the driver's riders has no codes at all.
- A code or picture for a rider who is already in, or for a ride that's over. `code` and `qr` are null then.
- A name, ride ID or anything else about the rider or ride in a refusal.
- A home or pickup address, a phone number or an email address.
- The hash the database keeps, or the database ID of a pass or badge.

### A Pass in Apple Wallet

`POST /api/v1/rides/{id}/passes/{personId}/wallet-link` takes no body and answers `{ "url", "expiresAt" }`. Open `url` in Safari and the iPhone shows Apple's add sheet.

- **Off Until It's Set Up.** See [Before Wallet Passes Are Turned On](#before-wallet-passes-are-turned-on). Without `WALLET_MODE=on`, `WALLET_PASS_TYPE_ID`, `WALLET_PASS_CERT`, `WALLET_PASS_KEY`, `WALLET_WWDR_CERT` and `APPLE_TEAM_ID`, all well formed and belonging together, and with a `WALLET_SIGNATURE_DIGEST` that's blank, `sha256` or `sha1`, the answer is `not_allowed` with "Wallet Passes Are Not Turned On for This Server Yet", and every other route works. Once `WALLET_MODE` is set to something, Platform Health names each setting that's wrong, says when `REDIS_URL` isn't set, and warns 30 days before a certificate runs out. It never shows a value, and the health routes anyone can open don't mention it.
- **Who Can Make One.** Whoever may show that rider's pass, checked again for every link. Anyone else gets the same `not_found` as for a ride that doesn't exist.
- **A Pass That's No Use.** Once the rider is in or the ride is over, the answer is `not_allowed` with "This Pass Has Been Used or Its Ride Is Over". A pass already on a phone stays there. After check-in a scan of it answers `already` until the ride is over, and `refused` after that.
- **The Same Code as the Screen.** A pass already added to Wallet is the same code as the pass on the screen. It keeps working for its ride until it is used or the ride's window closes, whoever holds the phone. Only the ride's assigned driver's scan counts.
- **Once, for a Minute.** The link leads to `GET /api/wallet-pass/{ticket}` on the main site. That address isn't part of `/api/v1`: it needs no sign-in and reads no cookie or token, because the ticket is the permission. The first `GET` gets the pass and uses the ticket up. After that, after 60 seconds, or for a ticket that was made up, it's an empty 404. `HEAD` doesn't use the ticket up.
- **Each Call Is a New Link.** Adding the same pass again replaces the one in Wallet.
- **What's in It.** The code, a serial number that says nothing, the pickup time if there is one, when the code stops working and fixed words. With more than one rider in the family it says "Rider 1 of 2", in the order `passes` lists them. It never has a name, an address, a community, an event, a driver or a car.
- **What's Kept.** Each link that's made leaves one `audit_events` row, `wallet_pass.link_created`, with who made it, the ride and the rider's ID, and never the code or the link. The finished pass is in Redis for 60 seconds under a hash of the ticket, so this needs Redis. If Redis is down, the answer is `server_problem`.
- **When iOS Suggests It.** The pickup time is in `relevantDates`, which iOS 18 and later read. Apple has deprecated the older `relevantDate`.

`src/lib/wallet/` builds and signs the pass with Node's own `crypto`, and `src/lib/api-v1/wallet-link.ts` makes and serves the link.

## Pickup Check

The website's older two-sided check: both phones show the same color, word and icon, and each side confirms. It's the backup when Verified Pickup is required and a child has no phone. `src/lib/pickup-handshake.ts` decides who may act, when a check can start and when it's verified.

| Route | What It Does | What It Answers |
| --- | --- | --- |
| `GET /api/v1/rides/{id}/pickup-check` | Reads the ride's newest check | `{ "pickupCheck" }` |
| `POST /api/v1/rides/{id}/pickup-check` | Starts a check, or returns the one already open or verified | `{ "pickupCheck" }` |
| `POST /api/v1/rides/{id}/pickup-check/confirm` | Confirms the caller's side of the check on their screen | `{ "pickupCheck", "dashboard" }` |

Confirming takes `{ "checkId": "..." }`, the `id` of the check whose color, word and icon the person compared. The other two take no body. `pickupCheck` is `{ "required", "mode", "riderPersonId", "check" }`. `riderPersonId` is the ride's first rider, whether or not there is a check. `check` is null or has these fields:

| Field | What It Holds |
| --- | --- |
| `id` | The check. A new one means a new color, word and icon |
| `color`, `word`, `icon` | What both people compare |
| `status` | `pending`, `driver_confirmed`, `passenger_confirmed`, `verified` or `expired` |
| `expiresAt` | A check lasts 10 minutes |
| `myRole` | `driver` or `rider`, the side the caller confirms for |
| `iConfirmed`, `theyConfirmed` | Which sides have confirmed |

- **No Codes.** The website also makes a QR link and a four digit code for each check. These routes never send them: the app opens the check from the ride.
- **Who May Use It.** The driver, the ride's first rider, that rider's guardian, and a trusted adult who asked for the ride and may still see that rider's ride details. The ride also has to be in their overview.
- **Who May Not.** Everyone else gets the same `not_found` as a ride that doesn't exist. That includes another family sharing a carpool, a trusted adult who didn't ask for the ride, and a trusted adult who asked for it but can't see ride details, because they never could or because their access was paused or removed.
- **Carpools.** A check vouches only for the ride's first rider, who is `riderPersonId`, so an app offers the check beside that rider only. A second family's ride can show `pickupVerificationRequired: true` in the overview while the check answers `not_found` for them, so decide whether to offer the check from the `GET` answer and not from the ride row alone.
- **Starting.** Only while the driver is On My Way or has arrived, and only where the community uses pickup checks or a guardian requires one. Otherwise the answer is `not_allowed` with words to show. When the ride's newest check is already `verified`, a start answers that check and writes nothing.
- **Confirming.** When both sides have confirmed, the check is `verified`, and a ride that was Arrived becomes Picked Up in `dashboard`. With no open check the answer is `not_allowed`: "There Is No Pickup Check to Confirm. Start One First."
- **The Check on Screen.** A confirm counts only for the ride's newest check. When the ride has a check, any other `checkId` writes nothing and is `bad_request` with "This Pickup Check Has Changed. Look at the new color, word and icon, then confirm again." The answer is the same whichever ID it was. A ride with no check at all answers `not_allowed` with "There Is No Pickup Check to Confirm". After any refused confirm, read the check again and show what it says now. Don't match on the message text.
- **Safe to Repeat.** Starting twice returns the same check, and confirming twice changes nothing on the ride or the check. Confirming a check that's already `verified` answers it again.

## Waitlists

All three routes use what the website's waitlist buttons use, and answer with the new overview.

`POST /api/v1/rides/{id}/waitlist` takes `{ "passengerPersonId": "..." }`. `{id}` is a `rideId` from the overview's `carpools`, and the rider is one of its `people`. Anything else is `not_found`.

`DELETE /api/v1/waitlist-entries/{id}` gives up a place, and `POST /api/v1/waitlist-entries/{id}/standby` takes `{ "accept": true }` or `false`. `{id}` is an `id` from the overview's `waitlists`. Another family's entry is `not_found`, and so is one on a ride the person drives.

- **A Seat That Opens.** The entry's `status` becomes `offered` and `standbyOfferExpiresAt` says until when. Taking it gives the rider a seat. Passing offers it to the next in line.
- **Two Taps.** Joining while the rider is already in that line, giving the same answer to an offer again, or leaving a place this person already left answers 200 and changes nothing.
- **Too Late.** Answering an offer that ran out or was answered the other way is `bad_request` with "That Seat Isn't Available Anymore". Leaving a place that ended any other way is `not_found`.
- **Who Gets Offered.** A background job offers open seats, so the overview can show the offer a little after the seat opens.

## Trusted Adults

A trusted adult is someone outside the household whom a guardian lets help with their children's rides. These routes call what the website's household page calls. Accepting an invitation happens on the website only.

`GET /api/v1/trusted-adults` answers with what that page shows, and every other route here answers with the same lists.

| Field | What It Holds |
| --- | --- |
| `canManage` | Whether the person manages a household. When false, the next two lists are empty |
| `trustedAdults` | The household's trusted adults: name, relationship, `status`, `mayDo`, which children and when it ends. Removed ones aren't sent |
| `invitations` | Invitations still waiting: the address or number with most of it hidden, when each was sent and when it ends |
| `familiesHelped` | The families this person helps. Its `id` is what to send to leave one |

`status` is `active`, `paused`, `not_started` or `expired`. `mayDo` lists `request_rides`, `approve_rides`, `view_ride_details` and `receive_notifications`. The lists are about the whole household, not only the header's community.

`POST /api/v1/trusted-adults` invites someone.

| Field | Needed | What It Takes |
| --- | --- | --- |
| `contactType` | Yes | `email` |
| `contact` | Yes | The email address |
| `scopes` | Yes | `requestRides`, `approveRides`, `viewRideDetails` and `receiveNotifications`, with at least one true |
| `childScope` | Yes | `all` or `selected` |
| `childIds` | With `selected` | The person's own children from the overview's `people` |
| `relationshipLabel` | No | One line of at most 80 characters |
| `endsAt` | No | An ISO date and time in UTC when their access ends |

- **Which Invitation.** `invitationId` is the `id` of the invitation this call made, as in `invitations`. A repeat with the same [`Idempotency-Key`](#sending-a-write-again) gives the same one, whatever was sent since. When it isn't in `invitations`, that one is no longer waiting: it was accepted, cancelled, replaced or has expired. It's null only when the ID isn't known, on a repeat of an invitation that an earlier version of the server sent. Don't guess it from the list, which can hold another guardian's invitations.
- **The Link Is Never Sent.** An invitation's link holds its token, so no answer has it. `emailSent` says whether the email went out. When it's false nobody has been told. Inviting the same person again on the website replaces the invitation and gives a link to share.
- **By Email Only.** `phone` as the `contactType` is `bad_request` with "Invite by Email Here, or Use the Website to Invite by Phone Number". BandWagon never texts an invitation, so one made here would reach nobody. This try doesn't count toward the limit.
- **Whose Child.** Every child named has to be one this person is a guardian of, in the header's community. Any other is `not_found`.
- **Too Many.** The 11th try in a clock hour is `too_many_requests` with `retry-after`. Every try with a well formed body counts.

`POST /api/v1/trusted-adults/{id}/status` takes `{ "status": "active" }`, `paused` or `revoked`. `revoked` removes them for good. `DELETE /api/v1/trusted-adults/invitations/{id}` cancels an invitation. `POST /api/v1/trusted-adults/{id}/leave` takes no body and is for the trusted adult: `{id}` is from their `familiesHelped`.

- **Two Taps.** The status they already have, an invitation that's already cancelled, and a family this person already left all answer 200 and change nothing.
- **Anyone Else's.** Another household's trusted adult or invitation is `not_found`. So is the trusted adult's own access on the status route, and leaving a family that already removed them.

### Acting for a Child as a Trusted Adult

The overview also holds the children the person helps as an active trusted adult, when the child is in the header's community and it allows trusted adults. It shows what the website's household page shows that adult, and nothing about the rest of the child's family.

- **What They Can Do.** The usual ride routes work for that child, as far as `mayDo` goes: [ask for a ride](#asking-for-a-ride), approve or decline, accept an offer, and cancel. The library checks each one again. Anything else is `not_found`, as for a made-up ID, except a driver's step, which is "Only the Driver Can Do That" as for any rider.
- **Asking.** For one seat, with no drop-off note or address, as on the website. Anything more is `bad_request`.
- **Cancelling.** Only before the driver leaves, and only a ride the child's own request started. That holds when the adult's own child shares the carpool too. Having asked for the ride doesn't keep the right to cancel it once access is paused or removed. A person's rights for their own family don't change.
- **Waitlists and Exact Addresses.** The household page has neither for a trusted adult, so both are `not_found`.
- **What's Missing.** With `view_ride_details`, the child's requests and rides are there. Without it, only the requests waiting for their answer and a short view of the ones they made. The page draws a request as its event, its status and a button with the name of each driver who offered, so on a request `publicRef`, `eventId`, `direction`, `seatsNeeded` and `dropoffArea` are null, and so are an offer's `seatsOffered` and `proposedPickupAt`. `requestedPickupAt` and `pickupArea` are there only while the request waits for the adult's answer, when the page shows them. On a ride, `remainingSeats`, `pickupVerificationRequired` and the location IDs are null. A matched request is left out once its ride is there.
- **Paused or Removed.** The child, their requests and their rides are gone from the next answer on, and their IDs are `not_found`, even for repeating something done before.
- **Members Only.** The community header still has to name a community the adult belongs to. A trusted adult who isn't a member of the child's community uses the website.

## A Whole Ride

A ride from asking to Complete is these calls, in this order. Each needs the person's bearer token and the community header, and each POST answers with the caller's new overview, which holds the IDs the next call needs.

| Step | Who | Call | What Both Sides See Next |
| --- | --- | --- | --- |
| 1 | Both | `GET /api/v1/dashboard` | The family's `people` and `events`. The driver's `driver.ready` is true. |
| 2 | Family | `POST /api/v1/ride-requests` | The request is `open` in the family's `requests` and is in the driver's `openRequests` |
| 3 | Driver | `POST /api/v1/ride-requests/{id}/offers` | The request has an offer that's `offered`, with the driver's name |
| 4 | Family | `POST /api/v1/ride-requests/{id}/offers/{offerId}/accept` | The request is `matched`, and both have the ride, `confirmed`, in `rides` |
| 5 | Driver | `POST /api/v1/rides/{id}/status` with `driver_en_route` | On My Way |
| 6 | Driver | The same with `arrived` | Arrived |
| 7 | Driver | The same with `picked_up` | Picked Up. When `pickupVerificationRequired` is true and the pickup hasn't been checked, the answer is `not_allowed` with "This Pickup Needs to Be Checked First" and the ride stays `arrived`. |
| 8 | Driver | The same with `completed` | The ride and the request are both `completed` |

- **A Student Who Asks.** A request that needs a guardian's approval is `pending_approval` after step 2, and no driver sees it until the guardian sends `POST /api/v1/ride-requests/{id}/approval`.
- **App and Website Together.** Either side can do its steps on the website instead. Both use the same rides, so each step shows up in the other.
- **Anyone Else.** Someone from another community gets `not_allowed` with this community's header and `not_found` with their own, at every step, and nothing changes.

`apps/web/e2e/api-v1-whole-ride.spec.ts` runs all of this through the public routes.

## Seeing an Exact Address

`POST /api/v1/locations/{id}/view` is the only route that returns the exact address of a family's pickup or drop-off place, and each view is recorded: who asked, for which place and ride, when, and whether it was shown. It calls what the website's View Pickup and View Drop-Off buttons call. The one other place an address appears is `GET /api/v1/account/export`, the person's own data download, which holds the places they saved themself.

- `{id}` is a `pickupLocationId` or `dropoffLocationId` from the overview's `rides`. Any other ID is `not_found`, and nothing is recorded.
- **A driver's access ends with the ride.** The overview gives a driver these IDs only while the ride is `confirmed`, `driver_en_route`, `arrived` or `picked_up`. Once it's `completed`, `cancelled` or `no_show`, both are null and this route answers `not_found`. The family's own rides keep theirs.
- The body is `{ "rideId": "..." }`, or at least `{}`. A driver has to send `rideId`, and the place has to be on that ride. The person whose place it is can leave it out.
- The answer is `{ "location": { "label", "address" } }`, and `label` can be null. Coordinates are never sent, because the website's page doesn't show them.
- Someone on the ride who may not see the address gets `not_allowed` with "The Exact Address Isn't Available to You Yet". That try is recorded too.
- An account can ask 30 times in a clock hour. Every try for a place on the caller's own rides counts, ones that are `not_allowed` too. One that's `not_found` doesn't. After that the answer is `too_many_requests` with `retry-after`.
- The app should ask only when the person taps to see the address, and not store or log it. The server doesn't put it in any log or error report.

## Ride Errors

Ride routes are made with `rideRoute(...)` in `src/lib/api-v1/ride-route.ts`, which is the usual wrapper with these rules added:

- **One Table of Words.** The ride library's errors are looked up in `src/lib/api-v1/ride-errors.ts` and answered in the table's words, never the library's. An ID that doesn't exist, belongs to another family or belongs to another community gets one `not_found` answer. A message that isn't in the table is reported and answers `server_problem`. A test fails when the library gains a message without a row.
- **Your Own IDs Only.** Before it calls the library, a ride route (apart from the [ride pass](#ride-passes) ones) looks for each ID it was sent in the caller's own overview for the header's community (`src/lib/api-v1/ride-guards.ts`). One that isn't there is `not_found`, the same as a made-up one. For the ride pass routes the library checks that the ride is the caller's to show or to drive, and a check-in by name first checks here that the caller drives it in the header's community.
- **Safe to Send Again.** Each write says how it answers a repeat with the same `Idempotency-Key` (`src/lib/api-v1/repeats.ts`), and calls `wrote()` right after the library made the write, before it reads the answer. See [Sending a Write Again](#sending-a-write-again).
- **A Limit on Writes.** An account can make 60 ride writes a minute, on top of the general limit. Scans and check-ins by name have [their own](#limits). After that the answer is `too_many_requests` with `retry-after`.

## Checks Every Ride Route Makes

A request to the API can hold anything, so each v1 ride route makes these checks itself, on the server, before it calls the ride library. Each one matches what a page of the website offers, so the app and the website stay in step. When one of those pages changes, change its row here and the check behind it.

First, **your own IDs only**: every ride route apart from the [ride pass](#ride-passes) ones, which check that the ride is the caller's to show or to drive, finds the ID it was sent in the caller's own overview for the header's community, and the trusted adult routes find theirs in the caller's own household or grants. Anything else is `not_found` before the library is called. After that, each of these keeps v1 to what one page of the website offers:

| Check | The Website Page It Mirrors |
| --- | --- |
| Someone who isn't ready to drive gets no `openRequests`, and an offer from them is refused before its ID is looked at | Driver, `/app/driver` |
| An open request doesn't name the rider | Driver, `/app/driver` |
| A ride status is only accepted when it's in the ride's `nextStatuses` | Rides, `/app/rides` |
| Only an offer still on the request can be accepted | Rides, `/app/rides` |
| A place in line is only for the person's own family, never for a child they help | Rides, `/app/rides` |
| A ride's first rider is named only to the people that page names them to, while the ride is active | Safety, `/app/safety` |
| A trusted adult asks for a child only with `request_rides`, for one seat and with no drop-off note or address | Household, `/app/household` |
| A trusted adult cancels only a ride the child's own request started, before the driver leaves | Household, `/app/household` |
| A trusted adult can't see an exact address | Household, `/app/household` |
| An invitation names only children this person is a guardian of, in the header's community | Household, `/app/household` |

Three more rules apply to every answer. Events for a group and private events aren't shown to anyone, an invitation by phone number is refused because its link is only on the website, and a driver gets the exact addresses only while the ride is on.

`POST /api/v1/trusted-adults/{id}/leave` is part of the pinned surface like every route in the [list](#routes): it's in the OpenAPI document, and its path, method and answer don't change in version 1.

## Phones on an Account

`GET /api/v1/devices` lists the account's phones, newest first, with each one's name, platform, app version, when it was added and when it was last seen. `current` marks the phone that's asking. `signedIn` is false when the phone has no working session left: every one is revoked, expired or unused for too long. Such a phone stays listed until it's removed. `alertsOn` is true when the phone is signed in, has alerts on and has registered a push token.

`DELETE /api/v1/devices/{id}` removes a phone, which signs that phone out. It can be the phone that's asking. Someone else's phone and one that doesn't exist get the same `not_found` answer.

Signing out with `DELETE /api/v1/session` also takes the phone off the list. The sign-out and its `app_signed_out` audit row happen together or not at all. Sign-out and removal lock the session before the phone, so the two can run at once.

The website does the same from **Settings, Security**, under **Your Phones**, so a lost phone can be signed out without it. It uses `GET /api/auth/devices` and `DELETE /api/auth/devices/{id}`, which take the website sign-in cookie and never a bearer token. Removal follows the same rules and writes the same audit row. In Support Mode the list is read-only. These two routes are for the website and aren't part of version 1.

## Alerts

The app turns a phone's alerts on and off, reads and changes the person's alert switches and asks for a test alert. The server sends the alerts straight to Apple.

### Alert Settings

`GET /api/v1/alert-settings` and `PUT /api/v1/alert-settings` need the [community header](#the-community-header). Both answer in the same shape:

```json
{
  "settings": { "push": true, "email": true, "text": true, "textCriticalOnly": true, "reminderPush": true, "reminderEmail": false, "reminderText": false },
  "thisPhone": { "alertsOn": true },
  "serverReady": true,
  "recent": [{ "type": "ride_matched", "channel": "push", "status": "accepted", "at": "2026-01-01T12:00:00.000Z" }]
}
```

- **`settings`** are the switches the website's Notifications page has, for the community in the header. Someone who never changed one gets the defaults shown above.
- **`thisPhone.alertsOn`** is the same as `alertsOn` for this phone in [the list of phones](#phones-on-an-account).
- **`serverReady`** is false while Apple push isn't set up on the server.
- **`recent`** holds the person's own newest 20 deliveries, newest first. Like the website's page, it takes in every community, not only the one in the header. Each has the alert's type, the channel (`push`, `email`, `sms` or `rcs`), the status as recorded and when. It never says where the alert went, what it said or what it cost.

`PUT` takes any of the seven switches by the names above, each `true` or `false`, and at least one. Switches that aren't sent stay as they are. Anything else in the body is `bad_request`. An account can make 30 changes a minute. It takes no `Idempotency-Key`, because setting a switch twice changes nothing. Changes sent at the same moment are all kept. When two name the same switch, the later one wins.

### Alerts on a Phone

`PUT /api/v1/devices/current/push-token` with `{ "token": "...", "environment": "production" }` turns alerts on for the phone that's asking. The token is the one Apple gave the app, as 64 to 200 lowercase hex characters, and `environment` is `production` or `sandbox`. `DELETE` on the same path turns alerts off and forgets the token. Both answer with `{ "device": ... }`, the phone as the list shows it. These routes are for iPhones: any other kind of phone gets `bad_request` with "Alerts on This Kind of Phone Are Not Ready Yet", and nothing is stored.

- **One Phone, One Token.** Apple gives an iPhone the same token whoever is signed in. When a second account registers it, the first account's phone loses it and its alerts are off, in the same step.
- **It Ends With the Sign-In.** The token is cleared when the phone signs out, when it's removed in the app or on the website, when a guardian turns off a student's sign-in or ends consent, and when the account is deleted. Deleting the account of the guardian who gave a student's only consent signs the student out and clears their token too. When a sign-in expires or isn't used for too long, the hourly privacy upkeep clears it. Until that runs, the row still holds the token, so the sender checks for a working session every time.
- **It's Never Shown.** No answer, export, log, report or audit row holds a token. The data export lists `alertsOn` for each phone.

### Which Phones an Alert Goes To

Every alert goes through the [notification router](NOTIFICATION-ROUTING.md), which sends to the person's iPhones beside web push when their push setting allows it. A phone gets alerts only when all of this is true at that moment, up to the 10 newest phones:

- It's an iPhone on that person's own account. It hasn't been removed, its alerts are on and it has a token.
- It has a working session. One that's revoked, expired or unused for too long doesn't count.
- The person could sign in now: their account and profile are active, and a student with a managed sign-in has it turned on and has a guardian's active consent.

All of a person's phones are sent to at once. Each gets one row in the delivery log with its device ID, and never the token or the words. When Apple says a token is dead, that phone's token is forgotten and its alerts are off, unless it registered a new token in the meantime.

### Sending a Test Alert

`POST /api/v1/alert-settings/test` sends "This Is a Test Alert. Alerts Are Working on This iPhone." to the phone that's asking, and to no other. It takes no body and no community header, and one that's sent is ignored. It works with the person's push setting off, because they asked for it, but not with the phone's own alerts off. The answer is `{ "sent": true }` once Apple accepts it, or one of these:

| Code | Message | When |
| --- | --- | --- |
| `not_allowed` | "Turn On Alerts on This iPhone First" | Alerts are off on this phone |
| `not_allowed` | "This iPhone Needs to Turn Alerts On Again" | Apple says the token is dead, so it was forgotten. Register again |
| `unavailable` | "Alerts Are Not Turned On for This Server Yet" | Apple push isn't set up on the server |
| `unavailable` | "Apple Did Not Accept the Test Alert. Try Again in a Minute." | Apple is busy, couldn't be reached or refused our settings |
| `too_many_requests` | "You've sent a few test alerts already. Try again later." | The 4th try in a clock hour, with `retry-after` |

### What an Alert Says to Apple

Alerts go straight to Apple's own push service, with no company in between.

- **Pinned Words Only.** The title and body come from a fixed table in `apps/web/src/lib/apns-copy.ts`, picked by the alert's type. Three types never go to an iPhone, because the app has no screen for them: `credential_expiring`, `event_proposal_submitted` and `event_proposal_decision`. Their emails go as they always did. What the rest of BandWagon writes for an alert can hold a name, an event or a time, so it's never sent. The two exceptions are "Your driver is on the way." and "Your driver has arrived.", matched exactly. The sender picks the words itself, so no other code can hand it a title or a body to send. Besides the words, Apple gets the alert's type when it's in that table and `other` when it isn't, the community's ID when it's a UUID, and a random ID made for each send.
- **Off Until It's Set Up.** `APNS_MODE` has to be `on`, in small letters, and `APNS_KEY_ID`, `APNS_PRIVATE_KEY`, `APPLE_TEAM_ID` and `IOS_BUNDLE_ID` have to be there and well formed. Otherwise nothing is sent.
- **Each Phone Picks the Apple Service.** The `environment` a phone registered with decides it: `production` goes to `api.push.apple.com` and `sandbox` to `api.sandbox.push.apple.com`. A key may work for only one of them. When Apple refuses it for one, alerts through the other still go.
- **What Apple's Answer Means.** 200 is sent. 410, or 400 with `BadDeviceToken`, means the phone's token is dead. 429 or a 5xx means Apple is busy. 403 and every other 400, such as a wrong topic, mean our key or settings are wrong, and never that a phone's token is dead. After a 403 the server waits 60 seconds before it signs a new token, and doesn't ask that Apple service in between. The new token goes out on a new connection. A stored token or environment that has the wrong shape counts as dead without asking Apple.
- **It Can't Wait Forever.** Apple gets 3 seconds to connect and 5 to answer. That's less than the 10 seconds the app waits, because some alerts are sent inside a request. After a connection to Apple can't be made, that Apple service isn't tried for 30 seconds. An answer that never comes costs only that one alert. Either way a text or email goes instead where the person's settings and that alert's rules allow one. A ride reminder for someone with no reminder email or text turned on is simply missed. A connection Apple has been quiet on for 5 minutes is replaced before the next alert.
- **The Key Stays Secret.** The key, the signed token made from it and a phone's push token are never logged or reported. When Apple refuses the key or the settings, that's at most one error report an hour for each reason, with Apple's one-word reason in it.

## Before Apple Push Is Turned On

Apple push is off until these are done, in this order:

- [ ] Create the Apple push key. This takes the Account Holder or Admin role. Apple's screen may word this differently.
  1. In the Apple Developer account, open Certificates, Identifiers & Profiles, then Keys, then the plus button.
  2. Name the key and tick Apple Push Notifications service (APNs).
  3. Click Configure beside Apple Push Notifications service.
  4. For the key type, pick Team Scoped.
  5. For the environment, if one choice covers both Sandbox and Production, pick it. If Apple makes you pick one, pick Production, because TestFlight and App Store builds use Apple's Production service.
  6. Note the Key ID, and download the `.p8` file. It can be downloaded once only, so keep it somewhere safe, such as a password manager.
- [ ] Know what a Production only key means. A build installed with a development profile uses Sandbox, so it gets no alerts from that server. Apple refuses them, and a text or email goes instead only where the person's settings and that alert's rules allow one. You see at most one "Apple refused an alert" report an hour. Staging may have a key of its own.
- [ ] In Coolify, set `APNS_KEY_ID`, `APNS_PRIVATE_KEY` (the whole text of the `.p8` file) and `APNS_MODE=on`. `APPLE_TEAM_ID` and `IOS_BUNDLE_ID` have to be there too. Never put the key in git, and never paste it into a chat or an issue.
- [ ] Still in Coolify, make `APNS_KEY_ID` and `APNS_PRIVATE_KEY` run time only: turn off the option that makes a variable available at build time, which Coolify may have on for a new one. A build can print these values or keep them in the image, and only the running app needs them. Set the value type of `APNS_PRIVATE_KEY` to Multiline. If that isn't there or the line breaks are lost, write the key on one line with `\n` where each break was.
- [ ] Make sure `NOTIFICATION_DELIVERY=queue` is set, so a ride action never waits on Apple. The staging and HA compose files already set it. With `docker-compose.coolify.example.yml`, set it in Coolify. That one container also runs the queue.
- [ ] Deploy, as in [Deploying](#deploying). Migration `066` has to be applied before the new code runs.
- [ ] Open Platform Health on the website (`/admin/health`) and find Apple Push. If `serverReady` stays false, this is where to look: it names each setting that's wrong, and never shows a value. If there is no Apple Push line, `APNS_MODE` is not set.
- [ ] Install the app build that has the Alerts tab (Phase 4B) on your iPhone, open Alerts and tap Turn On Alerts. Without Phase 4B the app can't turn alerts on or send a test.
- [ ] In the Alerts tab, tap Send a Test Alert, and see it arrive.
- [ ] Right after a deploy, test one person with two iPhones, with Turn On Alerts tapped on both. Cause a real alert for them, like a driver offer on their ride request, and check that both phones get it. A test alert only goes to the phone that asks.
- [ ] Confirm a fallback text still arrives for a phone with alerts off. Use someone who has agreed to texts, has no browser notifications and has alerts off on their only iPhone. On the website, under Settings, Notifications, pick the same community as the ride in the Organization list and turn off SMS Only For Critical Events. Then cause a Ride Matched alert for them. On staging their number has to be on `SANDBOX_ALLOWED_PHONES`.

**To turn it off again,** remove `APNS_MODE` in Coolify and deploy. Nothing is sent to Apple, and texts and emails go as they did before.

## Before Wallet Passes Are Turned On

Wallet passes are off until these are done, in this order. The steps are for a Windows PC with [Git for Windows](https://gitforwindows.org/) installed. Run the commands in PowerShell, in one window, so `$openssl` stays set. (Git Bash can rewrite text that starts with `/`, which breaks the request command.) Apple's screen may word this differently.

- [ ] **Register a Pass Type ID.** This takes the Account Holder or Admin role.
  - In the Apple Developer account, open Certificates, Identifiers & Profiles.
  - Open Identifiers, click the plus button and pick Pass Type IDs.
  - Type a description and an identifier that starts with `pass.`, then register it. `pass.club.bandwagon.ridepass` shows the shape only. Pick your own.
- [ ] **Make a private key and a certificate request.** Use a new, empty folder that no cloud service syncs or backs up. If it's easy, make it somewhere your backup and sync tools don't cover. If not, do every step through **Put the key away** in one sitting. Run the first line by itself. If it says the folder is already there, stop and use another name, so an older key isn't written over.

  ```powershell
  New-Item -ItemType Directory "$HOME\bandwagon-wallet"
  cd "$HOME\bandwagon-wallet"
  $openssl = "C:\Program Files\Git\usr\bin\openssl.exe"
  & $openssl genrsa -out pass.key 2048
  & $openssl req -new -key pass.key -out pass.csr -subj "/CN=BandWagon Ride Pass"
  ```

  `pass.key` is the secret. It never leaves your PC except into Coolify and your password manager. `pass.csr` is the request, and it's safe to upload.
- [ ] **Create the Pass Type ID certificate.**
  - Open Certificates, click the plus button and pick Pass Type ID Certificate.
  - Pick your pass type ID and upload `pass.csr`.
  - Download the `.cer` file and save it in the folder as `pass.cer`.
- [ ] **Turn it into PEM text.**

  ```powershell
  & $openssl x509 -inform DER -in pass.cer -out pass.pem
  ```

- [ ] **Get the Apple certificate that issued yours.**
  - Run `& $openssl x509 -in pass.pem -noout -issuer`. The line names the Worldwide Developer Relations intermediate certificate, for example "G4".
  - Download that one from [Apple's Certificate Authority page](https://www.apple.com/certificateauthority/) and save it in the folder as `wwdr.cer`.
  - Run `& $openssl x509 -inform DER -in wwdr.cer -out wwdr.pem`.
- [ ] **Set the settings in Coolify, in the staging app first.** No iPhone has opened one of these passes yet, so production waits.
  - Before you copy anything, turn off Windows clipboard history and clipboard sync (Settings, System, Clipboard). Otherwise the key can be kept, or sent to your other devices.
  - `WALLET_MODE` is `on`, and `WALLET_PASS_TYPE_ID` is your pass type ID.
  - `WALLET_PASS_CERT` is all of `pass.pem`, `WALLET_PASS_KEY` is all of `pass.key` and `WALLET_WWDR_CERT` is all of `wwdr.pem`. To copy a file, run `Get-Content pass.pem -Raw | Set-Clipboard`, with its name.
  - Set those three as multiline values. If Coolify loses the line breaks, one line with `\n` for each break also works.
  - Make `WALLET_PASS_KEY` run time only: turn off whatever makes the variable available while the app is being built.
  - `APPLE_TEAM_ID` is already there for the app. It has to be the team the certificate came from.
  - Leave `WALLET_SIGNATURE_DIGEST` unset for now.
  - Save the settings.
  - Never put the key or a certificate in git, a chat, an issue or a screenshot.
- [ ] **Deploy staging,** as in [Deploying](#deploying).
- [ ] **Check Platform Health** on staging (`/admin/health`) for the Wallet Passes line. It names any setting that's wrong, by name only. No line means `WALLET_MODE` is not set.
- [ ] **Put the key away.** Do this only after Coolify has saved the settings.
  - Save `pass.key` and `pass.cer` in your password manager, and check that both are there.
  - Then delete the working folder, and any copy of the `.cer` files left in Downloads: `cd $HOME`, then `Remove-Item -Recurse -Force "$HOME\bandwagon-wallet"`.
  - Copy some other text, so the key is no longer on the clipboard.
- [ ] **Try it on a real iPhone,** against staging.
  - Add a pass from the app, with a build that has **Add to Apple Wallet**. [Bags 25 and 26 of the Phase 5 Test Run](mobile/PHASE-5-TEST-RUN.md#bag-25-add-a-pass-to-apple-wallet) go through it.
  - Have the ride's driver tap On My Way, then scan the pass from Wallet.
  - If the phone says the pass cannot be added, set `WALLET_SIGNATURE_DIGEST=sha1`, deploy and try again.
  - Write down which digest worked.
- [ ] **Set up production,** once a pass has been added and scanned on staging. Set the same six settings (`WALLET_MODE`, `WALLET_PASS_TYPE_ID`, `WALLET_PASS_CERT`, `WALLET_PASS_KEY`, `WALLET_WWDR_CERT` and `APPLE_TEAM_ID`) in the production app in Coolify from the files kept in your password manager (turn the `.cer` into PEM again, and download the WWDR certificate again), with `WALLET_SIGNATURE_DIGEST` set only if staging needed it. Then deploy, check Platform Health and put the key away as above.

**Each Year.** The certificate lasts about a year. Platform Health warns when fewer than 30 days are left. Once it has expired, no new pass can be made. To renew:

- Follow the steps from **Make a private key and a certificate request** again. This makes a new key and a new certificate.
- In Coolify, replace `WALLET_PASS_KEY` and `WALLET_PASS_CERT` together, because one doesn't work without its partner. Check the issuer line again, and replace `WALLET_WWDR_CERT` if it names a different certificate.
- Do staging first, then production. After each deploy, read that app's Platform Health.
- Once both are right, replace the old key and `.cer` in your password manager with the new ones. Then delete the working folder, as in **Put the key away**.

**To turn it off again,** set `WALLET_MODE=off` or remove it, and deploy. Passes already in Wallet keep scanning for their rides, because they are the same code as the pass on screen.

**Proxy Logs.** The one-time link's address holds a single-use ticket that works for 60 seconds. If your proxy keeps request logs, the used ticket will be in them and is worthless.

## The Account's Data and Deletion

These four routes do what Privacy and Data does on the website, for the person who's signed in.

- `GET /api/v1/account` answers with `requests`, the newest 20 export and deletion requests, and `deletionBlockers`, what has to be sorted out before the account can be deleted.
- `GET /api/v1/account/export` answers with the same data as the website's download, as plain JSON. The app saves it to a file itself. An account can ask 5 times in a clock hour, counted apart from the website, which has no limit. After that the answer is `too_many_requests` with `retry-after`. If the count can't be checked, the answer is `unavailable` and nothing is exported.
- `POST /api/v1/account/deletion` with `{ "confirmation": "DELETE MY ACCOUNT" }` schedules deletion after the same grace period as on the website. Any other words are `bad_request`, and so is asking again while a request is active. When something blocks deletion, the answer is `not_allowed`, its message says what, and nothing is scheduled.
- `DELETE /api/v1/account/deletion/{id}` cancels a scheduled deletion. Someone else's request, a made-up one and one that's already cancelled or done get the same `not_found` answer.

Each export, scheduled deletion and cancellation writes the same audit row as on the website.

## Reporting a Problem

`POST /api/v1/client-errors` takes `message`, `appVersion` and, when there are any, `stack` and `screen`. The answer is `{ "ok": true }`. The whole body can be 8 KB. `appVersion` has to look like `1.0.0` or `1.0.0 (14)`.

- Signed in, send the bearer token as usual. Not signed in, send `X-BandWagon-Attest-Key` with the registered key's ID. The request isn't signed, so the key only decides whose count it goes on.
- With neither, or with a key that's unknown or revoked, the answer is `not_allowed`. Only a server with the gate off takes those.
- The report goes to GlitchTip and isn't stored in BandWagon. The server removes tokens, email addresses, phone numbers and six digit codes, the same way as for the website's reports. Any run of 32 or more token characters counts as a token, except a UUID and a run of only lowercase letters and underscores, which is how database constraints are named. It can't recognize names or street addresses, so the app must remove those before sending. Nothing says which account or key a report came from.

## Failed Code Deliveries

The app's code request answers before the email or text is sent, so a delivery that fails can't be shown to the person. The server closes that code, so it can't be used, and reports "A sign-in code couldn't be delivered" with the challenge ID and the channel (`app`) only.

## Support Mode

Version 1 ignores the Support Mode cookie, so it can't show another person's information through Support Mode. Paths under `/api/v1/` are also exempt from the Support Mode write block. Every other API write is still blocked during Support Mode, apart from ending Support Mode.

## Before App Sign-In Opens

App sign-in is closed in production today, so none of this is live. All of these must be true before `APP_ATTEST_MODE` is anything but closed in production:

- [ ] The App Attest check is built and proven on a real iPhone. Both halves are built, registering a key and checking each sign-in request, but neither has met a real iPhone.
- [ ] A person has compared the fingerprint in `apps/web/src/lib/app-attest/apple-root.ts` with the Apple App Attestation Root CA on Apple's Private PKI page. Our copy came from two npm packages and not from Apple directly. Do this before setting `enforce`.
- [ ] The readiness check (`npm run release:check-env`) has passed inside the built image with the production settings and `APP_ATTEST_MODE=enforce`.
- [x] There's a cap on wrong codes for each address: 10 in 24 hours through the app.
- [x] App code requests can't use up a person's website sign-in codes.
- [x] There's a cap on how many code requests and wrong tries one registered key can make, and a daily total.
- [ ] The network edge limits how fast one source can call `/api/v1/attest/*` and `/api/v1/auth/*`. The API itself never counts by network address, and one phone can register many keys.
- [ ] Someone gets an alert when the daily total passes half of its cap. The server sends the error report. GlitchTip needs a rule that passes it on.
- [ ] On staging with `enforce`, a script without a real iPhone can't get a code. With `off`, a script can sign in, list phones, export data and remove a phone.
- [ ] A registration with a real iPhone's attestation fits in the 16 KB body limit.
- [x] A lost phone can be signed out from the website, under Settings, Security.
- [x] Failed code deliveries are reported, without the address or the code.
- [x] A test shows that an undelivered code is closed.
- [x] Refused codes take a fixed minimum time to answer.
- [x] Sign-out and its audit row happen in one transaction, with the same lock order as device removal.
- [x] The session and device are cleaned up if something fails after sign-in is committed.
- [x] We've decided whether the app may finish a sign-up started on the website: it can't, but a managed student's first sign-in works.
- [x] Typed errors keep their status (for passkeys).
- [ ] Passkey sign-in and adding a passkey are proven on a real iPhone. The tests use made-up passkeys.
- [x] Unknown v1 paths and wrong methods answer in the v1 shape.
- [x] The Redis limit check has a short timeout and a circuit breaker, and sends one error report for each outage instead of one for each request.
- [x] CI runs the app's route tests with the gate open, on a build labelled staging. The step is in `web-build.yml`, and its first green run on GitHub was Web Build 51931158900, on `bdadb9b`.
- [x] Phones with no live session are hidden or marked in the device list.
- [x] The OpenAPI document is polished before the app builds a client from it: `challengeId` and `{id}` marked as UUIDs, operation IDs and the `retry-after` header.

## Later

- Use the risk metric in Apple's App Attest receipts, which says how many keys one device has made lately. That's the long-term answer to one phone registering many keys.
- Derive the v1 TypeScript types from the schemas.
- Purge removed phones with old sessions.
- Build the OpenAPI document once instead of for each request.
- Show group events to the group's members, once the website records which group an event is for.

## Deploying

Run the database migrations before the new code takes traffic. All of these are safe to run while the old code is still serving:

- **`063`:** every signed-in website request reads what it adds, so all of them fail if the new code runs first.
- **`064`:** the App Attest routes need it.
- **`065`:** asking for a sign-in code and checking one, on the website too, write and read the `channel` it adds. Nobody can sign in with a code if the new code runs first.
- **`066`:** the phone lists, removing a phone, signing out in the app or on the website, turning off a student's sign-in, the data export and the privacy upkeep all use the columns it adds, so they fail if the new code runs first. Signing out on the website is the one to watch: it looks like it worked, because the cookie is cleared, but the session stays valid.

Which compose file you use decides who runs them:

- `docker-compose.coolify.ha.yml` and `docker-compose.coolify.staging.yml` run migrations first.
- `docker-compose.coolify.example.yml` doesn't. Run them yourself before you deploy, as in [Upgrading With the Basic Compose File](COOLIFY.md#upgrading-with-the-basic-compose-file).

## Rolling Back

Code from before migration `066` works with it applied, so leave it in place. That code doesn't clear push tokens when a phone signs out or is removed, so clear them all after you roll back:

```sql
update app_devices set apns_token = null, apns_environment = null, apns_token_updated_at = null, alerts_enabled = false;
```

A phone's alerts stay off until the app registers its token again.

Going back to the Phase 1 code (migration `063` and app sessions, before `064`) is safe with `064` and `065` applied. Leave them in place. That code ignores what they add, and its gate treats `enforce` as closed, so app sign-in stops until you roll forward.

Before you deploy code older than migration `063`:

1. Close the gate (blank `APP_ATTEST_MODE`) so no new app sign-in can happen.
2. Sign out every app session:

   ```sql
   update auth_sessions set revoked_at = now() where client_kind <> 'web' and revoked_at is null;
   ```

3. Remove every phone, so signed-out phones don't stay in device lists after you roll forward again:

   ```sql
   update app_devices set revoked_at = now() where revoked_at is null;
   ```

Older code doesn't check what kind of session it's looking at, so it would accept an app token as a website cookie.

## Running the Route Tests

The route tests are in `apps/web/e2e/api-v1.spec.ts`, and the ride routes have their own in `apps/web/e2e/api-v1-rides.spec.ts`, `api-v1-rides-waitlists.spec.ts`, `api-v1-repeats.spec.ts`, `api-v1-trusted-adults.spec.ts` and `api-v1-whole-ride.spec.ts`. Ride passes have `api-v1-ride-pass.spec.ts` and alerts have `api-v1-alerts.spec.ts` (run one with `npm run test:e2e -- api-v1-trusted-adults`). They run with the gate closed or open, and [App Sign-In Gate: Two Ways to Run](TEST_AUTOMATION.md#app-sign-in-gate-two-ways-to-run) shows both. CI does both too.

With the gate open, on your own computer. The team ID is made up, and the App Attest tests need it on both sides:

```sh
APP_ATTEST_MODE=off APPLE_TEAM_ID=ABCDE12345 IOS_BUNDLE_ID=club.bandwagon.app npm run dev
E2E_EXPECT_APP_GATE=open APPLE_TEAM_ID=ABCDE12345 IOS_BUNDLE_ID=club.bandwagon.app E2E_BASE_URL=http://127.0.0.1:3000 npm run test:e2e -- api-v1
```

With the gate closed:

```sh
APP_ATTEST_MODE= npm run dev
E2E_EXPECT_APP_GATE=closed E2E_BASE_URL=http://127.0.0.1:3000 npm run test:e2e -- api-v1
```

In each pair, leave the server running and start the tests from a second terminal, both in `apps/web`. The tests need the same `DATABASE_URL`, `AUTH_SECRET` and `DATA_ENCRYPTION_KEY` as the server.
