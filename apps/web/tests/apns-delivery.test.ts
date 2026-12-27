import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { registerHooks } from "node:module";
import test from "node:test";
import type { sendApns } from "../src/lib/apns.ts";

// The real router and the real iPhone delivery, with everything they talk to
// replaced: the database, Apple, web push, texts and email. Which phones the
// database picks is tested against a real one in e2e/api-v1-alerts.spec.ts.
type Outcome = Awaited<ReturnType<typeof sendApns>>;
type Sent = { target: Parameters<typeof sendApns>[0]; alert: Parameters<typeof sendApns>[1] };
type Phone = { device_id: string; token: string; environment: string; seen_recently: boolean };
type World = {
  mode: "on" | "off";
  phones: Phone[];
  preferences: Record<string, boolean>;
  subscriptions: { endpoint: string }[];
  webPushWorks: boolean;
  apple: (sent: Sent) => Outcome | Promise<Outcome>;
  /** Makes the database fail for the queries it matches. */
  failing: RegExp | null;
  /** More for the database to answer with, by the query. */
  rows: [RegExp, object[]][];
  queries: { sql: string; params: unknown[] }[];
  sent: Sent[];
  texts: { body: string }[];
  emails: { subject: string }[];
  reports: Error[];
};
const world = {} as World;
Object.assign(globalThis, { world });

const STUBS: Record<string, string> = {
  "@/lib/db": `export const getDb = () => ({ connect: async () => ({ query: getDb().query, release() {} }), async query(sql, params) {
    world.queries.push({ sql, params });
    if (world.failing?.test(sql)) throw Object.assign(new Error("Failing row contains (" + params.join() + ")"), { code: "23514" });
    const more = world.rows.find(([asked]) => asked.test(sql));
    const rows = more ? more[1] : /^\\s*select/.test(sql) ? /from app_devices/.test(sql) ? world.phones : /from notification_preferences/.test(sql) ? [world.preferences] : /from emails/.test(sql) ? [{ normalized_email: "parent@example.invalid" }] : /from push_subscriptions/.test(sql) ? world.subscriptions : [] : [];
    return { rows, rowCount: rows.length };
  } });`,
  "@/lib/accounts": `export const getVerifiedPhone = async () => "+15555550100";`,
  "@/lib/push": `export const sendPushToSubscription = async () => ({ ok: world.webPushWorks });`,
  "@/lib/twilio-send": `export const sendTwilioNotification = async (text) => { world.texts.push(text); return { ok: true, sid: "SM1", estimatedCostCents: 1 }; };`,
  "@/lib/email-send": `export const sendEmailNotification = async (email) => { world.emails.push(email); return { ok: true, skipped: false }; };`,
  "@/lib/error-monitoring": `export const recordApplicationError = async (error) => { world.reports.push(error); };`,
  "@/lib/apns": `export const apnsMode = () => world.mode; export const sendApns = async (target, alert) => { const sent = { target, alert }; world.sent.push(sent); return world.apple(sent); };`,
};
registerHooks({
  resolve(specifier, context, next) {
    if (Object.hasOwn(STUBS, specifier)) return { url: `data:text/javascript,${encodeURIComponent(STUBS[specifier])}`, shortCircuit: true };
    if (!specifier.startsWith("@/")) return next(specifier, context);
    const file = new URL(`../src/${specifier.slice(2)}.ts`, import.meta.url);
    return next(existsSync(file) ? file.href : specifier, context);
  },
});
const { routeNotification } = await import("../src/lib/notification-router.ts");
const { deliverToIphones } = await import("../src/lib/apns-delivery.ts");
const { notifyRouteAssistMatches } = await import("../src/lib/route-assist.ts");
const { requestOrganizationDecommission } = await import("../src/lib/organization-decommission.ts");
const { sendTestAlert } = await import("../src/lib/api-v1/test-alert.ts");

const PERSON = "00000000-0000-4000-8000-00000000000a";
const COMMUNITY = "00000000-0000-4000-8000-00000000000b";
const CORRELATION = "00000000-0000-4000-8000-00000000000c";
const phone = (n: number): Phone => ({ device_id: `00000000-0000-4000-8000-00000000000${n}`, token: String(n).repeat(64), environment: "production", seen_recently: true });
/** One that Apple still takes alerts for, though the app on it hasn't been used for days. */
const stalePhone = (n: number): Phone => ({ ...phone(n), seen_recently: false });
const request = {
  notificationType: "ride_matched", title: "Juniper Example Has a Ride", body: "Juniper Example rides from 12 Sample Street.", url: "/rides/juniper",
  personId: PERSON, organizationId: COMMUNITY, correlationId: CORRELATION,
};
const NO_IPHONES = { attempted: 0, accepted: 0, failed: 0, acceptedRecentlySeen: 0 };
const accepted: Outcome = { ok: true, apnsId: "apple-made-this" };
/** A turn of the event loop, for everything that isn't held up to get as far as it can. */
const settle = () => new Promise((resolve) => setImmediate(resolve));
/** An answer from Apple that comes when the test says so. */
function slowApple() {
  let answer = (_: Outcome) => {};
  const slow = new Promise<Outcome>((resolve) => { answer = resolve; });
  return { apple: () => slow, answer: (outcome: Outcome) => answer(outcome) };
}
const busy: Outcome = { ok: false, reason: "busy", status: 429 };
const gone: Outcome = { ok: false, reason: "gone", status: 410 };

function start(change: Partial<World> = {}) {
  Object.assign(world, {
    mode: "on", phones: [phone(1)], preferences: { sms_for_critical_only: false }, subscriptions: [], webPushWorks: true, apple: () => accepted, failing: null, rows: [],
    queries: [], sent: [], texts: [], emails: [], reports: [],
  } satisfies World, change);
}
const deliver = () => deliverToIphones(request, { urgency: "important" }, CORRELATION);
const logged = () => world.queries.filter(({ sql }) => /into notification_deliveries/.test(sql)).map(({ params }) => params);
const cleared = () => world.queries.filter(({ sql }) => /update app_devices/.test(sql)).map(({ params }) => params);

test("every one of the person's phones is sent to, with what the sender asks for and no title", async () => {
  start({ phones: [phone(1), { ...phone(2), environment: "sandbox" }] });
  assert.deepEqual(await deliver(), { attempted: 2, accepted: 2, failed: 0, acceptedRecentlySeen: 2 });
  const alert = { type: "ride_matched", callerBody: request.body, organizationId: COMMUNITY, urgency: "important", correlationId: CORRELATION };
  assert.deepEqual(world.sent, [
    { target: { deviceId: phone(1).device_id, token: phone(1).token, environment: "production", seenRecently: true }, alert },
    { target: { deviceId: phone(2).device_id, token: phone(2).token, environment: "sandbox", seenRecently: true }, alert },
  ]);
  assert.equal(world.queries[0].params[0], PERSON);
});

test("each phone gets one row in the delivery log, with no token and no words", async () => {
  const outcomes: Outcome[] = [accepted, busy, gone, { ok: false, reason: "refused", status: 403 }, { ok: false, reason: "unreachable" }];
  start({ phones: [1, 2, 3, 4, 5].map(phone), apple: ({ target }) => outcomes[Number(target.deviceId.slice(-1)) - 1] });
  assert.deepEqual(await deliver(), { attempted: 5, accepted: 1, failed: 4, acceptedRecentlySeen: 1 });
  const row = (n: number, status: string, apnsId: string | null, metadata: object) => [PERSON, COMMUNITY, "ride_matched", phone(n).device_id, apnsId, status, JSON.stringify(metadata), "important", CORRELATION];
  assert.deepEqual(logged().sort((a, b) => String(a[3]).localeCompare(String(b[3]))), [
    row(1, "accepted", "apple-made-this", { provider: "apns" }),
    row(2, "failed", null, { provider: "apns", reason: "busy" }),
    row(3, "revoked", null, { provider: "apns", reason: "gone" }),
    row(4, "failed", null, { provider: "apns", reason: "refused" }),
    row(5, "failed", null, { provider: "apns", reason: "unreachable" }),
  ]);
  assert.doesNotMatch(JSON.stringify(logged()), /(\d)\1{63}|Juniper|Sample/);
  assert.deepEqual(world.reports, []);
});

test("each phone's row has the ID its own send had, and they share the correlation ID", async () => {
  start({ phones: [phone(1), phone(2)], apple: ({ target }) => ({ ok: true, apnsId: `sent-to-${target.deviceId.slice(-1)}` }) });
  await deliver();
  assert.deepEqual(logged().map((params) => [params[4], params[8]]), [["sent-to-1", CORRELATION], ["sent-to-2", CORRELATION]]);
});

test("a gone answer forgets that phone's token, only the one that was sent to, and no other phone's", async () => {
  start({ phones: [phone(1), phone(2)], apple: ({ target }) => target.token === phone(1).token ? gone : accepted });
  assert.deepEqual(await deliver(), { attempted: 2, accepted: 1, failed: 1, acceptedRecentlySeen: 1 });
  assert.deepEqual(cleared(), [[phone(1).device_id, phone(1).token]]);
});

test("phones are sent to together, so a slow one doesn't hold up the next", async () => {
  let answer = (_: Outcome) => {};
  const slow = new Promise<Outcome>((resolve) => { answer = resolve; });
  start({ phones: [phone(1), phone(2)], apple: ({ target }) => target.token === phone(1).token ? slow : accepted });
  const delivering = deliver();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(world.sent.length, 2);
  answer(accepted);
  assert.equal((await delivering).accepted, 2);
});

test("with Apple push off, or with nobody named, nothing is looked up or sent", async () => {
  start({ mode: "off" });
  assert.deepEqual(await deliver(), NO_IPHONES);
  start();
  assert.deepEqual(await deliverToIphones({ ...request, personId: null }, { urgency: "important" }, CORRELATION), NO_IPHONES);
  assert.deepEqual([world.queries, world.sent], [[], []]);
});

test("a failure on our side never escapes, is reported once and says nothing about anyone", async () => {
  const cases: [string, Partial<World>, object][] = [
    ["finding the phones", { failing: /from app_devices/ }, { attempted: 1, accepted: 0, failed: 1, acceptedRecentlySeen: 0 }],
    ["the sender", { apple: () => { throw new Error(`Bad token ${phone(1).token}`); } }, { attempted: 2, accepted: 0, failed: 2, acceptedRecentlySeen: 0 }],
    ["forgetting a token", { apple: () => gone, failing: /update app_devices/ }, { attempted: 2, accepted: 0, failed: 2, acceptedRecentlySeen: 0 }],
    // Apple has the alert, so it isn't sent again as a text.
    ["the delivery log", { failing: /into notification_deliveries/ }, { attempted: 2, accepted: 2, failed: 0, acceptedRecentlySeen: 2 }],
  ];
  for (const [what, change, counts] of cases) {
    start({ phones: [phone(1), phone(2)], ...change });
    assert.deepEqual(await deliver(), counts, what);
    assert.equal(world.reports.length, 1, what);
    const { message, stack, cause } = world.reports[0];
    assert.doesNotMatch(`${message} ${stack} ${cause}`, /(\d)\1{63}|Juniper|Sample|Failing row|0000-4000/, what);
  }
});

// The router

/** What the router answers for ride_matched when no push arrives, with the iPhone counts apart. */
const fellBack = (push: object) => ({
  correlationId: CORRELATION, notificationType: "ride_matched", urgency: "important",
  plan: { pushAllowed: true, emailAllowed: true, smsAllowed: true, smsImmediate: false, smsFallback: true, emailAlways: false },
  push,
  email: { attempted: true, accepted: true, skipped: false },
  messaging: { attempted: true, accepted: true, sid: "SM1", estimatedCostCents: 1 },
});
const pushArrived = (push: object) => ({ ...fellBack(push), email: { attempted: false, accepted: false, skipped: false }, messaging: { attempted: false, accepted: false } });

test("an iPhone that got the alert means no text and no email", async () => {
  start();
  assert.deepEqual(await routeNotification(request), pushArrived({ attempted: 1, accepted: 1, failed: 0, iphones: { attempted: 1, accepted: 1, failed: 0, acceptedRecentlySeen: 1 } }));
  assert.deepEqual([world.sent.length, world.texts, world.emails], [1, [], []]);
});

test("when Apple can't take it, the text and the email go as if there were no push", async () => {
  for (const apple of [() => busy, () => gone, () => { throw new Error("no"); }]) {
    start({ apple });
    assert.deepEqual(await routeNotification(request), fellBack({ attempted: 1, accepted: 0, failed: 1, iphones: { attempted: 1, accepted: 0, failed: 1, acceptedRecentlySeen: 0 } }));
    assert.equal(world.texts[0].body, request.body);
    assert.equal(world.emails[0].subject, request.title);
  }
});

test("an iPhone that hasn't been used for days still gets the alert, and the text and the email go too", async () => {
  start({ phones: [stalePhone(1)] });
  assert.deepEqual(await routeNotification(request), fellBack({ attempted: 1, accepted: 1, failed: 0, iphones: { attempted: 1, accepted: 1, failed: 0, acceptedRecentlySeen: 0 } }));
  assert.deepEqual([world.sent.length, world.texts.length, world.emails.length], [1, 1, 1]);
  assert.deepEqual(logged().map((params) => params[5]), ["accepted"]);
  // A type that's never texted falls back to the email alone.
  start({ phones: [stalePhone(1)] });
  await routeNotification({ ...request, notificationType: "driver_offer" });
  assert.deepEqual([world.texts.length, world.emails.length], [0, 1]);
  // The email waits for Apple's answer even when the text doesn't.
  start({ phones: [stalePhone(1)] });
  await routeNotification({ ...request, notificationType: "last_minute_cancellation" });
  assert.deepEqual([world.texts.length, world.emails.length], [1, 1]);
});

test("one iPhone in use among old ones means no text and no email, but only if it got the alert", async () => {
  start({ phones: [stalePhone(1), phone(2)] });
  assert.deepEqual(await routeNotification(request), pushArrived({ attempted: 2, accepted: 2, failed: 0, iphones: { attempted: 2, accepted: 2, failed: 0, acceptedRecentlySeen: 1 } }));
  start({ phones: [stalePhone(1), phone(2)], apple: ({ target }) => target.token === phone(2).token ? busy : accepted });
  assert.deepEqual(await routeNotification(request), fellBack({ attempted: 2, accepted: 1, failed: 1, iphones: { attempted: 2, accepted: 1, failed: 1, acceptedRecentlySeen: 0 } }));
});

test("web push counts as it always did beside an iPhone that hasn't been used for days", async () => {
  start({ phones: [stalePhone(1)], subscriptions: [{ endpoint: "one" }] });
  assert.deepEqual(await routeNotification(request), pushArrived({ attempted: 2, accepted: 2, failed: 0, iphones: { attempted: 1, accepted: 1, failed: 0, acceptedRecentlySeen: 0 } }));
});

test("a type the app has no screen for never goes to an iPhone, and the email goes as if there were none", async () => {
  for (const notificationType of ["credential_expiring", "event_proposal_submitted", "event_proposal_decision"]) {
    for (const subscriptions of [[], [{ endpoint: "one" }]]) {
      start({ phones: [], subscriptions });
      const withoutPhone = await routeNotification({ ...request, notificationType });
      start({ subscriptions });
      assert.deepEqual(await routeNotification({ ...request, notificationType }), withoutPhone, notificationType);
      assert.equal(world.emails.length, subscriptions.length ? 0 : 1, notificationType);
      assert.deepEqual([world.sent, logged()], [[], []]);
      assert.ok(!world.queries.some(({ sql }) => /from app_devices/.test(sql)), "no phone is even looked up");
    }
  }
});

test("both kinds of push are added up, and either one counts as delivered", async () => {
  start({ subscriptions: [{ endpoint: "one" }, { endpoint: "two" }], apple: () => busy });
  assert.deepEqual(await routeNotification(request), pushArrived({ attempted: 3, accepted: 2, failed: 1, iphones: { attempted: 1, accepted: 0, failed: 1, acceptedRecentlySeen: 0 } }));
  start({ subscriptions: [{ endpoint: "one" }], webPushWorks: false });
  assert.deepEqual(await routeNotification(request), pushArrived({ attempted: 2, accepted: 1, failed: 1, iphones: { attempted: 1, accepted: 1, failed: 0, acceptedRecentlySeen: 1 } }));
});

test("with no iPhone, or with Apple push off, the answer is what it always was", async () => {
  for (const change of [{ phones: [] }, { mode: "off" as const }]) {
    start(change);
    assert.deepEqual(await routeNotification(request), fellBack({ attempted: 0, accepted: 0, failed: 0, iphones: NO_IPHONES }));
    start({ ...change, subscriptions: [{ endpoint: "one" }] });
    assert.deepEqual(await routeNotification(request), pushArrived({ attempted: 1, accepted: 1, failed: 0, iphones: NO_IPHONES }));
    assert.deepEqual([world.sent, logged()], [[], []]);
  }
});

test("push turned off, a type that's never pushed and a community-wide alert send nothing to Apple", async () => {
  start({ preferences: { push_enabled: false } });
  assert.deepEqual((await routeNotification(request)).push, { attempted: 0, accepted: 0, failed: 0, iphones: NO_IPHONES });
  start({ preferences: { reminder_push_enabled: false } });
  await routeNotification({ ...request, notificationType: "reminder_24h" });
  await routeNotification({ ...request, notificationType: "otp" });
  await routeNotification({ ...request, personId: null });
  assert.deepEqual(world.sent, []);
});

test("an immediate text doesn't wait for Apple, and the counts and the email still do", async () => {
  for (const [notificationType, outcome] of [["driver_arriving", accepted], ["last_minute_cancellation", busy]] as const) {
    const { apple, answer } = slowApple();
    start({ apple });
    const routing = routeNotification({ ...request, notificationType });
    await settle();
    assert.deepEqual([world.sent.length, world.texts.length, world.emails.length], [1, 1, 0], notificationType);
    answer(outcome);
    const { push, messaging } = await routing;
    const counts = { attempted: 1, accepted: Number(outcome.ok), failed: Number(!outcome.ok) };
    assert.deepEqual(push, { ...counts, iphones: { ...counts, acceptedRecentlySeen: counts.accepted } });
    assert.equal(messaging.accepted, true);
    assert.equal(world.texts.length, 1);
    assert.equal(world.emails.length, notificationType === "last_minute_cancellation" ? 1 : 0);
  }
});

test("a fallback text waits to hear whether an iPhone got the alert", async () => {
  for (const outcome of [accepted, busy]) {
    const { apple, answer } = slowApple();
    start({ apple });
    const routing = routeNotification(request);
    await settle();
    assert.deepEqual([world.sent.length, world.texts.length], [1, 0]);
    answer(outcome);
    await routing;
    assert.equal(world.texts.length, outcome.ok ? 0 : 1);
  }
});

// Callers that write down whether the person was told

const reached: [string, Partial<World>, boolean][] = [
  ["an iPhone in use", {}, true],
  ["only an iPhone that hasn't been used for days", { phones: [stalePhone(1)] }, false],
  ["a browser beside one", { phones: [stalePhone(1)], subscriptions: [{ endpoint: "one" }] }, true],
  ["nothing", { phones: [] }, false],
];
const NO_EMAIL_OR_TEXT = { email_enabled: false, sms_enabled: false };

test("a ride match isn't marked as told to a driver whose only iPhone hasn't been used for days", async () => {
  for (const [what, change, told] of reached) {
    start({ preferences: NO_EMAIL_OR_TEXT, rows: [[/select route_assist_notify/, [{ route_assist_notify: true }]], [/select dr\.\*/, [{ id: "match" }]]], ...change });
    assert.deepEqual((await notifyRouteAssistMatches(COMMUNITY, PERSON)).map((one) => one.delivered), [told], what);
    assert.equal(world.queries.find(({ sql }) => /set notified_at=case/.test(sql))?.params[1], told, what);
  }
});

test("a member isn't marked as told their community is gone when their only iPhone hasn't been used for days", async () => {
  for (const [what, change, told] of reached) {
    start({
      preferences: NO_EMAIL_OR_TEXT,
      rows: [[/from organizations where/, [{ id: COMMUNITY, name: "Sample", slug: "sample" }]], [/select distinct p\.id/, [{ id: PERSON, other_active_org_count: 1 }]], [/into organization_decommissions\s/, [{ id: "removal" }]]],
      ...change,
    });
    await requestOrganizationDecommission({ organizationId: COMMUNITY, confirmation: "sample", reason: "Test" });
    assert.equal(world.queries.find(({ sql }) => /set notification_status=\$2/.test(sql))?.params[1], told ? "sent" : "partial", what);
  }
});

// The test alert

const identity = { sessionId: "00000000-0000-4000-8000-00000000000d", personId: PERSON };
const problemFrom = (error: any) => [error.code, error.message];
const refusal = async () => problemFrom(await sendTestAlert(identity).then(() => assert.fail("it was sent"), (error) => error));

test("a test alert goes to the phone that asked, whatever the person's push setting", async () => {
  start({ preferences: { push_enabled: false } });
  assert.deepEqual(await sendTestAlert(identity), { sent: true });
  assert.deepEqual([world.queries[0].params[0], world.queries[0].params[2]], [PERSON, identity.sessionId]);
  const [{ target, alert }] = world.sent;
  assert.equal(target.deviceId, phone(1).device_id);
  assert.deepEqual({ ...alert, correlationId: "" }, { type: "platform_test", callerBody: "", organizationId: null, urgency: "important", correlationId: "" });
  assert.equal(logged().length, 1);
  assert.deepEqual(logged()[0].slice(0, 6), [PERSON, null, "platform_test", phone(1).device_id, "apple-made-this", "accepted"]);
});

test("a test alert that can't be sent says why in plain words", async () => {
  start({ phones: [] });
  assert.deepEqual(await refusal(), ["not_allowed", "Turn On Alerts on This iPhone First"]);
  start({ phones: [], mode: "off" });
  assert.deepEqual(await refusal(), ["not_allowed", "Turn On Alerts on This iPhone First"]);
  start({ mode: "off" });
  assert.deepEqual(await refusal(), ["unavailable", "Alerts Are Not Turned On for This Server Yet"]);
  assert.deepEqual(world.sent, []);
  for (const reason of ["busy", "refused", "unreachable"] as const) {
    start({ apple: () => ({ ok: false, reason }) });
    assert.deepEqual(await refusal(), ["unavailable", "Apple Did Not Accept the Test Alert. Try Again in a Minute."], reason);
    assert.deepEqual(cleared(), []);
  }
  start({ apple: () => gone });
  assert.deepEqual(await refusal(), ["not_allowed", "This iPhone Needs to Turn Alerts On Again"]);
  assert.deepEqual(cleared(), [[phone(1).device_id, phone(1).token]]);
});
