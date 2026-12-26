import assert from "node:assert/strict";
import test from "node:test";
import fs from "node:fs";
import {
  ACCOUNT_DELETION_CONFIRMATION,
  accountDeletionGraceDays,
  isAccountDeletionConfirmation,
} from "../src/lib/privacy-policy.ts";

test("account deletion requires the complete confirmation phrase", () => {
  assert.equal(isAccountDeletionConfirmation(ACCOUNT_DELETION_CONFIRMATION), true);
  assert.equal(isAccountDeletionConfirmation(`  ${ACCOUNT_DELETION_CONFIRMATION}  `), true);
  assert.equal(isAccountDeletionConfirmation("delete my account"), false);
  assert.equal(isAccountDeletionConfirmation("DELETE ACCOUNT"), false);
  assert.equal(isAccountDeletionConfirmation(null), false);
});

test("account deletion grace period is finite and bounded", () => {
  assert.equal(accountDeletionGraceDays(undefined), 7);
  assert.equal(accountDeletionGraceDays("14"), 14);
  assert.equal(accountDeletionGraceDays("14.9"), 14);
  assert.equal(accountDeletionGraceDays("not-a-number"), 7);
  assert.equal(accountDeletionGraceDays(0), 1);
  assert.equal(accountDeletionGraceDays(90), 30);
});

test("the data export includes the account's own app devices", () => {
  const privacy = fs.readFileSync(new URL("../src/lib/privacy.ts", import.meta.url), "utf8");
  const exportBuilder = privacy.slice(privacy.indexOf("export async function buildMyDataExport"), privacy.indexOf("export async function requestAccountDeletion"));
  const query = exportBuilder.match(/const appDevices = await db\.query\(\s*`([^`]+)`,\s*\[identity\.userAccountId,/)?.[1] ?? "";
  assert.match(query, /from app_devices d/);
  assert.match(query, /where d\.user_account_id=\$1/);
  for (const field of ["d.label", "d.platform", "d.app_version", "d.created_at", "as last_seen_at", "d.revoked_at as removed_at"]) assert.ok(query.includes(field), field);
  assert.match(query, /\(d\.alerts_enabled and d\.apns_token is not null and exists\([\s\S]+s\.revoked_at is null and s\.expires_at>now\(\)[\s\S]+\)\) as "alertsOn"/);
  assert.equal(query.match(/apns_token/g)?.length, 1, "the push token itself is never selected");
  assert.match(exportBuilder, /appDevices: appDevices\.rows/);
});
