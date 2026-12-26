import crypto from "node:crypto";
import http2 from "node:http2";
import type { AddressInfo } from "node:net";
import { test, expect, request, type APIRequestContext } from "@playwright/test";
import { deliverToIphones, iphonesFor } from "../src/lib/apns-delivery";
import { alertSettingsResponse, deviceResponse, devicesResponse, testAlertResponse } from "../src/lib/api-v1/schemas";
import { sendTestAlert } from "../src/lib/api-v1/test-alert";
import { clearPushTokensOf } from "../src/lib/api-v1/push-token";
import { GET as alertSettingsRoute } from "../src/app/api/v1/alert-settings/route";
import type { SessionIdentity } from "../src/lib/auth";
import { updateNotificationPreferences } from "../src/lib/notification-preferences";
import { routeNotification } from "../src/lib/notification-router";
import { setManagedStudentAccountAccess, updateManagedStudentSettings } from "../src/lib/onboarding";
import { processPrivacyMaintenance } from "../src/lib/privacy-maintenance";
import { bearer, createV1Seeds } from "./v1-seeds";

// Request API only: these tests never open a browser page. They need a session
// and not the app gate, so they pass with the gate open or closed.
const baseURL = process.env.E2E_BASE_URL || "http://127.0.0.1:3000";
const runId = `e2e-v1-alerts-${Date.now()}-${crypto.randomBytes(4).toString("hex")}`;
const PATH = "/api/v1/devices/current/push-token";

test.skip(!process.env.DATABASE_URL || !(process.env.AUTH_SECRET || process.env.DATA_ENCRYPTION_KEY), "DATABASE_URL and AUTH_SECRET are required");

const seeds = createV1Seeds();
const { pool, createdPeople, personIdFor, seedOrganization, seedAccount, seedAppSession, seedWebSession } = seeds;

type Phone = { account: string; token: string; deviceId: string };

let api: APIRequestContext;
let org = "";

test.beforeAll(async () => {
  api = await request.newContext({ baseURL });
  org = await seedOrganization(runId);
});

test.afterAll(async () => {
  await api?.dispose();
  await seeds.remove();
  await pool.end();
});

/** Made up, in the shape Apple uses. */
const newPushToken = () => crypto.randomBytes(32).toString("hex");
const webCookie = (token: string) => ({ cookie: `bw_session=${token}` });

/** An account of its own, signed in on a phone. */
async function seedPhone(who: string): Promise<Phone> {
  const account = await seedAccount(`${who} ${runId}`, org);
  return { account, ...(await seedAppSession(account, `${who}'s iPhone`)) };
}

const register = (phone: { token: string }, pushToken: string, environment = "production") =>
  api.put(PATH, { headers: bearer(phone.token), data: { token: pushToken, environment } });

/** A phone that has registered a push token. */
async function seedPhoneWithAlerts(who: string) {
  const phone = await seedPhone(who);
  const pushToken = newPushToken();
  expect((await register(phone, pushToken)).status()).toBe(200);
  return { ...phone, pushToken };
}

const storedOn = async (deviceId: string) =>
  (await pool.query("select apns_token,apns_environment,apns_token_updated_at,alerts_enabled from app_devices where id=$1", [deviceId])).rows[0];
const holders = async (pushToken: string) =>
  (await pool.query("select id from app_devices where apns_token=$1", [pushToken])).rows.map((row) => row.id as string);
const NOTHING_STORED = { apns_token: null, apns_environment: null, apns_token_updated_at: null, alerts_enabled: false };

test("a phone turns its alerts on and off, and no answer holds the token", async () => {
  const phone = await seedPhone("Alerts Parent");
  const other = await seedAppSession(phone.account, "Other iPhone");
  const pushToken = newPushToken();

  const on = await register(phone, pushToken, "sandbox");
  expect(on.status()).toBe(200);
  expect(on.headers()["cache-control"]).toBe("no-store, private");
  const body = await on.json();
  expect(deviceResponse.parse(body)).toEqual(body);
  expect(body.device).toMatchObject({ id: phone.deviceId, current: true, signedIn: true, alertsOn: true });
  const stored = await storedOn(phone.deviceId);
  expect(stored).toMatchObject({ apns_token: pushToken, apns_environment: "sandbox", alerts_enabled: true });
  expect(Math.abs(Date.now() - stored.apns_token_updated_at.getTime())).toBeLessThan(60_000);

  const listed = await (await api.get("/api/v1/devices", { headers: bearer(other.token) })).json();
  expect(devicesResponse.parse(listed)).toEqual(listed);
  expect(Object.fromEntries(listed.devices.map((d: { id: string; alertsOn: boolean }) => [d.id, d.alertsOn]))).toEqual({ [phone.deviceId]: true, [other.deviceId]: false });
  const web = webCookie((await seedWebSession(phone.account)).token);
  const onWebsite = await (await api.get("/api/auth/devices", { headers: web })).json();
  const exported = await (await api.get("/api/v1/account/export", { headers: bearer(phone.token) })).json();
  expect(exported.appDevices.map((d: { label: string; alertsOn: boolean }) => [d.label, d.alertsOn])).toEqual([["Alerts Parent's iPhone", true], ["Other iPhone", false]]);
  for (const answer of [body, listed, onWebsite, exported]) {
    expect(JSON.stringify(answer)).not.toContain(pushToken);
    expect(JSON.stringify(answer)).not.toContain("apns");
  }
  const audits = await pool.query("select metadata::text as metadata from audit_events where actor_person_id=$1", [await personIdFor(phone.account)]);
  expect(audits.rows.map((row) => row.metadata).join()).not.toContain(pushToken);

  const off = await api.delete(PATH, { headers: bearer(phone.token) });
  expect(off.status()).toBe(200);
  const offBody = await off.json();
  expect(deviceResponse.parse(offBody)).toEqual(offBody);
  expect(offBody.device).toMatchObject({ id: phone.deviceId, alertsOn: false });
  expect(await storedOn(phone.deviceId)).toEqual(NOTHING_STORED);
  // Turning them off again changes nothing.
  expect((await api.delete(PATH, { headers: bearer(phone.token) })).status()).toBe(200);
});

test("a new token replaces the phone's old one", async () => {
  const phone = await seedPhoneWithAlerts("Changing Token");
  const next = newPushToken();
  expect((await register(phone, next)).status()).toBe(200);
  expect((await storedOn(phone.deviceId)).apns_token).toBe(next);
  expect(await holders(phone.pushToken)).toEqual([]);
  // The same one again is fine.
  expect((await register(phone, next)).status()).toBe(200);
});

test("alerts aren't on for a phone that has a token but switched them off", async () => {
  const phone = await seedPhoneWithAlerts("Switched Off");
  await pool.query("update app_devices set alerts_enabled=false where id=$1", [phone.deviceId]);
  const { devices } = await (await api.get("/api/v1/devices", { headers: bearer(phone.token) })).json();
  expect(devices[0].alertsOn).toBe(false);
});

test("a token the request can't hold is refused without repeating it, and stores nothing", async () => {
  const phone = await seedPhone("Bad Token");
  const bad = newPushToken().toUpperCase().replace(/^./, "A");
  const res = await register(phone, bad);
  expect(res.status()).toBe(400);
  expect(await res.json()).toEqual({ error: { code: "bad_request", message: "Check what you entered and try again." } });
  expect(await storedOn(phone.deviceId)).toEqual(NOTHING_STORED);
});

test("a phone that changes hands stops alerting the first account when the second registers", async () => {
  const first = await seedPhoneWithAlerts("First Parent");
  const second = await seedPhone("Second Parent");
  expect((await register(second, first.pushToken)).status()).toBe(200);
  expect(await storedOn(first.deviceId)).toEqual(NOTHING_STORED);
  expect(await holders(first.pushToken)).toEqual([second.deviceId]);
  const { devices } = await (await api.get("/api/v1/devices", { headers: bearer(first.token) })).json();
  expect(devices[0].alertsOn).toBe(false);
});

test("phones registering the same token, or swapping two, at the same moment all get an answer and it has one holder", async () => {
  const phones = await Promise.all(["Race One", "Race Two", "Race Three", "Race Four"].map(seedPhone));
  const [one, two] = [newPushToken(), newPushToken()];
  for (let round = 0; round < 3; round++) {
    const answers = await Promise.all(phones.map((phone, i) => register(phone, (i + round) % 2 ? one : two)));
    expect(answers.map((res) => res.status())).toEqual([200, 200, 200, 200]);
    expect(await holders(one)).toHaveLength(1);
    expect(await holders(two)).toHaveLength(1);
  }
});

test("signing out in the app leaves no token", async () => {
  const phone = await seedPhoneWithAlerts("Signing Out");
  expect((await api.delete("/api/v1/session", { headers: bearer(phone.token) })).status()).toBe(200);
  expect(await storedOn(phone.deviceId)).toEqual(NOTHING_STORED);
});

test("a token sent while the phone is signing out never outlives the sign-in", async () => {
  for (let round = 0; round < 5; round++) {
    const phone = await seedPhone(`Leaving ${round}`);
    const [sent, signedOut] = await Promise.all([register(phone, newPushToken()), api.delete("/api/v1/session", { headers: bearer(phone.token) })]);
    expect(signedOut.status()).toBe(200);
    expect([200, 401]).toContain(sent.status());
    expect(await storedOn(phone.deviceId)).toEqual(NOTHING_STORED);
  }
});

test("signing out clears a token that was saved while the sign-out waited", async () => {
  const phone = await seedPhone("Late Token");
  const holder = await pool.connect();
  try {
    // What registering does, stopped just before it's saved.
    await holder.query("BEGIN");
    await holder.query("select 1 from auth_sessions where device_id=$1 for update", [phone.deviceId]);
    await holder.query("update app_devices set apns_token=$2,apns_environment='production',apns_token_updated_at=now(),alerts_enabled=true where id=$1", [phone.deviceId, newPushToken()]);
    const signedOut = api.delete("/api/v1/session", { headers: bearer(phone.token) });
    await expect.poll(async () => (await pool.query("select 1 from pg_stat_activity where wait_event_type='Lock' and query like '%app_signed_out%'")).rowCount).toBeGreaterThan(0);
    await holder.query("COMMIT");
    expect((await signedOut).status()).toBe(200);
  } finally {
    await holder.query("ROLLBACK").catch(() => {});
    holder.release();
  }
  expect(await storedOn(phone.deviceId)).toEqual(NOTHING_STORED);
});

test("removing a phone, on the website or in the app, leaves no token", async () => {
  const fromWebsite = await seedPhoneWithAlerts("Removed On Website");
  const web = webCookie((await seedWebSession(fromWebsite.account)).token);
  expect((await api.delete(`/api/auth/devices/${fromWebsite.deviceId}`, { headers: web })).status()).toBe(200);
  expect(await storedOn(fromWebsite.deviceId)).toEqual(NOTHING_STORED);

  const fromApp = await seedPhoneWithAlerts("Removed In App");
  expect((await api.delete(`/api/v1/devices/${fromApp.deviceId}`, { headers: bearer(fromApp.token) })).status()).toBe(200);
  expect(await storedOn(fromApp.deviceId)).toEqual(NOTHING_STORED);
});

/** A student with a sign-in of their own, on a phone with alerts, and the parent who manages it. */
async function seedStudentPhone(who: string) {
  const parentId = await personIdFor(await seedAccount(`${who} Parent ${runId}`, org));
  await pool.query("insert into household_members(household_id,person_id,household_role,can_manage_household) select household_id,id,'manager',true from people where id=$1", [parentId]);
  const student = await pool.query("insert into people(household_id,display_name,person_type,age_band,status) select household_id,$1,'minor','13_17','active' from people where id=$2 returning id", [`${who} Student ${runId}`, parentId]);
  const studentId = student.rows[0].id as string;
  createdPeople.push(studentId);
  await pool.query("insert into household_members(household_id,person_id,household_role) select household_id,id,'student' from people where id=$1", [studentId]);
  await pool.query("insert into guardian_relationships(guardian_person_id,minor_person_id) values($1,$2)", [parentId, studentId]);
  await pool.query("insert into guardian_consents(minor_person_id,guardian_person_id,consent_type,status) values($1,$2,'platform_minor_use','active')", [studentId, parentId]);
  const account = await pool.query("insert into user_accounts(person_id,status,onboarding_completed_at) values($1,'active',now()) returning id", [studentId]);
  const phone = await seedAppSession(account.rows[0].id, `${who} iPhone`);
  expect((await register(phone, newPushToken())).status()).toBe(200);
  return { parentId, studentId, ...phone };
}

test("a parent turning off a student's sign-in, or ending consent, leaves no token", async () => {
  const off = await seedStudentPhone("Turned Off");
  await setManagedStudentAccountAccess({ managerPersonId: off.parentId, studentPersonId: off.studentId, email: `${crypto.randomUUID()}@example.invalid`, enabled: false });
  expect(await storedOn(off.deviceId)).toEqual(NOTHING_STORED);

  const ended = await seedStudentPhone("Consent Ended");
  await updateManagedStudentSettings({ managerPersonId: ended.parentId, studentPersonId: ended.studentId, studentApprovalRequired: false, requireVerifiedPickup: false, guardianConsentGranted: false });
  expect(await storedOn(ended.deviceId)).toEqual(NOTHING_STORED);
});

test("the upkeep job clears the token of a phone whose sign-in ran out, and of no other", async () => {
  const expired = await seedPhoneWithAlerts("Expired");
  const idle = await seedPhoneWithAlerts("Idle");
  const working = await seedPhoneWithAlerts("Working");
  await pool.query("update auth_sessions set expires_at=now()-interval '1 minute' where device_id=$1", [expired.deviceId]);
  await pool.query("update auth_sessions set last_seen_at=now()-interval '400 days' where device_id=$1", [idle.deviceId]);
  await processPrivacyMaintenance();
  expect(await storedOn(expired.deviceId)).toEqual(NOTHING_STORED);
  expect(await storedOn(idle.deviceId)).toEqual(NOTHING_STORED);
  expect(await holders(working.pushToken)).toEqual([working.deviceId]);
});

test("deleting the account leaves no token", async () => {
  const phone = await seedPhoneWithAlerts("Deleted Account");
  const asked = await api.post("/api/v1/account/deletion", { headers: bearer(phone.token), data: { confirmation: "DELETE MY ACCOUNT" } });
  expect(asked.status()).toBe(200);
  await pool.query("update privacy_requests set scheduled_for=now()-interval '1 minute' where user_account_id=$1", [phone.account]);
  await processPrivacyMaintenance();
  expect((await pool.query("select 1 from user_accounts where id=$1", [phone.account])).rowCount).toBe(0);
  expect(await storedOn(phone.deviceId)).toBeUndefined();
  expect(await holders(phone.pushToken)).toEqual([]);
});

test("deleting the account of a guardian who gave a student's only consent signs the student out and leaves no token", async () => {
  const locked = await seedStudentPhone("Only Consent");
  const kept = await seedStudentPhone("Two Consents");
  for (const { parentId, studentId } of [locked, kept]) {
    // A second guardian who can manage the student and the household, so nothing blocks the deletion.
    const secondId = await personIdFor(await seedAccount(`Second Guardian ${studentId} ${runId}`, org));
    await pool.query("insert into household_members(household_id,person_id,household_role,can_manage_household) select household_id,$2,'manager',true from people where id=$1", [parentId, secondId]);
    await pool.query("insert into guardian_relationships(guardian_person_id,minor_person_id) values($1,$2)", [secondId, studentId]);
    if (studentId === kept.studentId) await pool.query("insert into guardian_consents(minor_person_id,guardian_person_id,consent_type,status) values($1,$2,'platform_minor_use','active')", [studentId, secondId]);
    const email = await pool.query("insert into emails(person_id,normalized_email,visibility) values($1,$2,'hidden') returning id", [studentId, `${crypto.randomUUID()}@example.invalid`]);
    await pool.query("insert into managed_student_account_access(person_id,login_email_id,enabled,authorized_by_guardian_person_id,authorized_at) values($1,$2,true,$3,now())", [studentId, email.rows[0].id, parentId]);
    const parent = await seedAppSession((await pool.query("select id from user_accounts where person_id=$1", [parentId])).rows[0].id);
    const asked = await api.post("/api/v1/account/deletion", { headers: bearer(parent.token), data: { confirmation: "DELETE MY ACCOUNT" } });
    expect(asked.status()).toBe(200);
    await pool.query("update privacy_requests set scheduled_for=now()-interval '1 minute' where person_id=$1", [parentId]);
  }
  await processPrivacyMaintenance();
  for (const { parentId } of [locked, kept]) expect((await pool.query("select status from people where id=$1", [parentId])).rows[0].status).toBe("deleted");

  const endedAt = async (deviceId: string) => (await pool.query("select revoked_at from auth_sessions where device_id=$1", [deviceId])).rows[0].revoked_at;
  expect(await endedAt(locked.deviceId)).not.toBeNull();
  expect(await storedOn(locked.deviceId)).toEqual(NOTHING_STORED);
  expect(await endedAt(kept.deviceId)).toBeNull();
  expect((await storedOn(kept.deviceId)).alerts_enabled).toBe(true);
  expect((await api.get("/api/v1/devices", { headers: bearer(kept.token) })).status()).toBe(200);
});

test("a phone whose sign-in ran out doesn't show alerts on, even while its token waits to be cleared", async () => {
  const expired = await seedPhoneWithAlerts("Ran Out");
  const asking = await seedAppSession(expired.account, "Asking iPhone");
  const web = webCookie((await seedWebSession(expired.account)).token);
  for (const change of ["expires_at=now()-interval '1 minute'", "expires_at=now()+interval '1 day',last_seen_at=now()-interval '400 days'"]) {
    await pool.query(`update auth_sessions set ${change} where device_id=$1`, [expired.deviceId]);
    expect(await holders(expired.pushToken)).toEqual([expired.deviceId]);
    for (const res of [await api.get("/api/v1/devices", { headers: bearer(asking.token) }), await api.get("/api/auth/devices", { headers: web })]) {
      expect((await res.json()).devices.find((d: { id: string }) => d.id === expired.deviceId)).toMatchObject({ signedIn: false, alertsOn: false });
    }
    const exported = await (await api.get("/api/v1/account/export", { headers: bearer(asking.token) })).json();
    expect(exported.appDevices.map((d: { alertsOn: boolean }) => d.alertsOn)).toEqual([false, false]);
  }
});

test("a phone that isn't an iPhone can't turn alerts on or off, and stores nothing", async () => {
  const phone = await seedPhone("Android Parent");
  await pool.query("update app_devices set platform='android' where id=$1", [phone.deviceId]);
  await pool.query("update auth_sessions set client_kind='android' where device_id=$1", [phone.deviceId]);
  for (const res of [await register(phone, newPushToken()), await api.delete(PATH, { headers: bearer(phone.token) })]) {
    expect(res.status()).toBe(400);
    expect(await res.json()).toEqual({ error: { code: "bad_request", message: "Alerts on This Kind of Phone Are Not Ready Yet" } });
  }
  expect(await storedOn(phone.deviceId)).toEqual(NOTHING_STORED);
});

test("clearing a person's tokens locks their phones in ID order, the same as registering", async () => {
  const account = await seedAccount(`Two Phones ${runId}`, org);
  // The higher ID is stored first, so taking them as they come would lock it first.
  const tail = crypto.randomUUID().slice(8);
  const [higher, lower] = [`ffffffff${tail}`, `00000000${tail}`];
  for (const id of [higher, lower]) await pool.query("insert into app_devices(id,user_account_id,platform,label,apns_token,apns_environment,alerts_enabled) values($1,$2,'ios','Test iPhone',$3,'production',true)", [id, account, newPushToken()]);
  const holder = await pool.connect();
  const clearing = await pool.connect();
  let cleared: Promise<unknown> | null = null;
  try {
    await holder.query("BEGIN");
    await holder.query("select 1 from app_devices where id=$1 for update", [lower]);
    await clearing.query("BEGIN");
    const { pid } = (await clearing.query("select pg_backend_pid() as pid")).rows[0];
    cleared = clearPushTokensOf(clearing, await personIdFor(account));
    await expect.poll(async () => (await pool.query("select wait_event_type from pg_stat_activity where pid=$1", [pid])).rows[0].wait_event_type).toBe("Lock");
    // It waits for the lower one without holding the higher one.
    await holder.query("select 1 from app_devices where id=$1 for update nowait", [higher]);
  } finally {
    await holder.query("ROLLBACK");
    await cleared;
    await clearing.query("COMMIT");
    holder.release();
    clearing.release();
  }
  for (const id of [higher, lower]) expect(await storedOn(id)).toEqual(NOTHING_STORED);
});

test("the push token routes need an app sign-in", async () => {
  const phone = await seedPhoneWithAlerts("Kept Token");
  const web = (await seedWebSession(phone.account)).token;
  for (const headers of [{}, bearer(web), webCookie(web), webCookie(phone.token)] as Record<string, string>[]) {
    for (const res of [await api.put(PATH, { headers, data: { token: newPushToken(), environment: "production" } }), await api.delete(PATH, { headers })]) {
      expect(res.status()).toBe(401);
      expect((await res.json()).error.code).toBe("not_signed_in");
    }
  }
  expect(await holders(phone.pushToken)).toEqual([phone.deviceId]);
});

test("the 21st push token change in a minute is refused, counted for each account", async () => {
  test.skip(!process.env.REDIS_URL, "needs Redis");
  test.setTimeout(120_000);
  const secondsLeft = 60 - (Date.now() / 1000) % 60;
  if (secondsLeft < 30) await new Promise((resolve) => setTimeout(resolve, (secondsLeft + 0.5) * 1000));
  const busy = await seedPhone("Busy Phone");
  const sibling = await seedAppSession(busy.account, "Sibling iPhone");
  // Both routes and all of the account's phones share the count.
  for (let i = 0; i < 20; i++) expect((i % 2 ? await api.delete(PATH, { headers: bearer(sibling.token) }) : await register(busy, newPushToken())).status()).toBe(200);
  const before = await storedOn(busy.deviceId);
  for (const res of [await register(busy, newPushToken()), await api.delete(PATH, { headers: bearer(sibling.token) })]) {
    expect(res.status()).toBe(429);
    expect((await res.json()).error.code).toBe("too_many_requests");
    expect(Number(res.headers()["retry-after"])).toBeGreaterThan(0);
  }
  expect(await storedOn(busy.deviceId)).toEqual(before);
  expect((await register(await seedPhone("Calm Phone"), newPushToken())).status()).toBe(200);
  expect((await api.get("/api/v1/devices", { headers: bearer(busy.token) })).status()).toBe(200);
});

/** The device IDs an alert for this person would go to. */
const alerted = async (account: string) => (await iphonesFor(await personIdFor(account))).map((phone) => phone.deviceId);

test("an alert goes to a person's own signed-in iPhones with alerts on, newest first and ten at most", async () => {
  const phone = await seedPhoneWithAlerts("Alerted Parent");
  const stranger = await seedPhoneWithAlerts("Somebody Else");
  const second = await seedAppSession(phone.account, "Second iPhone");
  const pushToken = newPushToken();
  await register(second, pushToken, "sandbox");
  expect(await iphonesFor(await personIdFor(phone.account))).toEqual([
    { deviceId: second.deviceId, token: pushToken, environment: "sandbox", seenRecently: true },
    { deviceId: phone.deviceId, token: phone.pushToken, environment: "production", seenRecently: true },
  ]);
  expect(await alerted(stranger.account)).toEqual([stranger.deviceId]);

  const more = [];
  for (let i = 0; i < 9; i++) {
    more.unshift(await seedAppSession(phone.account, `iPhone ${i}`));
    await register(more[0], newPushToken());
  }
  expect(await alerted(phone.account)).toEqual([...more.map((one) => one.deviceId), second.deviceId]);
});

test("a phone counts as recently seen for 3 days after its own app session was last used", async () => {
  const phone = await seedPhoneWithAlerts("Quiet Parent");
  const personId = await personIdFor(phone.account);
  const seen = async (ago: string) => {
    await pool.query("update auth_sessions set last_seen_at=now()-$2::interval where device_id=$1", [phone.deviceId, ago]);
    return (await iphonesFor(personId)).map((one) => one.seenRecently);
  };
  expect(await seen("2 days 23 hours 59 minutes")).toEqual([true]);
  expect(await seen("3 days 1 minute")).toEqual([false]);
  // Only a working app session on that same phone says anything about it.
  const other = await seedAppSession(phone.account, "Newer iPhone");
  await register(other, newPushToken());
  await seedWebSession(phone.account);
  expect(await iphonesFor(personId)).toMatchObject([{ deviceId: other.deviceId, seenRecently: true }, { deviceId: phone.deviceId, seenRecently: false }]);
  await pool.query(
    `insert into auth_sessions(user_account_id,token_hash,expires_at,last_seen_at,revoked_at,client_kind,device_id)
     select user_account_id,$2,expires_at,now(),now(),client_kind,device_id from auth_sessions where device_id=$1`,
    [phone.deviceId, crypto.randomBytes(32).toString("hex")]
  );
  expect(await iphonesFor(personId)).toMatchObject([{ deviceId: other.deviceId, seenRecently: true }, { deviceId: phone.deviceId, seenRecently: false }]);
});

test("an alert never goes to a phone or a person that couldn't use the app now", async () => {
  // Each leaves the token on the row, as a phone nothing has tidied up yet would.
  const changes: [string, string][] = [
    ["session revoked", "update auth_sessions set revoked_at=now() where device_id=$1"],
    ["session expired", "update auth_sessions set expires_at=now()-interval '1 minute' where device_id=$1"],
    ["session idle", "update auth_sessions set last_seen_at=now()-interval '400 days' where device_id=$1"],
    ["session of another kind of app", "update auth_sessions set client_kind='android' where device_id=$1"],
    ["no session", "delete from auth_sessions where device_id=$1"],
    ["phone removed", "update app_devices set revoked_at=now() where id=$1"],
    ["alerts off", "update app_devices set alerts_enabled=false where id=$1"],
    ["no token", "update app_devices set apns_token=null where id=$1"],
    ["not an iPhone", "update app_devices set platform='android' where id=$1"],
    ["account not active", "update user_accounts set status='deleting' where id=(select user_account_id from app_devices where id=$1)"],
    ["person not active", "update people set status='inactive' where id=(select ua.person_id from user_accounts ua join app_devices d on d.user_account_id=ua.id where d.id=$1)"],
  ];
  for (const [what, change] of changes) {
    const phone = await seedPhoneWithAlerts(`Left Out ${what}`);
    expect(await alerted(phone.account), what).toEqual([phone.deviceId]);
    expect((await pool.query(change, [phone.deviceId])).rowCount, what).toBe(1);
    expect(await alerted(phone.account), what).toEqual([]);
  }
});

test("an alert goes to a managed student only while their sign-in and a consent are on", async () => {
  const student = await seedStudentPhone("Alerted Student");
  const reached = async () => (await iphonesFor(student.studentId)).length;
  // Not managed: sign-in asks for no consent, so neither does this.
  expect(await reached()).toBe(1);
  const email = await pool.query("insert into emails(person_id,normalized_email,visibility) values($1,$2,'hidden') returning id", [student.studentId, `${crypto.randomUUID()}@example.invalid`]);
  await pool.query("insert into managed_student_account_access(person_id,login_email_id,enabled,authorized_by_guardian_person_id,authorized_at) values($1,$2,true,$3,now())", [student.studentId, email.rows[0].id, student.parentId]);
  expect(await reached()).toBe(1);
  await pool.query("update managed_student_account_access set enabled=false where person_id=$1", [student.studentId]);
  expect(await reached()).toBe(0);
  await pool.query("update managed_student_account_access set enabled=true where person_id=$1", [student.studentId]);
  await pool.query("update guardian_consents set status='revoked' where minor_person_id=$1", [student.studentId]);
  expect(await reached()).toBe(0);
  await pool.query("update guardian_consents set status='active',consent_type='another_kind' where minor_person_id=$1", [student.studentId]);
  expect(await reached()).toBe(0);
});

/** Apple push settings with a key made here. Nothing is sent with them: every test that uses them brings its own sender. */
async function withAppleOn(run: () => Promise<void>) {
  const key = crypto.generateKeyPairSync("ec", { namedCurve: "prime256v1" }).privateKey.export({ type: "pkcs8", format: "pem" }).toString();
  const settings = { APNS_MODE: "on", APNS_KEY_ID: "KEY1234567", APNS_PRIVATE_KEY: key, APPLE_TEAM_ID: "ABCDE12345", IOS_BUNDLE_ID: "club.bandwagon.app" };
  const saved = Object.keys(settings).map((name) => [name, process.env[name]] as const);
  Object.assign(process.env, settings);
  try {
    await run();
  } finally {
    for (const [name, value] of saved) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  }
}

const deliveriesTo = async (personId: string) => (await pool.query("select * from notification_deliveries where person_id=$1 order by id", [personId])).rows;

test("a dead token is forgotten unless the phone has a new one, and each phone gets a row in the log", async () => {
  const dead = await seedPhoneWithAlerts("Dead Token");
  const changed = await seedAppSession(dead.account, "Changed iPhone");
  await register(changed, newPushToken());
  const working = await seedAppSession(dead.account, "Working iPhone");
  await register(working, newPushToken());
  const personId = await personIdFor(dead.account);
  const next = newPushToken();
  const correlationId = crypto.randomUUID();

  await withAppleOn(async () => {
    const counts = await deliverToIphones({ notificationType: "ride_matched", title: "Juniper Example", body: "Juniper Example at 12 Sample Street", personId, organizationId: org }, { urgency: "important" }, correlationId, {
      async send({ deviceId }) {
        if (deviceId === working.deviceId) return { ok: true, apnsId: "apple-made-this" };
        // This one registers a new token while Apple is answering about the old one.
        if (deviceId === changed.deviceId) await register(changed, next);
        return { ok: false, reason: "gone", status: 410 };
      },
    });
    expect(counts).toEqual({ attempted: 3, accepted: 1, failed: 2, acceptedRecentlySeen: 1 });
  });

  expect(await storedOn(dead.deviceId)).toEqual(NOTHING_STORED);
  expect(await storedOn(changed.deviceId)).toMatchObject({ apns_token: next, alerts_enabled: true });
  expect((await storedOn(working.deviceId)).alerts_enabled).toBe(true);

  const rows = await deliveriesTo(personId);
  expect(Object.fromEntries(rows.map((row) => [row.destination_ref, [row.status, row.provider_message_id, row.metadata]]))).toEqual({
    [dead.deviceId]: ["revoked", null, { provider: "apns", reason: "gone" }],
    [changed.deviceId]: ["revoked", null, { provider: "apns", reason: "gone" }],
    [working.deviceId]: ["accepted", "apple-made-this", { provider: "apns" }],
  });
  for (const row of rows) expect(row).toMatchObject({ organization_id: org, notification_type: "ride_matched", channel: "push", urgency: "important", correlation_id: correlationId });
  expect(JSON.stringify(rows)).not.toMatch(/Juniper|Sample|[0-9a-f]{64}/);
});

test("a driver on the way reaches the phone through the real router and sender, and Apple hears nothing personal", async () => {
  const phone = await seedPhoneWithAlerts("Juniper Example");
  const personId = await personIdFor(phone.account);
  // Stands in for Apple on this computer. The sender's own way of connecting is used, pointed here.
  const seen: { path: string; headers: string; body: string }[] = [];
  const apple = http2.createServer();
  apple.on("stream", (stream, headers) => {
    let body = "";
    stream.setEncoding("utf8");
    stream.on("data", (chunk) => { body += chunk; });
    stream.on("end", () => {
      seen.push({ path: String(headers[":path"]), headers: JSON.stringify(headers), body });
      stream.respond({ ":status": 200, "apns-id": "apple-made-this" });
      stream.end();
    });
  });
  await new Promise<void>((resolve) => apple.listen(0, "127.0.0.1", resolve));
  const realConnect = http2.connect;
  const asked: string[] = [];
  const clients: http2.ClientHttp2Session[] = [];
  http2.connect = ((authority: string) => {
    asked.push(authority);
    const client = realConnect(`http://127.0.0.1:${(apple.address() as AddressInfo).port}`);
    clients.push(client);
    return client;
  }) as typeof http2.connect;
  try {
    await withAppleOn(async () => {
      const result = await routeNotification({
        notificationType: "driver_arriving", title: "Juniper Example's Ride", body: "Your driver is on the way.", url: "/rides/juniper-at-12-sample-street", personId, organizationId: org,
      });
      expect(result.push).toEqual({ attempted: 1, accepted: 1, failed: 0, iphones: { attempted: 1, accepted: 1, failed: 0, acceptedRecentlySeen: 1 } });
    });
  } finally {
    http2.connect = realConnect;
    for (const client of clients) client.destroy();
    await new Promise((resolve) => apple.close(resolve));
  }
  expect(asked).toEqual(["https://api.push.apple.com"]);
  expect(seen).toHaveLength(1);
  expect(seen[0].path).toBe(`/3/device/${phone.pushToken}`);
  expect(JSON.parse(seen[0].body)).toEqual({ aps: { alert: { title: "Driver Update", body: "Your driver is on the way." }, sound: "default" }, t: "driver_arriving", o: org });
  expect(seen[0].headers + seen[0].body).not.toMatch(/juniper|sample|\/rides/i);
  for (const ours of [personId, phone.account, phone.deviceId]) expect(seen[0].headers + seen[0].body).not.toContain(ours);
  expect((await deliveriesTo(personId)).map((row) => [row.destination_ref, row.notification_type, row.status, row.provider_message_id])).toEqual([[phone.deviceId, "driver_arriving", "accepted", "apple-made-this"]]);
});

const TEST_ALERT = "/api/v1/alert-settings/test";
const askForTest = (phone: { token: string }) => api.post(TEST_ALERT, { headers: bearer(phone.token) });

test("a test alert goes to the phone that's asking and to no other", async () => {
  const phone = await seedPhoneWithAlerts("Testing Parent");
  const other = await seedAppSession(phone.account, "Newer iPhone");
  await register(other, newPushToken());
  const personId = await personIdFor(phone.account);
  await pool.query("insert into notification_preferences(person_id,push_enabled) values($1,false)", [personId]);
  const { id: sessionId } = (await pool.query("select id from auth_sessions where device_id=$1", [phone.deviceId])).rows[0];
  const sentTo: string[] = [];
  await withAppleOn(async () => {
    const answer = await sendTestAlert({ sessionId, personId }, { send: async ({ deviceId }) => { sentTo.push(deviceId); return { ok: true, apnsId: "apple-made-this" }; } });
    expect(testAlertResponse.parse(answer)).toEqual({ sent: true });
  });
  expect(sentTo).toEqual([phone.deviceId]);
  expect((await deliveriesTo(personId)).map((row) => [row.destination_ref, row.notification_type, row.status])).toEqual([[phone.deviceId, "platform_test", "accepted"]]);
});

test("a test alert is refused for a phone with alerts off, and on a server that can't send any", async () => {
  const off = await seedPhone("Test With Alerts Off");
  // Another of the person's phones having alerts on doesn't help this one.
  await register(await seedAppSession(off.account, "Other iPhone"), newPushToken());
  const refused = await askForTest(off);
  expect(refused.status()).toBe(403);
  expect(await refused.json()).toEqual({ error: { code: "not_allowed", message: "Turn On Alerts on This iPhone First" } });

  // The server these tests run against has no Apple key.
  const on = await seedPhoneWithAlerts("Test With Apple Off");
  const unavailable = await askForTest(on);
  expect(unavailable.status()).toBe(503);
  expect(unavailable.headers()["cache-control"]).toBe("no-store, private");
  expect(await unavailable.json()).toEqual({ error: { code: "unavailable", message: "Alerts Are Not Turned On for This Server Yet" } });
  expect(await deliveriesTo(await personIdFor(on.account))).toEqual([]);

  const web = (await seedWebSession(on.account)).token;
  for (const headers of [{}, bearer(web), webCookie(web)] as Record<string, string>[]) expect((await api.post(TEST_ALERT, { headers })).status()).toBe(401);
});

test("the 4th test alert in an hour is refused, counted for each account", async () => {
  test.skip(!process.env.REDIS_URL, "needs Redis");
  test.setTimeout(120_000);
  const secondsLeft = 3600 - (Date.now() / 1000) % 3600;
  if (secondsLeft < 30) await new Promise((resolve) => setTimeout(resolve, (secondsLeft + 0.5) * 1000));
  const phone = await seedPhoneWithAlerts("Eager Tester");
  const sibling = await seedAppSession(phone.account, "Sibling iPhone");
  for (const [one, status] of [[phone, 503], [sibling, 403], [phone, 503]] as const) expect((await askForTest(one)).status()).toBe(status);
  for (const one of [phone, sibling]) {
    const res = await askForTest(one);
    expect(res.status()).toBe(429);
    expect((await res.json()).error.code).toBe("too_many_requests");
    expect(Number(res.headers()["retry-after"])).toBeGreaterThan(0);
  }
  expect((await askForTest(await seedPhoneWithAlerts("Calm Tester"))).status()).toBe(503);
});

const SETTINGS = "/api/v1/alert-settings";
const DEFAULT_SWITCHES = { push: true, email: true, text: true, textCriticalOnly: true, reminderPush: true, reminderEmail: false, reminderText: false };
const inCommunity = (phone: { token: string }, organizationId = org) => ({ ...bearer(phone.token), "x-bandwagon-organization": organizationId });

async function readSettings(phone: { token: string }, organizationId = org) {
  const res = await api.get(SETTINGS, { headers: inCommunity(phone, organizationId) });
  expect(res.status()).toBe(200);
  expect(res.headers()["cache-control"]).toBe("no-store, private");
  const body = await res.json();
  expect(alertSettingsResponse.parse(body)).toEqual(body);
  return body;
}

const changeSettings = (phone: { token: string }, data: unknown, organizationId = org) =>
  api.put(SETTINGS, { headers: inCommunity(phone, organizationId), data: data as object });

const savedRows = async (personId: string) =>
  (await pool.query("select organization_id,push_enabled,email_enabled,sms_enabled from notification_preferences where person_id=$1 order by created_at", [personId])).rows;

test("a member reads the defaults, and whether this phone and the server can get alerts", async () => {
  const phone = await seedPhone("Settings Reader");
  expect(await readSettings(phone)).toEqual({ settings: DEFAULT_SWITCHES, thisPhone: { alertsOn: false }, serverReady: false, recent: [] });
  expect(await savedRows(await personIdFor(phone.account))).toEqual([]);
});

test("this phone's alerts are its own, and not another phone's on the account", async () => {
  const off = await seedPhone("This Phone");
  const on = await seedAppSession(off.account, "Other iPhone");
  expect((await register(on, newPushToken())).status()).toBe(200);
  expect((await readSettings(off)).thisPhone).toEqual({ alertsOn: false });
  expect((await readSettings(on)).thisPhone).toEqual({ alertsOn: true });
  expect((await (await changeSettings(on, { email: false })).json()).thisPhone).toEqual({ alertsOn: true });
});

test("a change moves the switches that were sent and leaves the rest, in that community only", async () => {
  const second = await seedOrganization(`${runId}-second`);
  const phone = await seedPhone("Settings Changer");
  const personId = await personIdFor(phone.account);
  await pool.query("insert into memberships(organization_id,person_id,role,status,membership_source) values($1,$2,'member','active','e2e')", [second, personId]);

  const res = await changeSettings(phone, { text: false });
  expect(res.status()).toBe(200);
  const body = await res.json();
  expect(alertSettingsResponse.parse(body)).toEqual(body);
  expect(body.settings).toEqual({ ...DEFAULT_SWITCHES, text: false });
  expect((await (await changeSettings(phone, { reminderEmail: true, textCriticalOnly: false })).json()).settings)
    .toEqual({ ...DEFAULT_SWITCHES, text: false, reminderEmail: true, textCriticalOnly: false });
  expect((await readSettings(phone)).settings).toEqual({ ...DEFAULT_SWITCHES, text: false, reminderEmail: true, textCriticalOnly: false });
  expect((await readSettings(phone, second)).settings).toEqual(DEFAULT_SWITCHES);
  expect(await savedRows(personId)).toEqual([{ organization_id: org, push_enabled: true, email_enabled: true, sms_enabled: false }]);

  // The website's own settings page reads the same row.
  const web = webCookie((await seedWebSession(phone.account)).token);
  const onWebsite = await (await api.get(`/api/notification-preferences?organizationId=${org}`, { headers: web })).json();
  expect(onWebsite.preferences).toMatchObject({ sms_enabled: false, reminder_email_enabled: true, sms_for_critical_only: false });
});

test("a change the request can't hold is refused and saves nothing", async () => {
  const phone = await seedPhone("Bad Change");
  for (const data of [{}, { push: false, organizationId: org }, { pushEnabled: false }, { push: "false" }, { push: null }]) {
    const res = await changeSettings(phone, data);
    expect(res.status(), JSON.stringify(data)).toBe(400);
    expect(await res.json()).toEqual({ error: { code: "bad_request", message: "Check what you entered and try again." } });
  }
  expect(await savedRows(await personIdFor(phone.account))).toEqual([]);
});

test("another community is refused, and so is no community or no app sign-in", async () => {
  const other = await seedOrganization(`${runId}-other`);
  const phone = await seedPhone("Wrong Community");
  for (const res of [await api.get(SETTINGS, { headers: inCommunity(phone, other) }), await changeSettings(phone, { push: false }, other)]) {
    expect(res.status()).toBe(403);
    expect((await res.json()).error.code).toBe("not_allowed");
  }
  expect((await api.get(SETTINGS, { headers: bearer(phone.token) })).status()).toBe(400);
  const web = (await seedWebSession(phone.account)).token;
  for (const headers of [{}, bearer(web), webCookie(web)] as Record<string, string>[]) {
    expect((await api.get(SETTINGS, { headers: { ...headers, "x-bandwagon-organization": org } })).status()).toBe(401);
  }
  expect(await savedRows(await personIdFor(phone.account))).toEqual([]);
});

test("recent alerts are the person's own, from any community, newest first and twenty at most", async () => {
  const phone = await seedPhone("Recent Reader");
  const stranger = await seedPhone("Recent Stranger");
  const personId = await personIdFor(phone.account);
  const add = (person: string, organizationId: string | null, type: string, minutesAgo: number) => pool.query(
    `insert into notification_deliveries(person_id,organization_id,notification_type,channel,destination_ref,provider_message_id,status,estimated_cost_cents,metadata,created_at)
     values($1,$2,$3,'sms','+19725550100','SM-private',$4,0.79,'{"note":"private"}',now()-($5||' minutes')::interval)`,
    [person, organizationId, type, "sent", String(minutesAgo)]
  );
  for (let i = 1; i <= 21; i++) await add(personId, i === 1 ? null : org, `type_${i}`, i);
  await add(await personIdFor(stranger.account), org, "somebody_elses", 0);

  const { recent } = await readSettings(phone);
  expect(recent.map((row: { type: string }) => row.type)).toEqual(Array.from({ length: 20 }, (_, i) => `type_${i + 1}`));
  expect(Object.keys(recent[0]).sort()).toEqual(["at", "channel", "status", "type"]);
  expect(recent[0]).toMatchObject({ channel: "sms", status: "sent" });
  expect((await readSettings(stranger)).recent.map((row: { type: string }) => row.type)).toEqual(["somebody_elses"]);
});

test("changes are counted for each account, 30 a minute", async () => {
  test.skip(!process.env.REDIS_URL, "needs Redis");
  test.setTimeout(120_000);
  const secondsLeft = 60 - (Date.now() / 1000) % 60;
  if (secondsLeft < 30) await new Promise((resolve) => setTimeout(resolve, (secondsLeft + 0.5) * 1000));
  const busy = await seedPhone("Busy Settings");
  const sibling = await seedAppSession(busy.account, "Sibling iPhone");
  for (let i = 0; i < 30; i++) expect((await changeSettings(i % 2 ? sibling : busy, { push: true })).status()).toBe(200);
  const refused = await changeSettings(sibling, { push: false });
  expect(refused.status()).toBe(429);
  expect((await refused.json()).error.code).toBe("too_many_requests");
  expect(Number(refused.headers()["retry-after"])).toBeGreaterThan(0);
  expect((await readSettings(busy)).settings.push).toBe(true);
  expect((await changeSettings(await seedPhone("Calm Settings"), { push: false })).status()).toBe(200);
});

/** Every stored switch of one row: a community's, or the one for no community. */
const storedSwitches = async (personId: string, organizationId: string | null) =>
  (await pool.query(
    `select push_enabled,email_enabled,sms_enabled,sms_for_critical_only,reminder_push_enabled,reminder_email_enabled,reminder_sms_enabled
       from notification_preferences where person_id=$1 and organization_id is not distinct from $2`,
    [personId, organizationId]
  )).rows;
const DEFAULT_COLUMNS = { push_enabled: true, email_enabled: true, sms_enabled: true, sms_for_critical_only: true, reminder_push_enabled: true, reminder_email_enabled: false, reminder_sms_enabled: false };

test("two changes at once, to a community's switches or to no community's, are both kept", async () => {
  const personId = await personIdFor(await seedAccount(`Two At Once ${runId}`, org));
  const identity = { personId, organizationIds: [org] } as SessionIdentity;
  for (const organizationId of [org, null]) {
    for (let round = 0; round < 25; round++) {
      // Every other round starts with no row, so the first write is raced too.
      if (round % 2) await pool.query("update notification_preferences set sms_enabled=true,email_enabled=true where person_id=$1", [personId]);
      else await pool.query("delete from notification_preferences where person_id=$1", [personId]);
      await Promise.all([
        updateNotificationPreferences(identity, { organizationId, smsEnabled: false }),
        updateNotificationPreferences(identity, { organizationId, emailEnabled: false }),
      ]);
      expect(await storedSwitches(personId, organizationId), `${organizationId ? "community" : "no community"}, round ${round}`)
        .toEqual([{ ...DEFAULT_COLUMNS, sms_enabled: false, email_enabled: false }]);
    }
  }
});

test("a change from the website makes the row from the defaults, then moves only what it names", async () => {
  const account = await seedAccount(`Website Changer ${runId}`, org);
  const personId = await personIdFor(account);
  const headers = webCookie((await seedWebSession(account)).token);
  for (const organizationId of [org, null]) {
    const save = async (change: Record<string, boolean>) => {
      const res = await api.post("/api/notification-preferences", { headers, data: { organizationId, ...change } });
      expect(res.status()).toBe(200);
      return (await res.json()).preferences;
    };
    const first = { ...DEFAULT_COLUMNS, sms_enabled: false };
    expect(await save({ smsEnabled: false })).toMatchObject(first);
    expect(await storedSwitches(personId, organizationId)).toEqual([first]);
    const second = { ...first, reminder_email_enabled: true, push_enabled: false };
    expect(await save({ reminderEmailEnabled: true, pushEnabled: false })).toMatchObject(second);
    expect(await storedSwitches(personId, organizationId)).toEqual([second]);
  }
});

test("the route says the server is ready once Apple push is set up", async () => {
  const phone = await seedPhone("Server Ready");
  // Called here and not over HTTP, because the settings are this process's and not the running server's.
  const serverReady = async () => {
    const res = await alertSettingsRoute(new Request(`${baseURL}${SETTINGS}`, { headers: inCommunity(phone) }), { params: Promise.resolve({}) });
    expect(res.status).toBe(200);
    return alertSettingsResponse.parse(await res.json()).serverReady;
  };
  await withAppleOn(async () => expect(await serverReady()).toBe(true));
  expect(await serverReady()).toBe(false);
});
