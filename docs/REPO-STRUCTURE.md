# Repository Structure

How the BandWagon repository is laid out and where to look for things. Counts are approximate and drift as the project grows; the layout does not.

```text
BandWagon/
├── apps/web/                         # The production Next.js application
│   ├── src/
│   │   ├── app/                      # Routes (App Router)
│   │   │   ├── api/                  # ~95 API route handlers
│   │   │   ├── app/                  # Signed-in member pages (rides, household, driver, safety, settings)
│   │   │   ├── admin/                # Organization and platform admin pages
│   │   │   ├── legal/ privacy/ terms/ cookies/ messaging/ sms-opt-in/   # Public policy pages
│   │   │   ├── help/ support/ security/ status/ whats-new/ impact/       # Public info pages
│   │   │   ├── login/ start/ invite/ household-invite/                   # Entry and onboarding
│   │   │   ├── layout.tsx, error.tsx, not-found.tsx, global-error.tsx   # Shell and boundaries
│   │   │   ├── robots.ts, sitemap.ts, opengraph-image.tsx, twitter-image.tsx
│   │   │   └── OfflineStatus.tsx, PwaRegister.tsx, ProductHome.tsx
│   │   ├── components/               # Shared React components (nav, brand, forms, consent, Turnstile)
│   │   ├── lib/                      # ~130 server-side modules: all business logic lives here
│   │   ├── middleware.ts             # Support Mode read-only guard
│   │   └── instrumentation*.ts       # Error reporting hooks
│   ├── database/migrations/          # ~62 numbered SQL migrations (001_init.sql onward)
│   ├── tests/                        # Unit tests (node --test, pure policy modules)
│   ├── e2e/                          # Playwright end-to-end specs
│   ├── scripts/                      # Operational scripts (see table below)
│   ├── public/                       # Static assets, PWA manifest, service worker, icons
│   ├── .env.example                  # Every environment variable, grouped and explained
│   ├── Dockerfile                    # Production image (standalone Next.js output)
│   ├── docker-compose.dev.yml        # Local PostgreSQL/PostGIS and Redis
│   └── package.json                  # Scripts: dev, build, test, typecheck, db:*, release:*, ops:*
│
├── demo/                             # Static fake-data walkthrough, deployed separately
│   ├── index.html, app.js, styles.css, sw.js, manifest.webmanifest
│   ├── whats-new.json                # Synced from the app by scripts/sync-demo.mjs
│   ├── nginx.conf, Dockerfile
│   └── README.md
│
├── docs/                             # All documentation (start at docs/README.md)
│   ├── *.md                          # User, organization, driver, and feature guides
│   ├── operations/                   # Deploy, monitoring, backups, staging, HA, key rotation
│   ├── architecture/                 # Design notes (AI gateway)
│   ├── releases/                     # Release notes, 0.11 through 1.0.0-rc1
│   ├── business/                     # Competitor analysis, insurance and legal brief
│   ├── notes/                        # Working notes and models
│   ├── assets/                       # Social preview image, screenshots
│   └── archive/                      # Superseded publish and migration instructions
│
├── config/                           # Reference configuration (not loaded by the app)
│   ├── config-hierarchy.md           # Secrets vs platform vs organization settings
│   ├── env.schema.example.ts         # Example environment schema
│   ├── coolify-domain-sync.example.ts, domain-verification.example.ts
│   ├── litellm-bandwagon.yaml        # AI gateway routing example
│   └── uptime-kuma-bandwagon-status.css
│
├── .github/
│   ├── workflows/
│   │   ├── web-build.yml             # CI: migrate, verify schema, test, typecheck, build, e2e, smoke
│   │   ├── production-synthetic.yml  # Hourly live/ready/deep health checks against production
│   │   └── deploy-demo.yml           # Publishes the demo site
│   └── dependabot.yml
│
├── docker-compose.coolify.example.yml   # Single-node Coolify reference
├── docker-compose.coolify.ha.yml        # High-availability variant
├── docker-compose.coolify.staging.yml   # Staging variant
├── README.md, CHANGELOG.md, CONTRIBUTING.md, SECURITY.md
```

## Where things live

| Looking for | Go to |
| --- | --- |
| A page a user sees | `apps/web/src/app/**/page.tsx` |
| An API endpoint | `apps/web/src/app/api/**/route.ts` |
| Business rules (rides, matching, auth, privacy, notifications) | `apps/web/src/lib/` |
| Pure policy helpers that are unit tested | `apps/web/src/lib/*-policy.ts` and `apps/web/tests/` |
| Database schema | `apps/web/database/migrations/` (append a new numbered file, never edit an applied one) |
| Scheduled jobs | `apps/web/src/app/api/cron/*/route.ts`, each guarded by a bearer secret |
| Webhooks (Twilio, Stripe, DoDomain) | `apps/web/src/app/api/webhooks/` |
| Environment variables | `apps/web/.env.example` and `apps/web/src/lib/env.ts` |
| Deploy instructions | `docs/COOLIFY.md`, `docs/GITHUB-DEPLOY.md`, `docs/operations/` |
| Launch gates and evidence | `docs/operations/V1-LAUNCH-CHECKLIST.md` |

## Scripts in `apps/web/scripts/`

| Script | npm alias | Purpose |
| --- | --- | --- |
| `migrate.mjs` | `db:migrate` | Apply pending migrations under an advisory lock |
| `verify-schema.mjs` | `db:verify` | Confirm the schema matches expectations |
| `check-static-sql.mjs` | | Lint SQL in source for unsafe patterns |
| `check-production-readiness.mjs` | `release:check-env`, `release:check-env:flomogo` | Verify required env vars without printing values |
| `production-smoke.mjs` | `release:smoke` | Post-deploy smoke test |
| `load-smoke.mjs` | `perf:smoke` | Small load test with p95 and error-rate limits |
| `synthetic-operations.mjs` | `ops:synthetic` | Synthetic checks of integrations |
| `run-calendar-cron.mjs` | `cron:google-calendar-sync`, `cron:microsoft-calendar-sync` | Run a calendar sync outside the HTTP cron route |
| `rotate-data-key.mjs` | `security:rotate-data-key` | Re-encrypt data under a new key |
| `verify-backup-restore.sh` | `ops:verify-backup-restore` | Restore a backup into an isolated database and check it |
| `move-tenant-domain.mjs` | | Move an organization to a new custom domain |
| `sync-demo.mjs` | | Copy what's-new content into the demo |

## Conventions

- `apps/web` is the only deployable application. The repository root has no `package.json` on purpose.
- The demo never calls production APIs, uses credentials, sends messages, or creates real rides.
- Secrets live in the deployment environment only. `.env.example` holds names and placeholders, never values.
- Migrations are forward-only and numbered. CI applies them twice to prove they are repeatable.
- Dense single-line formatting in some `src/lib` files is historical; new code should be formatted normally.
