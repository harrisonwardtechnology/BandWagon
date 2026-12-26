# BandWagon - iOS Phase 0: Setup Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A blank BandWagon app installs from TestFlight on Harrison's iPhone, and `bandwagon.club` serves Apple's site association file.

**Architecture:** A new Expo project in `apps/mobile` beside `apps/web`. Builds run on Expo's cloud build service and go to TestFlight. The web app gains one small route that tells Apple the iPhone app belongs to `bandwagon.club`.

**Tech Stack:** Expo (latest stable SDK on the day of Task 3), React Native, TypeScript, Expo Router, jest-expo, EAS CLI. Next.js 15 and `node --test` on the web side.

**Spec:** [docs/superpowers/specs/2026-12-25-bandwagon-ios-design.md](../specs/2026-12-25-bandwagon-ios-design.md)

## Global Constraints

- App name `BandWagon`. Bundle ID `club.bandwagon.app`. Folder `apps/mobile`.
- iPhone only: `ios.supportsTablet` is `false`.
- Associated domain is exactly `webcredentials:bandwagon.club`.
- Light and dark follow the device: `userInterfaceStyle` is `automatic`.
- No over-the-air updates: `expo-updates` is not installed.
- No ad, analytics or tracking SDK of any kind.
- Every label comes from the string catalog `apps/mobile/src/strings/en.ts`. No text literals in screens.
- Labels and headings use Title Case with small words lowercase.
- No secret, token, key file or Apple Team ID value is committed. Values come from environment variables or GitHub and Expo secrets.
- GitHub Actions: Linux runners only, never `macos-*`. Actions pinned the way `web-build.yml` pins them.
- Work on a branch. Merge through a pull request. One pull request per task unless noted.
- User-facing changes add a line to `CHANGELOG.md` (CONTRIBUTING.md).

## Review Focus

1. `APPLE_TEAM_ID` unset in an environment: the site association route answers 404, never a file with an empty or "undefined" app ID. (Task 2)
2. The site association file reached through a legacy host or with a query string: still JSON, still status 200 on `bandwagon.club`, never an HTML page. (Task 2)
3. A pull request from a fork: cannot start a build or read `EXPO_TOKEN`. The build workflow has `workflow_dispatch` only. (Task 4)
4. `EXPO_TOKEN` not set yet: the build workflow ends green with a notice, the same way the synthetic check does. (Task 4)
5. Largest Dynamic Type size on the Home screen: the title and tagline wrap and stay readable, nothing clips. (Task 3)

---

### Task 1: Setup Guide for Harrison's Steps

**Files:**
- Create: `docs/mobile/SETUP-GUIDE.md`
- Create: `apps/web/tests/mobile-setup-guide.test.ts`

**Interfaces:**
- Produces: the names `EXPO_TOKEN` (GitHub Actions secret), `APPLE_TEAM_ID` and `IOS_BUNDLE_ID` (Coolify variables). Tasks 2 and 4 use these exact names.

- [ ] **Step 1: Write the failing test**

```ts
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const guide = await readFile(new URL("../../../docs/mobile/SETUP-GUIDE.md", import.meta.url), "utf8");

test("the setup guide is written as numbered bags with a check after each", () => {
  for (const bag of ["Bag 1: Expo Account", "Bag 2: Apple Keys", "Bag 3: Tools on Your PC", "Bag 4: First Build", "Bag 5: TestFlight on Your iPhone"]) {
    assert.match(guide, new RegExp(`^## ${bag}$`, "m"));
  }
  assert.equal((guide.match(/^\*\*Check:\*\*/gm) || []).length, 5);
});

test("the guide names the exact secrets and never contains one", () => {
  for (const name of ["EXPO_TOKEN", "APPLE_TEAM_ID", "IOS_BUNDLE_ID"]) assert.match(guide, new RegExp(name));
  assert.doesNotMatch(guide, /-----BEGIN [A-Z ]*PRIVATE KEY-----/);
  assert.doesNotMatch(guide, /\b[A-Z0-9]{10}\.club\.bandwagon\.app\b/);
});

test("steps are for Windows PowerShell, not a Mac", () => {
  assert.match(guide, /PowerShell/);
  assert.doesNotMatch(guide, /Xcode|Terminal\.app|brew install/);
});
```

- [ ] **Step 2: Run it and watch it fail**

Run: `cd apps/web && node --test --experimental-strip-types tests/mobile-setup-guide.test.ts`
Expected: FAIL, file not found.

- [ ] **Step 3: Write `docs/mobile/SETUP-GUIDE.md`**

LEGO style: a "What You Need" parts list first, then five bags. Each bag is a short numbered list, one action per step, ending in a `**Check:**` line that says what Harrison should see. Plain words, Title Case headings. Content of each bag:

- **Bag 1: Expo Account.** Create an Expo account, create the organization `harrisonwardtechnology`, turn on two-factor sign-in, create a robot user access token, save it in the repo as the GitHub Actions secret `EXPO_TOKEN`.
- **Bag 2: Apple Keys.** In App Store Connect, copy the Team ID, create an App Store Connect API key with the App Manager role, download the `.p8` once, store it in Bitwarden. Add `APPLE_TEAM_ID` and `IOS_BUNDLE_ID=club.bandwagon.app` in Coolify for production and staging.
- **Bag 3: Tools on Your PC.** Install Node.js 22 LTS, then in PowerShell `npm install -g eas-cli` and `eas login`.
- **Bag 4: First Build.** In PowerShell from `apps\mobile`: `eas build --platform ios --auto-submit`. Answer the Apple sign-in prompts, let Expo create the signing certificate and profile, and upload the API key from Bag 2 when asked.
- **Bag 5: TestFlight on Your iPhone.** Install TestFlight, accept the invite, open BandWagon.

- [ ] **Step 4: Run the test again**

Expected: PASS, 3 tests.

- [ ] **Step 5: Commit**

```bash
git add docs/mobile/SETUP-GUIDE.md apps/web/tests/mobile-setup-guide.test.ts
git commit -m "docs: add iOS setup guide for accounts, keys and first build"
```

---

### Task 2: Apple Site Association File

**Files:**
- Create: `apps/web/src/lib/apple-app-site-association.ts`
- Create: `apps/web/src/app/.well-known/apple-app-site-association/route.ts`
- Create: `apps/web/tests/apple-app-site-association.test.ts`
- Modify: `docker-compose.coolify.example.yml`, `docker-compose.coolify.ha.yml`, `docker-compose.coolify.staging.yml` (pass `APPLE_TEAM_ID` and `IOS_BUNDLE_ID` through, blank by default)
- Modify: `docs/COOLIFY.md` (list both variables)

**Interfaces:**
- Consumes: `APPLE_TEAM_ID`, `IOS_BUNDLE_ID` from Task 1.
- Produces: `buildAppleAppSiteAssociation(input: { teamId: string | undefined; bundleId: string | undefined }): { webcredentials: { apps: string[] } } | null`

- [ ] **Step 1: Write the failing tests**

```ts
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { buildAppleAppSiteAssociation } from "../src/lib/apple-app-site-association.ts";

test("builds the passkey association for the iPhone app", () => {
  assert.deepEqual(buildAppleAppSiteAssociation({ teamId: "ABCDE12345", bundleId: "club.bandwagon.app" }), {
    webcredentials: { apps: ["ABCDE12345.club.bandwagon.app"] },
  });
});

test("returns null when either value is missing or malformed", () => {
  for (const input of [
    { teamId: undefined, bundleId: "club.bandwagon.app" },
    { teamId: "", bundleId: "club.bandwagon.app" },
    { teamId: "ABCDE12345", bundleId: undefined },
    { teamId: "abcde12345", bundleId: "club.bandwagon.app" },
    { teamId: "ABCDE1234", bundleId: "club.bandwagon.app" },
    { teamId: "ABCDE12345", bundleId: "club bandwagon app" },
  ]) assert.equal(buildAppleAppSiteAssociation(input), null);
});

test("the route serves JSON, 404s when unset, and never redirects", async () => {
  const route = await readFile(new URL("../src/app/.well-known/apple-app-site-association/route.ts", import.meta.url), "utf8");
  assert.match(route, /content-type["']?\s*:\s*["']application\/json/i);
  assert.match(route, /status:\s*404/);
  assert.doesNotMatch(route, /redirect\(/);
  assert.match(route, /force-dynamic/);
});

test("compose files pass the variables through without real values", async () => {
  for (const file of ["docker-compose.coolify.example.yml", "docker-compose.coolify.ha.yml", "docker-compose.coolify.staging.yml"]) {
    const compose = await readFile(new URL(`../../../${file}`, import.meta.url), "utf8");
    assert.match(compose, /- APPLE_TEAM_ID=\$\{APPLE_TEAM_ID:-\}/);
    assert.match(compose, /- IOS_BUNDLE_ID=\$\{IOS_BUNDLE_ID:-\}/);
  }
});
```

- [ ] **Step 2: Run and watch them fail**

Run: `cd apps/web && node --test --experimental-strip-types tests/apple-app-site-association.test.ts`
Expected: FAIL, module not found.

- [ ] **Step 3: Implement `buildAppleAppSiteAssociation` in `src/lib/apple-app-site-association.ts`**

Team ID must match `/^[A-Z0-9]{10}$/`. Bundle ID must match `/^[A-Za-z0-9.-]+$/`. Anything else returns `null`.

- [ ] **Step 4: Implement the route**

`GET` reads `process.env.APPLE_TEAM_ID` and `process.env.IOS_BUNDLE_ID`, returns the built object with `content-type: application/json` and `cache-control: public, max-age=3600`, or an empty 404. `export const dynamic = "force-dynamic"`. Confirm `src/middleware.ts` lets the path through on `bandwagon.club` (its matcher already covers it and only redirects legacy hosts).

- [ ] **Step 5: Add the two variables to the three compose files and `docs/COOLIFY.md`**

- [ ] **Step 6: Run the tests, then the whole suite**

Run: `npm test && npm run typecheck`
Expected: PASS.

- [ ] **Step 7: Commit**

```bash
git add apps/web/src/lib/apple-app-site-association.ts apps/web/src/app/.well-known apps/web/tests/apple-app-site-association.test.ts docker-compose.coolify.*.yml docs/COOLIFY.md
git commit -m "feat(web): serve Apple site association file for the iPhone app"
```

---

### Task 3: Blank BandWagon App

**Files:**
- Create: `apps/mobile/` from `npx create-expo-app@latest apps/mobile --template default`, then remove the template's example screens and assets
- Create: `apps/mobile/app.config.ts` (replaces `app.json`)
- Create: `apps/mobile/eas.json`
- Create: `apps/mobile/src/strings/en.ts`
- Create: `apps/mobile/app/_layout.tsx`, `apps/mobile/app/index.tsx`
- Create: `apps/mobile/__tests__/home.test.tsx`, `apps/mobile/__tests__/config.test.ts`
- Create: `apps/mobile/assets/icon.png` (1024 x 1024, no transparency, made from `apps/web/public/icons/icon-512.png` artwork)

**Interfaces:**
- Produces: `strings` object exported from `src/strings/en.ts` with keys `appName: "BandWagon"`, `tagline: "Hop on the BandWagon."`, `comingSoon: "Sign-In Is Coming Soon"`, `builtBy: "Built by Harrison Ward Technology"`. npm scripts `test` (jest-expo) and `typecheck` (`tsc --noEmit`). Task 4 runs both.

- [ ] **Step 1: Create the project and delete the template's sample tabs, components and images**

- [ ] **Step 2: Write the failing tests**

```ts
// __tests__/config.test.ts
import config from "../app.config";
import eas from "../eas.json";
import pkg from "../package.json";

const expo = typeof config === "function" ? config({ config: {} } as never) : config;

test("identity and platform settings match the design", () => {
  expect(expo.name).toBe("BandWagon");
  expect(expo.slug).toBe("bandwagon");
  expect(expo.scheme).toBe("bandwagon");
  expect(expo.userInterfaceStyle).toBe("automatic");
  expect(expo.ios?.bundleIdentifier).toBe("club.bandwagon.app");
  expect(expo.ios?.supportsTablet).toBe(false);
  expect(expo.ios?.associatedDomains).toEqual(["webcredentials:bandwagon.club"]);
  expect(expo.ios?.config?.usesNonExemptEncryption).toBe(false);
});

test("no over-the-air updates and no tracking packages", () => {
  const deps = Object.keys({ ...pkg.dependencies, ...pkg.devDependencies });
  expect(deps).not.toContain("expo-updates");
  expect(deps.filter((d) => /analytics|firebase|amplitude|segment|facebook|adjust|appsflyer/i.test(d))).toEqual([]);
});

test("build profiles: store build auto-increments, nothing secret in the file", () => {
  expect(eas.cli.appVersionSource).toBe("remote");
  expect(eas.build.production.autoIncrement).toBe(true);
  expect(eas.build.preview.distribution).toBe("internal");
  expect(JSON.stringify(eas)).not.toMatch(/p8|PRIVATE KEY|ascApiKey|password/i);
});
```

```tsx
// __tests__/home.test.tsx
import { render, screen } from "@testing-library/react-native";
import Home from "../app/index";
import { strings } from "../src/strings/en";

test("Home shows the name, tagline and credit from the string catalog", () => {
  render(<Home />);
  expect(screen.getByRole("header", { name: strings.appName })).toBeTruthy();
  expect(screen.getByText(strings.tagline)).toBeTruthy();
  expect(screen.getByText(strings.comingSoon)).toBeTruthy();
  expect(screen.getByText(strings.builtBy)).toBeTruthy();
});

test("text scales with Dynamic Type and wraps", () => {
  render(<Home />);
  for (const text of [strings.appName, strings.tagline]) {
    const node = screen.getByText(text);
    expect(node.props.allowFontScaling).not.toBe(false);
    expect(node.props.numberOfLines).toBeUndefined();
  }
});
```

- [ ] **Step 3: Run and watch them fail**

Run: `cd apps/mobile && npm test`
Expected: FAIL, `app.config` and `src/strings/en` not found.

- [ ] **Step 4: Write `app.config.ts`, `eas.json`, the string catalog, the root layout and the Home screen**

`eas.json` has three profiles: `development` (dev client, internal), `preview` (internal), `production` (store, `autoIncrement: true`). Home is one centered screen that follows the system color scheme, uses the system font, marks the app name with `accessibilityRole="header"`, and shows the app version under the credit line.

- [ ] **Step 5: Run tests and the type check**

Run: `npm test && npm run typecheck`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add apps/mobile
git commit -m "feat(mobile): add blank BandWagon iPhone app"
```

---

### Task 4: Check and Build Workflows

**Files:**
- Create: `.github/workflows/mobile-check.yml`
- Create: `.github/workflows/mobile-build.yml`
- Modify: `apps/web/tests/ci-workflows.test.ts` (add the cases below)

**Interfaces:**
- Consumes: `EXPO_TOKEN` secret from Task 1. `npm test` and `npm run typecheck` in `apps/mobile` from Task 3.

- [ ] **Step 1: Add failing tests to `ci-workflows.test.ts`**

```ts
test("mobile checks run on Linux only when apps/mobile changes", async () => {
  const wf = await readFile(new URL("../../../.github/workflows/mobile-check.yml", import.meta.url), "utf8");
  assert.match(wf, /pull_request:\s+paths:\s+- "apps\/mobile\/\*\*"/);
  assert.match(wf, /runs-on: ubuntu-latest/);
  assert.doesNotMatch(wf, /macos/);
  assert.match(wf, /npm run typecheck/);
  assert.match(wf, /npm test/);
  assert.match(wf, /permissions:\s+contents: read/);
});

test("the iPhone build starts by hand only and skips cleanly without a token", async () => {
  const wf = await readFile(new URL("../../../.github/workflows/mobile-build.yml", import.meta.url), "utf8");
  assert.match(wf, /^on:\s+workflow_dispatch:/m);
  assert.doesNotMatch(wf, /pull_request|pull_request_target|push:|schedule:/);
  assert.doesNotMatch(wf, /macos/);
  assert.match(wf, /::notice title=iPhone build skipped::.*EXPO_TOKEN/);
  assert.match(wf, /eas build --platform ios --profile production --non-interactive --no-wait --auto-submit/);
  assert.match(wf, /permissions:\s+contents: read/);
});
```

- [ ] **Step 2: Run and watch them fail**

Run: `cd apps/web && node --test --experimental-strip-types tests/ci-workflows.test.ts`
Expected: FAIL, workflow files not found.

- [ ] **Step 3: Write both workflows**

`mobile-check.yml`: Node 22, `npm ci`, `npm run typecheck`, `npm test`, working directory `apps/mobile`. `mobile-build.yml`: a config step that writes `configured=false` and the notice when `EXPO_TOKEN` is empty (same shape as `production-synthetic.yml`), then the `eas build` line guarded by `if: steps.config.outputs.configured == 'true'`. `--no-wait` keeps the run to about a minute.

- [ ] **Step 4: Run the tests**

Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add .github/workflows/mobile-check.yml .github/workflows/mobile-build.yml apps/web/tests/ci-workflows.test.ts
git commit -m "ci: add mobile checks and a manual iPhone build"
```

---

### Task 5: Docs and Roadmap

**Files:**
- Create: `apps/mobile/README.md`
- Modify: `docs/V2-ROADMAP-AND-SPRINT-MAP.md` (replace the "Native App Decision (October 2026)" section)
- Modify: `docs/README.md` (add a Mobile section linking the design, both plans, the setup guide)
- Modify: `CHANGELOG.md`
- Create: `apps/web/tests/mobile-docs.test.ts`

- [ ] **Step 1: Write the failing test `apps/web/tests/mobile-docs.test.ts`**

```ts
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const read = (p: string) => readFile(new URL(`../../../${p}`, import.meta.url), "utf8");

test("the roadmap records the December decision and links the design", async () => {
  const roadmap = await read("docs/V2-ROADMAP-AND-SPRINT-MAP.md");
  assert.match(roadmap, /^## Native App Decision \(December 2026\)$/m);
  assert.match(roadmap, /superpowers\/specs\/2026-12-25-bandwagon-ios-design\.md/);
  assert.doesNotMatch(roadmap, /The answer is not yet/);
});

test("the docs index and the mobile README point at the setup guide", async () => {
  assert.match(await read("docs/README.md"), /mobile\/SETUP-GUIDE\.md/);
  const readme = await read("apps/mobile/README.md");
  assert.match(readme, /SETUP-GUIDE\.md/);
  assert.match(readme, /Built by Harrison Ward Technology/);
});
```

- [ ] **Step 2: Run and watch it fail**

- [ ] **Step 3: Write the docs**

The roadmap section states: iOS starts now, full native with Expo, iOS before Android, and links the design. `apps/mobile/README.md` covers what the app is, how to run tests, how a build is started, and the credit line. Screenshots are added in Phase 2, when there are real screens to show.

- [ ] **Step 4: Run the full web suite**

Run: `cd apps/web && npm test`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/mobile/README.md docs CHANGELOG.md apps/web/tests/mobile-docs.test.ts
git commit -m "docs: record the iOS decision and add mobile docs"
```

---

## Done When

Harrison finishes the five bags in `docs/mobile/SETUP-GUIDE.md`, BandWagon opens from TestFlight on his iPhone and shows "Hop on the BandWagon.", and `https://bandwagon.club/.well-known/apple-app-site-association` returns the JSON file.
