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
    // The example file lists variables as "- KEY=value"; the other two use "KEY: value".
    assert.match(compose, /(- APPLE_TEAM_ID=|APPLE_TEAM_ID: )\$\{APPLE_TEAM_ID:-\}/);
    assert.match(compose, /(- IOS_BUNDLE_ID=|IOS_BUNDLE_ID: )\$\{IOS_BUNDLE_ID:-\}/);
  }
});

test("compose files pass the Apple push settings through without values, and no environment setting", async () => {
  for (const file of ["docker-compose.coolify.example.yml", "docker-compose.coolify.ha.yml", "docker-compose.coolify.staging.yml"]) {
    const compose = await readFile(new URL(`../../../${file}`, import.meta.url), "utf8");
    for (const name of ["APNS_MODE", "APNS_KEY_ID", "APNS_PRIVATE_KEY"]) {
      const lines = compose.split("\n").filter((line) => line.includes(name) && !line.trim().startsWith("#"));
      assert.equal(lines.length, 1, `${file} passes ${name} once`);
      assert.match(lines[0].trim(), new RegExp(`^(- ${name}=|${name}: )\\$\\{${name}:-\\}$`), `${file} ${name}`);
    }
    assert.doesNotMatch(compose, /APNS_ENVIRONMENT/, file);
  }
});

test("compose files pass each Wallet setting through once for every service that runs the app, without values", async () => {
  for (const file of ["docker-compose.coolify.example.yml", "docker-compose.coolify.ha.yml", "docker-compose.coolify.staging.yml"]) {
    const compose = await readFile(new URL(`../../../${file}`, import.meta.url), "utf8");
    // In the HA file the one line is in the block that every service takes its settings from.
    for (const name of ["WALLET_MODE", "WALLET_PASS_TYPE_ID", "WALLET_PASS_CERT", "WALLET_PASS_KEY", "WALLET_WWDR_CERT", "WALLET_SIGNATURE_DIGEST"]) {
      const lines = compose.split("\n").filter((line) => line.includes(name) && !line.trim().startsWith("#"));
      assert.equal(lines.length, 1, `${file} passes ${name} once`);
      assert.match(lines[0].trim(), new RegExp(`^(- ${name}=|${name}: )\\$\\{${name}:-\\}$`), `${file} ${name}`);
    }
  }
});

test("the basic compose file passes the alert delivery setting through, and unset still means inside the request", async () => {
  const compose = await readFile(new URL("../../../docker-compose.coolify.example.yml", import.meta.url), "utf8");
  const lines = compose.split("\n").filter((line) => line.includes("NOTIFICATION_DELIVERY") && !line.trim().startsWith("#"));
  assert.deepEqual(lines.map((line) => line.trim()), ["- NOTIFICATION_DELIVERY=${NOTIFICATION_DELIVERY:-}"]);
  // The one container has to run the queue itself, and it does as long as nothing gives it another role.
  assert.doesNotMatch(compose, /APP_ROLE/);
  const { parseAppRole, parseNotificationDelivery, runsWorker } = await import("../src/lib/job-policy.ts");
  assert.equal(parseNotificationDelivery(""), "inline");
  assert.equal(runsWorker(parseAppRole(undefined)), true);
});

test("the primary host never redirects the file, with or without a query string", async () => {
  const { legacyRedirectTarget } = await import("../src/lib/platform-hosts.ts");
  for (const search of ["", "?x=1"]) {
    assert.equal(
      legacyRedirectTarget({ host: "bandwagon.club", pathname: "/.well-known/apple-app-site-association", search, method: "GET" }),
      null,
    );
  }
});

test("stray spaces around pasted values are trimmed", () => {
  assert.deepEqual(buildAppleAppSiteAssociation({ teamId: " ABCDE12345\n", bundleId: "club.bandwagon.app " }), {
    webcredentials: { apps: ["ABCDE12345.club.bandwagon.app"] },
  });
});
