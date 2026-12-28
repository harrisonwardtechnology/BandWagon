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

const EM_DASH = "\u2014";
const phase5 = () => read("docs/mobile/PHASE-5-TEST-RUN.md");

test("the Ride Pass test run is linked where the others are", async () => {
  for (const path of ["docs/README.md", "docs/mobile/SETUP-GUIDE.md", "docs/API-V1.md", "apps/mobile/README.md", "CHANGELOG.md"]) {
    assert.match(await read(path), /PHASE-5-TEST-RUN\.md/, path);
  }
});

test("each bag of the Ride Pass test run is numbered in order, with one check, one proof and a results row", async () => {
  const guide = await phase5();
  const bags = guide.split(/^(?=## )/m).filter((section) => /^## Bag /.test(section));
  assert.ok(bags.length > 20);
  const results = bags.at(-1)!;
  assert.match(results, /Not Tested/);
  bags.forEach((bag, index) => {
    const number = index + 1;
    assert.match(bag, new RegExp(`^## Bag ${number}: `));
    assert.equal((bag.match(/^\*\*Check:\*\*/gm) || []).length, 1, `Bag ${number}`);
    assert.equal((bag.match(/^\*\*What This Proves:\*\*/gm) || []).length, 1, `Bag ${number}`);
    if (bag !== results) assert.match(results, new RegExp(`^\\| ${number}\\. `, "m"), `the row for Bag ${number}`);
  });
  for (const heading of ["How to Turn Wallet Passes Off Again", "If Something Goes Sideways"]) assert.match(guide, new RegExp(`^## ${heading}$`, "m"));
});

test("the Ride Pass test run names each Wallet setting, holds no secret and sends the reader to the checklist", async () => {
  const guide = await phase5();
  for (const name of ["WALLET_MODE", "WALLET_PASS_TYPE_ID", "WALLET_PASS_CERT", "WALLET_PASS_KEY", "WALLET_WWDR_CERT", "WALLET_SIGNATURE_DIGEST", "REDIS_URL"]) {
    assert.ok(guide.includes(`\`${name}\``), name);
  }
  assert.match(guide, /\.\.\/API-V1\.md#before-wallet-passes-are-turned-on/);
  assert.doesNotMatch(guide, /-----BEGIN/);
  // An Apple Team ID is 10 capitals and digits.
  assert.doesNotMatch(guide, /\b(?=[A-Z]*\d)[A-Z0-9]{10}\b/);
  assert.doesNotMatch(guide, /Xcode|Terminal\.app|brew install/);
  assert.ok(!guide.includes(EM_DASH));
});

test("the Ride Pass test run says whose ride to finish or set off on, since the cards on Rides don't", async () => {
  const guide = await phase5();
  const bags = guide.slice(guide.indexOf("## Bag 3: "));
  assert.doesNotMatch(bags, /finish (the|both) rides?\b/i);
  // Each tap on a ride's first step names the rider or says not to.
  for (const [line] of bags.matchAll(/^.*\btap \*\*On My Way\*\*.*$/gim)) assert.match(line, /for (Sam|Riley|Casey)|Do not/, line);
});

test("the Ride Pass test run quotes the app's own words", async () => {
  const guide = await phase5();
  const strings = await read("apps/mobile/src/strings/en.ts");
  for (const key of [
    "passNotYet", "passHow", "passOpensLater", "showPassNamed", "checkOffTitle", "checkOffText", "yesCheckOff", "notNow", "passStillScans", "passWontTurnOffline", "passCheckedIn", "yourRiders", "riderNeedsPass", "riderWaiting",
    "tapOnMyWayFirst", "checkOff", "scanRiders", "startScanning", "scanNext", "backToRiders", "scanCheckedIn", "scanAlready", "scanStop", "everyoneIn",
    "checkInUnsure", "checkInUnsureText", "cameraOffTitle", "verifyPickup", "startPickupCheck", "yesItMatches", "pickupVerified", "pickupCheckOneRider",
    "pickupCheckExpired", "startAgain", "waitingForDriver", "waitingForRider", "addToWallet",
  ]) {
    const words = strings.match(new RegExp(`^  ${key}:\\s+"(.*)",$`, "m"))?.[1];
    assert.ok(words, key);
    // A name or a time goes where the app's words say {name} or {time}.
    const quoted = words.split(/\{\w+\}/).map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("[^\"\\n]+");
    assert.match(guide, new RegExp(quoted), `${key}: ${words}`);
  }
});

test("the setup guide has the camera's words, as the build has them", async () => {
  const words = (await read("apps/mobile/app.config.ts")).match(/cameraPermission: "(.*)"/)?.[1];
  assert.ok(words);
  for (const path of ["docs/mobile/SETUP-GUIDE.md", "docs/mobile/PHASE-5-TEST-RUN.md"]) assert.ok((await read(path)).includes(words), path);
});
