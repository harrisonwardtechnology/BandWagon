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
