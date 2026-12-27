import assert from "node:assert/strict";
import test from "node:test";
import { alertSettings, fromLibrary, preferenceChanges } from "../src/lib/api-v1/alert-settings.ts";
import { problemFromError } from "../src/lib/api-v1/policy.ts";
import { alertSettingsRequest, alertSettingsResponse } from "../src/lib/api-v1/schemas.ts";

const SWITCHES = ["push", "email", "text", "textCriticalOnly", "reminderPush", "reminderEmail", "reminderText"] as const;

/** What the website's library reads, with every column a row could bring along. */
const saved = {
  preferences: {
    push_enabled: true, email_enabled: false, sms_enabled: true, sms_for_critical_only: false, reminder_push_enabled: false, reminder_email_enabled: true, reminder_sms_enabled: false,
    updated_at: new Date("2026-01-01T00:00:00Z"), person_id: "private", organization_id: "private",
  },
  deliverySummary: [{ channel: "sms", status: "sent", count: 2, estimated_cost_cents: "1.5000" }],
  recentDeliveries: [{
    notification_type: "ride_matched", channel: "rcs" as const, status: "delivered", created_at: new Date("2026-01-02T03:04:05.000Z"),
    destination_ref: "+19725550100", provider_message_id: "SM0", metadata: { to: "private" }, estimated_cost_cents: "0.7900", delivered_at: new Date(), failed_at: null, id: 7,
  }],
};

test("the answer picks every field by name and nothing else", () => {
  const answer = alertSettings(saved, { alertsOn: true, serverReady: false });
  assert.deepEqual(answer, {
    settings: { push: true, email: false, text: true, textCriticalOnly: false, reminderPush: false, reminderEmail: true, reminderText: false },
    thisPhone: { alertsOn: true },
    serverReady: false,
    recent: [{ type: "ride_matched", channel: "rcs", status: "delivered", at: "2026-01-02T03:04:05.000Z" }],
  });
  assert.equal(alertSettingsResponse.safeParse(answer).success, true);
});

test("the answer's schema refuses anything more", () => {
  const answer = alertSettings(saved, { alertsOn: false, serverReady: true });
  assert.equal(alertSettingsResponse.safeParse({ ...answer, deliverySummary: [] }).success, false);
  assert.equal(alertSettingsResponse.safeParse({ ...answer, recent: [{ ...answer.recent[0], destination: "x" }] }).success, false);
  assert.equal(alertSettingsResponse.safeParse({ ...answer, recent: Array(21).fill(answer.recent[0]) }).success, false);
});

test("a change takes any of the seven switches, at least one, and nothing else", () => {
  const accepts = (body: unknown) => alertSettingsRequest.safeParse(body).success;
  for (const name of SWITCHES) {
    assert.equal(accepts({ [name]: false }), true, name);
    for (const value of ["true", 1, null]) assert.equal(accepts({ [name]: value }), false, `${name} ${String(value)}`);
  }
  for (const body of [{}, null, [], { push: true, pushEnabled: true }, { push: true, organizationId: "x" }, { push: undefined }]) assert.equal(accepts(body), false, JSON.stringify(body));
});

test("each switch is passed to the library under its own name, and one that wasn't sent is left out", () => {
  const names = { push: "pushEnabled", email: "emailEnabled", text: "smsEnabled", textCriticalOnly: "smsForCriticalOnly", reminderPush: "reminderPushEnabled", reminderEmail: "reminderEmailEnabled", reminderText: "reminderSmsEnabled" };
  for (const [sent, library] of Object.entries(names)) {
    const changes = preferenceChanges({ [sent]: false });
    assert.deepEqual(Object.entries(changes).filter(([, value]) => value !== undefined), [[library, false]]);
  }
});

test("a failure in the website's library never puts its words in the answer", async () => {
  const refused = new Error("You are not a member of that organization");
  const error = await fromLibrary(Promise.reject(refused)).then(() => null, (thrown: unknown) => thrown);
  assert.deepEqual(problemFromError(error), { code: "server_problem", message: "Something went wrong. Try again.", unexpected: true });
  assert.equal((error as Error).cause, refused);
  assert.equal(await fromLibrary(Promise.resolve(1)), 1);
});
