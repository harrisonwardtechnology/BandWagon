import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { ALERT_WORDS } from "../src/lib/apns-copy.ts";

const DESTINATION = "../../mobile/src/alerts/destination.ts";

test("the iPhone app knows where to go for every alert the server has words for, and no others", async () => {
  const source = await readFile(new URL(DESTINATION, import.meta.url), "utf8");
  const rows = [...source.matchAll(/^ {2}\["(\w+)", "\/[^"]*"\],$/gm)].map((row) => row[1]);
  assert.deepEqual(rows.sort(), Object.keys(ALERT_WORDS).sort(), "Add or remove rows in ROUTES in apps/mobile/src/alerts/destination.ts, and in its test.");
});
