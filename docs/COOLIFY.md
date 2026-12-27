# Coolify Deployment Guide

## Recommended Production Shape

- Application container
- PostgreSQL + PostGIS
- Redis-compatible service for queues, rate limits, ephemeral tokens, and job coordination
- Coolify-managed HTTPS/reverse proxy
- Persistent database volumes and encrypted backups

## Setup

1. Create a GitHub repository from the project.
2. In Coolify, create a new application/service linked to the repository.
3. Add PostgreSQL/PostGIS and Redis services.
4. Copy `.env.example` values into Coolify Environment Variables. Never commit `.env`.
5. Generate strong `AUTH_SECRET` and `DATA_ENCRYPTION_KEY` values.
6. Configure SMTP, Twilio, Google Maps, Google Calendar OAuth, and Microsoft Graph OAuth as needed.
7. Set `APP_URL` to the final HTTPS public URL before configuring OAuth redirect URIs.
8. Deploy. This is for a new site. To upgrade a running one, follow [Upgrading With the Basic Compose File](#upgrading-with-the-basic-compose-file) instead.
9. Run database migrations. `docker-compose.coolify.ha.yml` and `docker-compose.coolify.staging.yml` have already done this in step 8. `docker-compose.coolify.example.yml` hasn't, so run `npm run db:migrate` before anyone uses the site.
10. Bootstrap the first Platform Admin through a documented one-time CLI/bootstrap action.
11. Confirm the Configuration Health screen is green before inviting organizations.

## Upgrading With the Basic Compose File

`docker-compose.coolify.example.yml` doesn't run migrations, so the order matters. If the new code runs first, website sign-in can fail. See [Deploying](API-V1.md#deploying) for which migrations need this.

1. Leave the old version running.
2. Get the new code on a computer that can reach the site's database, and run `npm ci` in `apps/web`.
3. In `apps/web`, run `npm run db:migrate` with `DATABASE_URL` set to the site's database.
4. Run `npm run db:verify` the same way, and stop here if it fails.
5. Deploy the new version in Coolify.

## Coolify Notes

- Mark secret environment variables as secret/sensitive where supported.
- Do not expose PostgreSQL or Redis publicly.
- Use Coolify health checks against `/api/health/live` and `/api/health/ready`.
- For multiple web/worker instances, see [operations/HIGH-AVAILABILITY.md](operations/HIGH-AVAILABILITY.md).
- Back up persistent PostgreSQL volumes and test restoration.
- Restrict preview/development deployments from using production Twilio/SMTP credentials.

## Optional Public Links and Domain Settings

| Variable | Example | Notes |
|---|---|---|
| `NEXT_PUBLIC_HELP_DESK_URL` | `https://help.bandwagon.club` | Help desk portal (FreeScout). Support links use it and keep email as a fallback. Build-time value: mark it as a build variable. |
| `NEXT_PUBLIC_STATUS_PAGE_URL` | your Uptime Kuma status page | Shown on `/status` when set. `/status` always shows a live readiness check. Build-time value. (`NEXT_PUBLIC_STATUS_URL` is still read as a fallback.) |
| `NEXT_PUBLIC_ENVIRONMENT` | `production` or `staging` | `staging` shows a red banner and forces the messaging sandbox on. Build-time and runtime. |
| `NEXT_PUBLIC_UMAMI_WEBSITE_ID` | Umami website ID | Turns on Umami analytics. Blank means no script. Build-time value: mark it as a build variable. See [operations/ANALYTICS.md](operations/ANALYTICS.md). |
| `NEXT_PUBLIC_UMAMI_SRC` | `https://stats.harrisonward.net/script.js` | Only set if the Umami script lives somewhere else. Build-time value. |
| `GLITCHTIP_DSN` | from GlitchTip project settings | Turns on GlitchTip error tracking. Blank means off. Set on every role, as a secret, never in git. See [operations/ERROR-MONITORING.md](operations/ERROR-MONITORING.md). |
| `GLITCHTIP_ENVIRONMENT` | `production` or `staging` | Environment tag on every event. |
| `UPKEEP_TOKEN` | 32+ random characters | Unlocks the Bills and Renewals check at `/api/health/upkeep`. Blank or shorter than 24 means the route stays a 404. Secret. Use a different value on staging. |
| `GITHUB_STATUS_TOKEN` | fine-grained GitHub token | Read-only: this repo only, Actions: Read, Contents: Read, 1 year expiry. Lets the check see whether GitHub actually ran the last build. Blank means that part is off. Secret. |
| `GITHUB_REPO` | `harrisonwardtechnology/BandWagon` | Repo the build check reads. |
| `GITHUB_BRANCH` | `main` | Branch the build check reads. |
| `WATCH_DOMAINS` | `flomogo.app` | Extra domains whose renewal date the check watches, comma separated. The `APP_URL` domain is always watched. |
| `APPLE_TEAM_ID` | 10 letters and numbers | Apple Developer Team ID for the iPhone app. With `IOS_BUNDLE_ID`, turns on `/.well-known/apple-app-site-association` so passkeys work in the app. Blank means the file answers 404. Never in git. See [mobile/SETUP-GUIDE.md](mobile/SETUP-GUIDE.md). |
| `IOS_BUNDLE_ID` | `club.bandwagon.app` | Bundle ID of the iPhone app. |
| `APNS_MODE` | blank | Exactly `on` sends alerts to iPhones, straight to Apple. Blank means off. Needs `APNS_KEY_ID`, `APNS_PRIVATE_KEY`, `APPLE_TEAM_ID` and `IOS_BUNDLE_ID`. Set it on every role. See [Before Apple Push Is Turned On](API-V1.md#before-apple-push-is-turned-on). |
| `APNS_KEY_ID` | 10 capital letters and numbers | The Key ID of the Apple push key. Run time only: turn off the option that makes it available at build time. Never in git. |
| `APNS_PRIVATE_KEY` | the text of the `.p8` file | The Apple push key. Secret: set it in Coolify, never in git, and never paste it into a chat or an issue. Run time only: turn off the option that makes it available at build time, because a build can print it or keep it in the image. Set its value type to Multiline; one line with `\n` for each break also works. |
| `WALLET_MODE` | blank | Exactly `on` lets riders add a pass to Apple Wallet. Blank means off. Needs the next four and `APPLE_TEAM_ID`. Set it on every role. See [Before Wallet Passes Are Turned On](API-V1.md#before-wallet-passes-are-turned-on). |
| `WALLET_PASS_TYPE_ID` | starts with `pass.` | The Pass Type ID registered with Apple. |
| `WALLET_PASS_CERT` | PEM text | That Pass Type ID's certificate. Lasts about a year. Set its value type to Multiline; one line with `\n` for each break also works. |
| `WALLET_PASS_KEY` | PEM text | The certificate's private key. Secret: set it in Coolify, never in git, a chat, an issue or a screenshot. Run time only: turn off the option that makes it available at build time. Multiline, or `\n` for each break. |
| `WALLET_WWDR_CERT` | PEM text | Apple's Worldwide Developer Relations certificate that issued yours. Multiline, or `\n` for each break. |
| `WALLET_SIGNATURE_DIGEST` | blank | Blank means `sha256`. `sha1` is the one thing to try if an iPhone won't add a pass. Anything else keeps Wallet passes off. |
| `APP_ATTEST_MODE` | blank | Blank (or anything unrecognized) keeps app sign-in closed. `enforce` opens app sign-in to registered copies of the app and needs `APPLE_TEAM_ID` and `IOS_BUNDLE_ID`; without them sign-in stays closed and the readiness check fails. Don't set it in production until everything in [Before App Sign-In Opens](API-V1.md#before-app-sign-in-opens) is done. Type the value exactly: the readiness check fails on `Enforce` or a stray space. `off` is for local, test and staging only, and the readiness check refuses it in production. |
| `APP_SIGNIN_DAILY_CAP` | blank | How many sign-in codes the iPhone app can ask for in a day, across everyone. Blank means 2000, and `0` stops them. The day starts at midnight UTC. Counting needs `REDIS_URL`, so `enforce` without Redis keeps app sign-in unavailable and fails the readiness check. The website has its own limits. |
| `MESSAGING_SANDBOX` | `false` | `true` sends SMS and email only to `SANDBOX_ALLOWED_PHONES` and `SANDBOX_ALLOWED_EMAILS`. Never true in production; the readiness check fails if it is. |
| `PLATFORM_HOSTNAMES` | `bandwagon.club,www.bandwagon.club` | Product-site hostnames, primary first. |
| `TENANT_BASE_DOMAIN` | `bandwagon.club` | Parent domain for new tenant hostnames. |

For a staging copy, see [operations/STAGING.md](operations/STAGING.md). To move domains, see [operations/CHANGING-TENANT-DOMAIN.md](operations/CHANGING-TENANT-DOMAIN.md).

## Health Endpoints

- `/api/health/live` - process is running.
- `/api/health/ready` - database, encryption key, and (if `HEALTH_REQUIRE_REDIS=true`) Redis are available. Reports the instance's `APP_ROLE`.
- `/api/health/deep` - integrations, scheduled jobs, workers and the job queue; 503 when anything has failed.
- `/api/health/upkeep` - Bills and Renewals check: domain renewal dates and whether GitHub actually ran the last build. 503 when something is red. A plain 404 unless the request carries `Authorization: Bearer <UPKEEP_TOKEN>`. See [operations/UPTIME-KUMA-PLAYBOOK.md](operations/UPTIME-KUMA-PLAYBOOK.md#bills-and-renewals-check).
- `/admin/config-health` - authenticated Platform Admin page showing status only, never secret values.

Example safe health display:

- Database: Connected
- Queue: Connected
- SMTP: Configured
- Twilio: Configured
- Google Calendar: Enabled
- Microsoft Calendar: Enabled
- Google Maps: Configured
- Encryption: Configured
- Background Jobs: Healthy
- Last Calendar Reconciliation: 7 minutes ago

## Automated Organization Domains

BandWagon custom domains are verified by DNS TXT before routing is changed. For initial deployment, use `CUSTOM_DOMAIN_AUTOMATION=manual`.

When API automation is enabled, BandWagon may call Coolify's application update API to append a verified HTTPS hostname to the application's domain list. Never automatically force through a Coolify domain conflict. Treat `COOLIFY_API_TOKEN` as an infrastructure-level secret and keep it out of GitHub and application logs.

See `CUSTOM-DOMAINS.md` for the complete verification and activation lifecycle.
