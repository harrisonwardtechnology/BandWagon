# BandWagon Docs

Every guide in one place. Last full refresh: 2026-09-29.

## Using BandWagon

| Guide | For |
| --- | --- |
| [Developer Handbook](developer-handbook.md) | For developers: principles, stack, architecture, how to run, test and ship, security, design, and gaps against the HWTech standards |
| [User Guide](USER-GUIDE.md) | Everyone: the basics |
| [Parent And Student Guide](PARENT-STUDENT-GUIDE.md) | Families |
| [Driver Guide](DRIVER-GUIDE.md) | Drivers |
| [Accounts And Households](ACCOUNTS-HOUSEHOLDS.md) | Households, managed students, guardians |
| [Household Delegates](HOUSEHOLD-DELEGATES.md) | Trusted household members acting for a family |
| [Ride Workflow](RIDE-WORKFLOW.md) | How a ride goes from request to done |
| [Ride Passes](RIDE-PASSES.md) | Checking riders in with a QR pass or printed badge |
| [Waitlists](WAITLISTS.md) | Waiting for a seat and getting offered one |
| [Events](EVENTS.md) | Events and calendar sync |
| [Event Proposals](EVENT-PROPOSALS.md) | Members suggesting events for admin approval |
| [Passkeys](PASSKEYS.md) | Signing in without a password |
| [SMS Consent And Texts](SMS-CONSENT-AND-TEXTS.md) | Ride text opt-in, welcome text, STOP/HELP, RCS |
| [Feature Requests](FEATURE-REQUESTS.md) | Suggesting and voting on ideas |
| [Location Privacy](LOCATION-PRIVACY.md) | What location data is kept and for how long |
| [PWA Install](PWA-INSTALL.md) | Adding BandWagon to a phone home screen |

## Running A Community

| Guide | For |
| --- | --- |
| [Community Setup Guide](COMMUNITY-SETUP-GUIDE.md) | Non-technical organizers |
| [Organization Onboarding](ORGANIZATION-ONBOARDING.md) | Requesting and approving a new community |
| [Organization Setup](ORGANIZATION-SETUP.md) | Admin settings after approval |
| [Organization Review Guide](ORGANIZATION-REVIEW-GUIDE.md) | Boards, schools and insurers reviewing BandWagon |
| [Branding](BRANDING.md) | Logo files, colors, community branding |
| [Custom Domains](CUSTOM-DOMAINS.md) | Using your own domain |
| [Messaging Abuse Controls](MESSAGING-ABUSE-CONTROLS.md) | Limits that keep texts and email in check |
| [Notification Routing](NOTIFICATION-ROUTING.md) | Which alerts go by push, email or text |

## Deploying And Operating

| Guide | For |
| --- | --- |
| [Coolify](COOLIFY.md) | Deploying the app |
| [GitHub Deploy](GITHUB-DEPLOY.md) | GitHub to Coolify launch guide |
| [Security Deployment](SECURITY-DEPLOYMENT.md) | Production security settings |
| [SaaS Tenants](SAAS-TENANTS.md) | How multi-tenant hosting works |
| [V1 Launch Checklist](operations/V1-LAUNCH-CHECKLIST.md) | Go/no-go list and current status |
| [Move To bandwagon.club](operations/MOVE-TO-BANDWAGON-CLUB.md) | Domain move runbook |
| [Changing Tenant Domain](operations/CHANGING-TENANT-DOMAIN.md) | Moving communities to another base domain |
| [Email Domain](operations/EMAIL-DOMAIN.md) | Proofpoint, M365, SMTP2GO, DMARC, MTA-STS, BIMI |
| [Cloudflare And Caching](operations/CLOUDFLARE-PERFORMANCE.md) | Zone settings, cache headers, purge list, demo caching |
| [Google OAuth Verification](operations/GOOGLE-OAUTH-VERIFICATION.md) | Google sign-in and calendar approval |
| [SEO](operations/SEO.md) | Search, sitemap, robots |
| [Analytics](operations/ANALYTICS.md) | Umami, cookieless page counts |
| [Error Monitoring](operations/ERROR-MONITORING.md) | GlitchTip |
| [Uptime Kuma Playbook](operations/UPTIME-KUMA-PLAYBOOK.md) | Monitors and status.bandwagon.club |
| [High Availability](operations/HIGH-AVAILABILITY.md) | Web and worker roles, job queue |
| [Staging](operations/STAGING.md) | Staging environment |
| [Backup Restore Verification](operations/BACKUP-RESTORE-VERIFICATION.md) | Proving backups restore |
| [Key Rotation](operations/KEY-ROTATION.md) | Rotating secrets |
| [Accessibility, PWA And Performance](operations/ACCESSIBILITY-PWA-PERFORMANCE.md) | Checks before release |
| [AI Governance](operations/AI-GOVERNANCE.md) | AI use rules |
| [Fair Use And Sponsors](operations/ORG-FAIR-USE-AND-SPONSORS.md) | Donations and sponsor rules |

## Engineering

| Guide | For |
| --- | --- |
| [Test Automation](TEST_AUTOMATION.md) | CI gates and how to run tests |
| [API Version 1](API-V1.md) | The `/api/v1` routes the iPhone app uses: sign-in, problems, limits and rolling back |
| [Repo Structure](REPO-STRUCTURE.md) | Folder layout |
| [AI Gateway](architecture/AI-GATEWAY.md) | LiteLLM gateway design |
| [Demo Site](operations/DEMO-SITE.md) | demo.bandwagon.club: fake data rules, files, build, caching, deploy (short version in [demo/README](../demo/README.md)) |
| [Known Issues](KNOWN-ISSUES.md) | Gaps found in code review, each one a future issue or small PR |
| [Web App](../apps/web/README.md) | App-level setup |

## iPhone App

| Guide | For |
| --- | --- |
| [Setup Guide](mobile/SETUP-GUIDE.md) | Accounts, keys, first build and TestFlight, step by step |
| [Phase 2 Test Run](mobile/PHASE-2-TEST-RUN.md) | Trying the app on a real iPhone against staging, step by step |
| [Phase 3 Test Run](mobile/PHASE-3-TEST-RUN.md) | Trying rides in the app on a real iPhone against staging, step by step |
| [Phase 4 Test Run](mobile/PHASE-4-TEST-RUN.md) | Creating the Apple push key and trying alerts on a real iPhone against staging, step by step |
| [Phase 5 Test Run](mobile/PHASE-5-TEST-RUN.md) | Setting up Apple Wallet and trying Ride Pass on two real iPhones against staging, step by step |
| [iPhone App](../apps/mobile/README.md) | App-level setup, tests and builds |
| [BandWagon - iOS: Design](superpowers/specs/2026-12-25-bandwagon-ios-design.md) | What the app is, decisions and order of work |
| [Phase 0 Plan: Setup](superpowers/plans/2026-12-25-bandwagon-ios-phase-0-setup.md) | Blank app to TestFlight |
| [Phase 1 Plan: API Foundation](superpowers/plans/2026-12-25-bandwagon-ios-phase-1-api-foundation.md) | The versioned API the app uses |

## Plans And Business

| Guide | For |
| --- | --- |
| [Roadmap To V1](ROADMAP-TO-V1.md) | What's done and what's left |
| [V2 Roadmap And Sprint Map](V2-ROADMAP-AND-SPRINT-MAP.md) | After v1 |
| [Competitor Analysis](business/COMPETITOR-ANALYSIS.md) | Market landscape |
| [Insurance And Legal Brief](business/INSURANCE-AND-LEGAL-BRIEF.md) | Risk and legal notes |
| [Release Notes](releases/) | Per-release details |
| [Changelog](../CHANGELOG.md) | Short history |

Old setup notes that no longer apply live in [archive/](archive/).
