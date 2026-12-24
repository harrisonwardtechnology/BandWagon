# BandWagon Developer Handbook

> Hop on the BandWagon. Community-powered rides for families, schools, teams and local groups.

| | |
| --- | --- |
| **Status** | v1.0.0 release candidate, live |
| **Domains** | bandwagon.club (platform), flomogo.app (first community), demo.bandwagon.club, status.bandwagon.club |
| **Repo** | harrisonwardtechnology/BandWagon (**public**, HWTech org) |
| **Baseline** | v2 |
| **Feel** | Upbeat, Community, Easy |
| **Shared Rules** | HWTech App Development Standards |

---

## What It Is

BandWagon helps families in the same band, team or club share rides to events without handing every address and phone number to the whole group. A parent picks an event, a kid and a direction and asks for a ride. Drivers see a general area like "near the high school," offer seats, and the parent picks one. Only then does the exact address go to that one driver.

It's a multi-community platform. Each group gets its own private community with its own members, events, rules and look. **FloMoGo**, for the Flower Mound band community, is the first.

## Who It's For

- **Parents and guardians** asking for rides and approving their students' requests
- **Drivers** who opt in per community and meet that community's rules
- **Students** with their own sign-in when a guardian allows it
- **Community admins** who approve members, set rules, manage events and see reports
- **The platform owner** (Harrison), who reviews every new community before it goes live

## Product Principles

1. **Privacy by default.** Phone and email stay hidden from other members. Addresses show only to the accepted driver.
2. **People decide, the app coordinates.** BandWagon isn't a taxi, doesn't certify drivers and never tracks cars.
3. **Free for organizations and families.** Money comes from donations and sponsors only.
4. **Tenant isolation is sacred.** Every data path is tested across organizations.
5. **No live GPS tracking, public ratings or hidden contact sharing** without an explicit product and privacy decision.
6. **The demo is fake on purpose.** It never calls production, sends real notices or makes real rides.

## Tech Stack

| Layer | Choice |
| --- | --- |
| **App** | Next.js 15, React 19, TypeScript (`apps/web`) |
| **Data** | PostgreSQL 17 with PostGIS, Redis |
| **Files** | Private S3-compatible storage |
| **Sign-In** | One-time codes by email or text, passkeys (SimpleWebAuthn) |
| **Maps** | Google Routes for RouteAssist |
| **Calendars** | Google and Microsoft calendar sync |
| **Messaging** | Twilio SMS and RCS (one transactional sender under HWTech), SMTP, Web Push |
| **Email Domain** | Microsoft 365 shared mailboxes, DMARC reject, BIMI |
| **Payments** | Stripe donations |
| **Custom Domains** | DoDomain, so communities connect their own domain |
| **AI** | LiteLLM gateway, default routing |
| **Ops** | Docker, Coolify (standard, staging and HA compose files), GitHub Actions, synthetic monitoring |

## Architecture

```
Members' phones ──▶ Cloudflare ──▶ Next.js web (one or more instances)
                                        │
             ┌──────────────┬───────────┼────────────┬──────────────┐
         Postgres +      Redis      S3 storage   Twilio, SMTP,   Google / Microsoft
           PostGIS                                Web Push         calendars, Routes
```

- **Multi-tenant SaaS:** organizations are tenants. A household can join several communities without setting up twice.
- **HA plan:** split the web and the worker and notification roles, run several instances, then a second server (`docker-compose.coolify.ha.yml`).
- **Demo site:** `demo/` is a static, fake-data walkthrough deployed on its own and synced with `npm run demo:sync` every release.

## Code Layout

```
apps/web/          Next.js app, API routes, migrations, tests, Playwright e2e
demo/              fake-data product walkthrough
docs/              product, operations, security, deployment and user guides (index: docs/README.md)
config/            environment schema and shared configuration references
.github/workflows/ CI and production synthetic monitoring
```

## Run It Locally

```bash
cd apps/web
npm ci
npm run dev            # http://localhost:3000, needs Postgres/PostGIS and Redis
```

## Tests and Quality Gates

Run the same gates CI runs before proposing a change:

```bash
cd apps/web
npm run db:migrate
npm run db:verify
npm test
npm run typecheck
npm run build
```

- `tests/theme-tokens.test.ts` fails the build on an old fixed gray, white card or navy block. Use the tokens.
- New data access paths need authorization and cross-organization tests.

## Branches, Releases and Deploy

- Branch and PR into `main`. Harrison reviews.
- Every change people see gets a plain entry in `apps/web/src/lib/whats-new.ts` and a technical entry in `CHANGELOG.md`.
- Then `npm run demo:sync`, and update the demo walkthrough if people would see the change. The demo updates every time the site does.
- Deploy on Coolify. See `docs/COOLIFY.md` and `docs/GITHUB-DEPLOY.md`.

## Integrations and Services

- **Twilio:** one RCS and SMS sender for all users, transactional only. Consent rules in `docs/SMS-CONSENT-AND-TEXTS.md`.
- **Calendars:** organizers add events or sync from Google or Microsoft.
- **RouteAssist:** points drivers to open requests near a trip they're already making.
- **Pickup check:** a QR or four-digit code both sides confirm on ride day.
- **Waitlists, trusted household members, event proposals and a feature request form.**

## Data, Privacy and Retention

- Addresses are shown as a general area until a ride is confirmed. See `docs/LOCATION-PRIVACY.md`.
- Phone numbers and email still work for sign-in and alerts while hidden from members.
- Messaging abuse controls in `docs/MESSAGING-ABUSE-CONTROLS.md`.
- Rides are kept on record as complete, cancelled or no show.

## Security Notes

- **Public repo.** Never real rider, driver, household, address, phone, email, calendar or message data in code, tests, screenshots or issues.
- Security issues go to the private reporting channel (`SECURITY.md`), never a public issue.
- Tenant isolation and privacy filtering on every API change.
- `docs/SECURITY-DEPLOYMENT.md` covers headers, secrets and the deployment checklist.

## Monitoring and Ops

- Status page at status.bandwagon.club (Uptime Kuma)
- GlitchTip for errors. Umami on for everyone, no opt-in.
- Synthetic monitoring workflow against production
- Launch checklist: `docs/operations/V1-LAUNCH-CHECKLIST.md`

## Design and Voice

The full look is in the **BandWagon Design System**. In short: the **Route To The Show** mark (a dotted route from a gold start to a gold note on navy), brand navy and gold that never change, a system font, Lucide icons, and one token file (`apps/web/src/app/globals.css`). Main buttons are navy in light mode and flip to gold in dark. Communities can add their own logo and one button color.

| Where | Example |
| --- | --- |
| **Driver Steps** | On My Way, I Have Arrived, Picked Up, Complete Ride |
| **Tagline** | Hop on the BandWagon. |
| **Promise** | Connect families. Save time. Build community. |

## House Rules for Contributors

- Pages never hard-code neutral colors. Use `var(--surface)`, `var(--text)`, `var(--line)` and friends.
- The pickup check card stays the same color in light and dark on purpose.
- The wordmark is one text run (`Band` navy, `Wagon` gold) so it never splits.
- When the logo changes, update Google, Twilio RCS, Uptime Kuma, Coolify, Azure, DoDomain and purge Cloudflare (`docs/BRANDING.md`).

## Gaps Against the Standards

| Item | Note |
| --- | --- |
| **Sign-in order** | Email and text codes are the main way in, with passkeys optional. The standard is passkeys first, codes last. Worth a product decision. |
| **App-Baselines style guide** | Out of date. It proposes purple `#7C3AED`. The real brand is navy `#071A33` and gold `#F5A800`. The design system follows the app. |
| **Native iOS app** | On the post-launch roadmap, not now |

## Where to Read More

`README.md`, `docs/README.md`, `docs/BRANDING.md`, `docs/SAAS-TENANTS.md`, `docs/RIDE-WORKFLOW.md`, `docs/LOCATION-PRIVACY.md`, `docs/SECURITY-DEPLOYMENT.md`, `docs/COOLIFY.md`, `docs/ROADMAP-TO-V1.md`, `CONTRIBUTING.md`, `SECURITY.md`.

**The Pack:** [Design System](https://claude.ai/artifact/FutMFDs6yLrVUneu9o5ZYu) for colors, type, components and logos. [HWTech App Development Standards](https://claude.ai/artifact/9gWUN7wjMuTybFLtsTENMv) for the shared house rules. [HWTech Style Guide](https://claude.ai/artifact/LjSUQGcrLZ7fJFGyZEXYeA) for the HWTech brand itself.
