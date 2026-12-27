import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { readdir, readFile } from "node:fs/promises";
import { registerHooks } from "node:module";
import test from "node:test";
import { ALERT_WORDS, alertWords, DEFAULT_ALERT_WORDS, NOT_SENT_TO_IPHONES, SAFE_SENTENCES } from "../src/lib/apns-copy.ts";

// The router has "@/" imports, which Node can't resolve by itself. This lets the
// tests ask the real router for its table instead of reading its source.
registerHooks({
  resolve(specifier, context, next) {
    if (!specifier.startsWith("@/")) return next(specifier, context);
    const file = new URL(`../src/${specifier.slice(2)}.ts`, import.meta.url);
    return next(existsSync(file) ? file.href : specifier, context);
  },
});
const { notificationPolicySummary } = await import("../src/lib/notification-router.ts");
const policies = notificationPolicySummary();
const pushed = policies.filter((policy) => policy.push).map((policy) => policy.type);

/** Every type written out in a call to the router, anywhere in the source. */
async function typesCallersUse() {
  const root = new URL("../src/", import.meta.url);
  const types = new Set<string>();
  for (const file of await readdir(root, { recursive: true })) {
    if (!/\.tsx?$/.test(file)) continue;
    const source = await readFile(new URL(file, root), "utf8");
    for (const match of source.matchAll(/(?:queue|route)Notification\(\{\s*notificationType:\s*["'](\w+)["']/g)) types.add(match[1]);
  }
  return types;
}

test("every type the router pushes has its own words or is on the not-sent list, and never both", () => {
  assert.ok(pushed.length >= 15, `expected the full policy table, got ${pushed.length}`);
  assert.deepEqual([...NOT_SENT_TO_IPHONES].sort(), ["credential_expiring", "event_proposal_decision", "event_proposal_submitted"]);
  for (const type of NOT_SENT_TO_IPHONES) assert.ok(pushed.includes(type), `${type} isn't a type the router pushes`);
  for (const type of pushed) {
    assert.notEqual(Object.hasOwn(ALERT_WORDS, type), NOT_SENT_TO_IPHONES.includes(type), `${type} needs a row in ALERT_WORDS or a place in NOT_SENT_TO_IPHONES`);
    if (NOT_SENT_TO_IPHONES.includes(type)) continue;
    assert.deepEqual(alertWords(type, "Anything at all."), ALERT_WORDS[type], type);
  }
});

test("a type callers use that the policy table doesn't list has a row too, and nothing else does", async () => {
  const known = new Set(policies.map((policy) => policy.type));
  const unlisted = [...await typesCallersUse()].filter((type) => !known.has(type));
  assert.deepEqual(unlisted, ["ride_no_show"]);
  assert.deepEqual([...Object.keys(ALERT_WORDS), ...NOT_SENT_TO_IPHONES].sort(), [...pushed, ...unlisted].sort());
});

test("any other type gets the default words", () => {
  assert.deepEqual(DEFAULT_ALERT_WORDS, { title: "BandWagon", body: "You Have a New Alert. Open BandWagon to See It." });
  // otp and household_delegate_invitation are never pushed. The last two are names every object has.
  for (const type of ["something_new", "otp", "household_delegate_invitation", "", "constructor", "__proto__"]) assert.deepEqual(alertWords(type, "Your code is 123456."), DEFAULT_ALERT_WORDS, type);
});

test("the two safe sentences are sent as written, under their type's title", () => {
  assert.deepEqual([...SAFE_SENTENCES], ["Your driver is on the way.", "Your driver has arrived."]);
  for (const body of SAFE_SENTENCES) assert.deepEqual(alertWords("driver_arriving", body), { title: "Driver Update", body });
});

test("nothing else a caller writes gets through", () => {
  const name = "Juniper Example";
  const address = "12 Sample Street";
  const bodies = [
    `${name} is waiting at ${address}.`,
    `Your driver has arrived. ${name} is at ${address}.`,
    `${name}: Your driver has arrived.`,
    "Your driver has arrived. ",
    "your driver has arrived.",
    "Your driver has arrived",
    "",
  ];
  for (const type of [...Object.keys(ALERT_WORDS), "something_new"]) {
    for (const body of bodies) {
      const words = alertWords(type, body);
      assert.deepEqual(words, ALERT_WORDS[type] ?? DEFAULT_ALERT_WORDS);
      assert.doesNotMatch(`${words.title} ${words.body}`, /Juniper|Sample/);
    }
  }
});

test("the pinned words hold nothing that could be somebody's", () => {
  const every = [DEFAULT_ALERT_WORDS, ...Object.values(ALERT_WORDS)].flatMap(({ title, body }) => [title, body]);
  for (const text of [...every, ...SAFE_SENTENCES]) {
    assert.ok(text.trim() === text && text.length > 0 && text.length <= 110, text);
    assert.doesNotMatch(text, /[{}@]|\$\{|\d{5}|https?:|www\.|\w\.(?:com|org|net|app|club)\b/i, text);
    assert.doesNotMatch(text, /[\u2013\u2014]/, `no dashes: ${text}`);
  }
});
