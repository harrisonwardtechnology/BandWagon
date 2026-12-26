import crypto from "node:crypto";
import { test, expect, request, type APIRequestContext } from "@playwright/test";
import { deviceResponse, devicesResponse } from "../src/lib/api-v1/schemas";
import { clearPushTokensOf } from "../src/lib/api-v1/push-token";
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
