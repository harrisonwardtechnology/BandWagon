# BandWagon API Version 1

The API under `/api/v1` is what BandWagon for iPhone talks to. The exact shape of every request and answer is at `/api/v1/openapi.json`, an OpenAPI 3.1 document anyone can read without signing in. It's built from `apps/web/src/lib/api-v1/schemas.ts` and holds shapes only.

## Who It's For

This API is for BandWagon's own iPhone app and the people who build it.

It isn't ready for other things yet:

- It isn't a public or partner API. There are no API keys, and there's no promise of support for outside apps.
- The iPhone app can't sign anyone in on the production site yet. See [The App Integrity Gate](#the-app-integrity-gate).
- It doesn't offer sign-up. People create their account on the website.
- It only reads a family's rides. You can't ask for, offer or change a ride through it.
- The fields inside the dashboard answer aren't fixed yet, so don't count on them staying the same.

## How Sign-In Works

1. Send an email address or mobile number to `POST /api/v1/auth/code/request`. The answer holds a `challengeId`, whether or not the address has an account.
2. Send the `challengeId`, the code and the phone's name to `POST /api/v1/auth/code/verify`. The answer holds a `token`, when it expires and who signed in. This is the only time the token is sent.
3. Send `Authorization: Bearer <token>` with every other request.

A code lasts 10 minutes. A sign-in also ends when it expires, after a long stretch of not being used, when the phone is removed, or when the account can no longer sign in (like a student whose guardian ends consent).

### App Sessions and Website Sessions

The two are kept apart. An app token is refused as a website cookie, and a website session is refused as an app token. `/api/v1` never reads a cookie. Signing out on the website leaves phones signed in, and signing out on a phone leaves the website signed in.

### The App Integrity Gate

Both code routes check this gate before they do anything else. It has two modes:

- **Closed (the default).** Both code routes answer `unavailable` with "BandWagon for iPhone isn't available yet."
- **Off.** `APP_ATTEST_MODE=off` opens the gate for local development, tests and staging. It has no effect in production.

App sign-in stays closed in production until Apple's App Attest check ships.

## The Community Header

Routes about one community need `X-BandWagon-Organization` set to that community's ID. Get the IDs from `GET /api/v1/session`.

- A missing or badly formed header is `bad_request`.
- A community the person isn't in, one that's made up and one that isn't active all get the same `not_allowed` answer. The API never says which it was.

## Sending Requests

Send JSON, no larger than 16 KB. The sign-in routes refuse fields they don't know.

## Problems

Every problem the API answers has one shape:

```json
{ "error": { "code": "not_allowed", "message": "You don't have access to that community." } }
```

The app should decide what to do from `code`. `message` is written for people.

| Code | Status | What It Means |
| --- | --- | --- |
| `bad_request` | 400 | Something sent was missing or wrong |
| `not_signed_in` | 401 | No working sign-in, so sign in again |
| `not_allowed` | 403 | No access to that community |
| `not_found` | 404 | There's no such thing on this account |
| `too_many_requests` | 429 | Slow down. `retry-after` says how many seconds to wait |
| `unavailable` | 503 | This isn't open right now |
| `server_problem` | 500 | Something failed on our side |

A path that doesn't exist, or a method a path doesn't offer, is answered by the web server and doesn't use this shape.

No answer may be cached. Each one carries `cache-control: no-store, private` and `x-robots-tag: noindex, nofollow`.

## Limits

- **Signed-in requests:** 120 a minute for each account, shared by all of that account's phones. Limits are never counted by network address. If Redis is down, requests are let through and the failure is reported.
- **Sign-in codes:** 5 codes in 15 minutes for one email address or mobile number.

## Routes

| Method | Path | Sign-In Needed | Community Header Needed | What It Does |
| --- | --- | --- | --- | --- |
| POST | `/api/v1/auth/code/request` | No | No | Sends a sign-in code |
| POST | `/api/v1/auth/code/verify` | No | No | Trades a code for an app session |
| GET | `/api/v1/session` | Yes | No | Who's signed in, their household and communities |
| DELETE | `/api/v1/session` | Yes | No | Signs this phone out |
| GET | `/api/v1/devices` | Yes | No | Lists the phones signed in to the account |
| DELETE | `/api/v1/devices/{id}` | Yes | No | Removes a phone and signs it out |
| GET | `/api/v1/dashboard` | Yes | Yes | A family's rides in one community |
| GET | `/api/v1/ping` | Yes | Yes | Checks a sign-in and a community |
| GET | `/api/v1/openapi.json` | No | No | The OpenAPI document |

## Phones on an Account

`GET /api/v1/devices` lists the account's phones, newest first, with each one's name, platform, app version, when it was added and when it was last seen. `current` marks the phone that's asking.

`DELETE /api/v1/devices/{id}` removes a phone, which signs that phone out. It can be the phone that's asking. Someone else's phone and one that doesn't exist get the same `not_found` answer.

Signing out with `DELETE /api/v1/session` also takes the phone off the list.

## Support Mode

Version 1 ignores the Support Mode cookie, so it can't show another person's information through Support Mode. Paths under `/api/v1/` are also exempt from the Support Mode write block. Every other API write is still blocked during Support Mode.

## Rolling Back

Before you deploy code older than migration `063`, sign out every app session:

```sql
update auth_sessions set revoked_at = now() where client_kind <> 'web' and revoked_at is null;
```

Older code doesn't check what kind of session it's looking at, so it would accept an app token as a website cookie.

## Running the Route Tests

The route tests are in `apps/web/e2e/api-v1.spec.ts`. They run with the gate closed or open, and [App Sign-In Gate: Two Ways to Run](TEST_AUTOMATION.md#app-sign-in-gate-two-ways-to-run) shows both.
