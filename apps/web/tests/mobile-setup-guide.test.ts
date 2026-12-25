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
