# BandWagon for iPhone

<img src="assets/icon.png" alt="BandWagon app icon" width="120" />

The native iPhone app for BandWagon, for parents, kids and drivers. Community admin stays on the website.

**Status:** Phase 0. The app opens to one screen with the name, the tagline and "Sign-In Is Coming Soon". Sign-in, rides, alerts and Ride Pass arrive in later phases. Screenshots get added here in Phase 2, when there are real screens to show.

## Where Things Are

| Path | What |
| --- | --- |
| `app.config.ts` | App name, bundle ID, icon, linked site for passkeys |
| `eas.json` | Build profiles for Expo's build service |
| `src/app/` | Screens. Every file is a route. |
| `src/strings/en.ts` | Every label the app shows |
| `__tests__/` | Unit tests |
| `assets/` | Icon and splash mark, made from the website's icon |

## Run the Checks

```powershell
cd apps\mobile
npm install
npm run typecheck
npm test
```

## Make a Build

There is no Mac in the loop. Builds run on Expo's build service and land in TestFlight.

- **First build:** follow the [Setup Guide](../../docs/mobile/SETUP-GUIDE.md).
- **Every build after that:** on GitHub, open **Actions**, pick **Mobile Build**, then **Run Workflow**.

## House Rules

- No text literals in screens. Add the label to `src/strings/en.ts` and use it from there.
- Labels and headings use Title Case with small words lowercase.
- No ad, analytics or tracking packages. `__tests__/config.test.ts` catches the common ones by name in this app's own dependency list. Read what a new package does before adding it.
- No over-the-air updates. Every change ships through a build and TestFlight.
- Nothing secret in this folder: no tokens, no key files, no Apple Team ID.
- Expo changes with every SDK release. Before using an Expo API, check the docs for the SDK version in `package.json`.

## More

- [Design](../../docs/superpowers/specs/2026-12-25-bandwagon-ios-design.md)
- [Phase 0 Plan](../../docs/superpowers/plans/2026-12-25-bandwagon-ios-phase-0-setup.md)

Built by Harrison Ward Technology
