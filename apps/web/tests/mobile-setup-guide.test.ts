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

test("Bag 4 hands over both IDs and checks the site association file", () => {
  const bag4 = guide.slice(guide.indexOf("## Bag 4: First Build"), guide.indexOf("## Bag 5:"));
  assert.match(bag4, /Project ID/);
  assert.match(bag4, /Apple ID/);
  assert.match(bag4, /https:\/\/bandwagon\.club\/\.well-known\/apple-app-site-association/);
  assert.match(bag4, /npm ci/);
  assert.doesNotMatch(bag4, /npm install\s*$/m);
});

test("the guide keeps the key file out of the repo folder and covers the PowerShell script block", () => {
  assert.match(guide, /outside the BandWagon folder/);
  assert.match(guide, /Set-ExecutionPolicy -Scope CurrentUser RemoteSigned/);
});

test("the repo ignores Apple key and signing files everywhere", async () => {
  const ignore = await readFile(new URL("../../../.gitignore", import.meta.url), "utf8");
  for (const pattern of ["*.p8", "*.p12", "*.mobileprovision", "credentials.json"]) {
    assert.match(ignore, new RegExp(`^${pattern.replace(/[.*]/g, "\\$&")}$`, "m"));
  }
});
