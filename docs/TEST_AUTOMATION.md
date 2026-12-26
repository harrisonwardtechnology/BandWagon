# BandWagon test automation

## Pull requests and main

`Web Build` applies every migration twice, verifies the schema, runs unit and type checks, builds the production server, and then runs:

- A Playwright role workflow: organizer-created event, parent request, driver offer, parent acceptance, and driver completion.
- An authorization assertion proving a regular member cannot create organizer events.
- Cron and deep-health smoke checks.
- A 300-request load smoke.

It then builds the app again, labelled staging, and runs the iPhone app's route specs (`api-v1*.spec.ts`) a second time with the app sign-in gate open. See [App Sign-In Gate: Two Ways to Run](#app-sign-in-gate-two-ways-to-run).

Failed Playwright runs retain traces, screenshots, and an HTML report for 14 days.

## Production synthetic

Set the GitHub repository variable `PRODUCTION_URL` to the public application origin. `Production Synthetic` then checks live, ready, and deep health hourly without signing in, changing data, or sending messages.

Until `PRODUCTION_URL` is set, the hourly run finishes green with a "Synthetic check skipped" notice instead of failing. Once it is set, a failed health check fails the run as before.

For an object-storage read/write/delete canary, add this Coolify scheduled task to the existing web container:

```sh
SYNTHETIC_S3_CANARY=true npm run ops:synthetic
```

The canary always attempts to delete its randomly named test object. It does not print credentials or secret values.

Calendar synchronization can be scheduled in Coolify without fragile inline JavaScript:

```sh
npm run cron:google-calendar-sync
npm run cron:microsoft-calendar-sync
```

## Local end-to-end run

Run the migrated application and database, then use:

```sh
E2E_BASE_URL=http://127.0.0.1:3000 npm run test:e2e
```

The test requires the same `DATABASE_URL`, `DATABASE_SSL`, and `AUTH_SECRET` used by the running application. Never point mutation tests at production.

## App Sign-In Gate: Two Ways to Run

The iPhone app's sign-in routes sit behind a gate (`src/lib/app-integrity.ts`) that stays closed unless someone opens it. `e2e/api-v1.spec.ts` can test it both ways, and CI does. `E2E_EXPECT_APP_GATE` tells the tests which answer to expect. It doesn't open or close anything.

- **Closed (the default, and CI's first run).** Both code routes must answer 503 with "BandWagon for iPhone isn't available yet." and leave sign-in codes untouched. This run is a build with no label, which counts as production, where `APP_ATTEST_MODE=off` can't open the gate, so it proves production stays closed.
- **Open (CI's second run, and your own computer).** Start the server with the gate off, then run the tests with `E2E_EXPECT_APP_GATE=open`. The server also has to count as a test deployment: `npm run dev` does, and a built one does when it's labelled `NEXT_PUBLIC_ENVIRONMENT=staging`. Both need the same made-up `APPLE_TEAM_ID` and `IOS_BUNDLE_ID`, because without an app ID the server refuses every key and the refusal test is skipped. This covers asking for a code, signing in, and the answers for codes that don't work.

```sh
# First terminal
APP_ATTEST_MODE=off APPLE_TEAM_ID=ABCDE12345 IOS_BUNDLE_ID=club.bandwagon.app npm run dev
# Second terminal
E2E_EXPECT_APP_GATE=open APPLE_TEAM_ID=ABCDE12345 IOS_BUNDLE_ID=club.bandwagon.app E2E_BASE_URL=http://127.0.0.1:3000 npm run test:e2e -- api-v1
```

The open tests need the same `DATA_ENCRYPTION_KEY` as the server.

CI's open run is two steps in `web-build.yml`: "Staging build for the open app gate" and "App route tests with the gate open". The label is set for both, because the gate reads it when the server runs and other code has it built in. The run takes every spec whose name starts with `api-v1`. Those only make requests, so a spec that opens a browser needs another name, and `tests/ci-workflows.test.ts` fails when one doesn't follow that. Every value in the two steps is made up, and none is a secret.

`e2e/api-v1-whole-ride.spec.ts` takes one ride from asking to Complete through public routes only: all in the app, with the driver on the website, and with the family on the website. Someone from another community is refused at every step. It passes with the gate open or closed.

The check on signed requests (`APP_ATTEST_MODE=enforce`) has no run of its own. `tests/app-integrity.test.ts` covers its rules, and `e2e/api-v1.spec.ts` runs it against the real database and Redis in both ways above. It does that by calling the server's code inside the test process, not over HTTP, so no test sends a signed request to a running server with the gate set to `enforce`.

## Still external

Twilio and calendar-provider approval cannot be simulated by BandWagon. Keep their sandbox/provider checks separate. A restore drill remains available through `npm run ops:verify-backup-restore` and should run monthly against an isolated restore database.

## Static SQL Check

`npm run db:check-sql` prepares every fixed SQL string in `apps/web/src` against a migrated database. Nothing is executed. It fails on a missing table or column, or on SQL that Postgres rejects. Queries built with `${...}` are skipped and counted. CI runs it right after `db:verify`. Run it locally after any change to a query or a migration:

```bash
DATABASE_URL=postgresql://... DATABASE_SSL=false npm run db:check-sql
```

