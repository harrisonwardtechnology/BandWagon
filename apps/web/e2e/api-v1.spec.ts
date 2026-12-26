import crypto from "node:crypto";
import http from "node:http";
import { readFileSync } from "node:fs";
import Redis from "ioredis";
import { test, expect, request, type APIRequestContext, type APIResponse } from "@playwright/test";
import pg from "pg";
import { POST as websiteOtp } from "../src/app/api/auth/otp/route";
import { GET as appExport } from "../src/app/api/v1/account/export/route";
import { POST as appCodeRequest } from "../src/app/api/v1/auth/code/request/route";
import { POST as appCodeVerify } from "../src/app/api/v1/auth/code/verify/route";
import { POST as appClientErrors } from "../src/app/api/v1/client-errors/route";
import { DELETE as appDeviceRemoval } from "../src/app/api/v1/devices/[id]/route";
import { GET as appPing } from "../src/app/api/v1/ping/route";
import { POST as appPasskeyOptions } from "../src/app/api/v1/auth/passkey/options/route";
import { POST as appPasskeyVerify } from "../src/app/api/v1/auth/passkey/verify/route";
import { v1Routes } from "../src/lib/api-v1/openapi";
import * as schemas from "../src/lib/api-v1/schemas";
import { issueChallenge, markChallengeUsed, registerKey, verifyRequestAssertion } from "../src/lib/app-attest/store";
import { identityForSessionToken } from "../src/lib/auth";
import { requestOtp, verifyOtp } from "../src/lib/auth-service";
import { encryptSensitive, lookupHash } from "../src/lib/data-security";
import { getDb } from "../src/lib/db";
import { env } from "../src/lib/env";
import { finishPasskeyRegistration, finishPasskeySignIn, startPasskeyRegistration, startPasskeySignIn } from "../src/lib/passkeys";
import { getRedis } from "../src/lib/redis";
import { softAppKey, softPasskey } from "./soft-passkey";

// Request API only: these tests never open a browser page.
const { Pool } = pg;
const databaseUrl = process.env.DATABASE_URL;
const authSecret = process.env.AUTH_SECRET || process.env.DATA_ENCRYPTION_KEY;
const baseURL = process.env.E2E_BASE_URL || "http://127.0.0.1:3000";
// "closed" is the default, and how production runs today. See docs/TEST_AUTOMATION.md.
const appGateOpen = (process.env.E2E_EXPECT_APP_GATE || "closed") === "open";
const runId = `e2e-v1-${Date.now()}-${crypto.randomBytes(4).toString("hex")}`;
const slugA = `${runId}-a`;
const slugB = `${runId}-b`;

test.skip(!databaseUrl || !authSecret, "DATABASE_URL and AUTH_SECRET are required");

const pool = new Pool({ connectionString: databaseUrl, ssl: process.env.DATABASE_SSL === "true" ? { rejectUnauthorized: false } : false });
const createdOrganizations: string[] = [];
const createdPeople: string[] = [];
const createdHouseholds: string[] = [];
const createdChallenges: string[] = [];
let api: APIRequestContext;
let orgA = "";
let orgB = "";
let appTokenA = "";
let appTokenB = "";
let webTokenA = "";
let appTokenLimit = "";
let accountA = "";
let accountB = "";
let appTokenBoth = "";
let rideRequestA = "";
let rideRequestB = "";
let eventA = "";
let eventB = "";
let rideBothA = "";
let rideBothB = "";
let rideRequestBothA = "";
let rideRequestBothB = "";

function tokenHash(token: string) {
  return crypto.createHmac("sha256", authSecret!).update(`session:${token}`).digest("hex");
}

async function seedOrganization(slug: string) {
  const org = await pool.query(
    "insert into organizations(name,display_name,slug,status,discoverability,pickup_verification_mode) values($1,$1,$2,'active','unlisted','off') returning id",
    [`BandWagon ${slug}`, slug],
  );
  createdOrganizations.push(org.rows[0].id);
  return org.rows[0].id as string;
}

/** An active adult member of one community. Returns the user account id. */
async function seedAccount(displayName: string, organizationId: string) {
  const household = await pool.query("insert into households(name,status) values($1,'active') returning id", [`${displayName} Household`]);
  createdHouseholds.push(household.rows[0].id);
  const person = await pool.query("insert into people(household_id,display_name,person_type,status) values($1,$2,'adult','active') returning id", [household.rows[0].id, displayName]);
  createdPeople.push(person.rows[0].id);
  const account = await pool.query("insert into user_accounts(person_id,status,onboarding_completed_at) values($1,'active',now()) returning id", [person.rows[0].id]);
  await pool.query("insert into memberships(organization_id,person_id,role,status,membership_source) values($1,$2,'member','active','e2e')", [organizationId, person.rows[0].id]);
  return account.rows[0].id as string;
}

async function seedAppSession(userAccountId: string, label = "Test iPhone"): Promise<{ token: string; deviceId: string }> {
  const token = crypto.randomBytes(32).toString("base64url");
  const device = await pool.query("insert into app_devices(user_account_id,platform,label) values($1,'ios',$2) returning id", [userAccountId, label]);
  await pool.query("insert into auth_sessions(user_account_id,token_hash,expires_at,client_kind,device_id) values($1,$2,now()+interval '1 day','ios',$3)", [userAccountId, tokenHash(token), device.rows[0].id]);
  return { token, deviceId: device.rows[0].id };
}

async function seedWebSession(userAccountId: string): Promise<{ token: string }> {
  const token = crypto.randomBytes(32).toString("base64url");
  await pool.query("insert into auth_sessions(user_account_id,token_hash,expires_at) values($1,$2,now()+interval '1 day')", [userAccountId, tokenHash(token)]);
  return { token };
}

/** A student whose guardian turned on sign-in and gave consent, signed in on a phone. */
async function seedManagedStudentWithAppSession(organizationId: string): Promise<{ token: string; personId: string }> {
  const household = await pool.query("insert into households(name,status) values($1,'active') returning id", [`Student ${runId} Household`]);
  createdHouseholds.push(household.rows[0].id);
  const guardian = await pool.query("insert into people(household_id,display_name,person_type,status) values($1,$2,'adult','active') returning id", [household.rows[0].id, `Guardian ${runId}`]);
  const student = await pool.query("insert into people(household_id,display_name,person_type,age_band,status) values($1,$2,'minor','13_17','active') returning id", [household.rows[0].id, `Student ${runId}`]);
  const guardianId = guardian.rows[0].id;
  const personId = student.rows[0].id as string;
  createdPeople.push(guardianId, personId);
  const email = await pool.query("insert into emails(person_id,normalized_email,verified_at,visibility) values($1,$2,now(),'hidden') returning id", [personId, `student-${personId}@example.org`]);
  await pool.query("insert into managed_student_account_access(person_id,login_email_id,enabled,authorized_by_guardian_person_id) values($1,$2,true,$3)", [personId, email.rows[0].id, guardianId]);
  await pool.query("insert into guardian_consents(minor_person_id,guardian_person_id,consent_type,status) values($1,$2,'platform_minor_use','active')", [personId, guardianId]);
  await pool.query("insert into memberships(organization_id,person_id,role,status,membership_source) values($1,$2,'member','active','e2e')", [organizationId, personId]);
  const account = await pool.query("insert into user_accounts(person_id,status,onboarding_completed_at) values($1,'active',now()) returning id", [personId]);
  return { token: (await seedAppSession(account.rows[0].id, "Student iPhone")).token, personId };
}

type SeedCodeOptions = { consumed?: boolean; channel?: "web" | "app"; purpose?: "sign_in" | "sign_up" | "managed_student_claim"; address?: string; personId?: string };

/** A sign-in code the app asked for, sent to an account, or a decoy when there's no account. */
async function seedCode(userAccountId: string | null, options: SeedCodeOptions = {}) {
  const challengeId = crypto.randomUUID();
  const code = String(crypto.randomInt(100000, 1000000));
  const address = options.address ?? `code-${challengeId}@example.org`;
  const purpose = options.purpose ?? "sign_in";
  await pool.query(
    `insert into auth_otp_challenges(id,purpose,destination_type,identifier_lookup,destination_ciphertext,person_id,user_account_id,code_hash,expires_at,consumed_at,channel,signup_display_name,signup_birth_month,signup_birth_year)
     values($1,$2,'email',$3,$4,coalesce($5::uuid,(select person_id from user_accounts where id=$6)),$6,$7,now()+interval '10 minutes',case when $8 then now() end,$9,$10,$11,$12)`,
    [
      challengeId, purpose, address, encryptSensitive(address), options.personId ?? null, userAccountId, crypto.createHmac("sha256", authSecret!).update(`${challengeId}:${code}`).digest("hex"),
      options.consumed === true, options.channel ?? "app", ...(purpose === "sign_up" ? [`Newcomer ${runId}`, 1, 1980] : [null, null, null]),
    ],
  );
  createdChallenges.push(challengeId);
  return { challengeId, code, wrongCode: code === "100000" ? "100001" : "100000", address };
}

const personIdFor = async (userAccountId: string) => (await pool.query("select person_id from user_accounts where id=$1", [userAccountId])).rows[0].person_id as string;

async function seedEvent(organizationId: string, title: string) {
  const event = await pool.query("insert into events(organization_id,title,starts_at) values($1,$2,now()+interval '1 day') returning id", [organizationId, title]);
  return event.rows[0].id as string;
}

async function seedRideRequest(organizationId: string, eventId: string, userAccountId: string) {
  const personId = await personIdFor(userAccountId);
  const rideRequest = await pool.query(
    "insert into ride_requests(organization_id,event_id,requester_person_id,passenger_person_id,direction,created_via) values($1,$2,$3,$3,'to_event','user') returning id",
    [organizationId, eventId, personId],
  );
  return rideRequest.rows[0].id as string;
}

/** A confirmed carpool for one ride request, with an accepted offer from a driver in that community. */
async function seedRide(organizationId: string, eventId: string, rideRequestId: string, driverAccountId: string) {
  const driverId = await personIdFor(driverAccountId);
  await pool.query("insert into driver_profiles(person_id,default_capacity,status,willing_by_default) values($1,4,'active',true)", [driverId]);
  await pool.query("insert into driver_organization_settings(organization_id,driver_person_id,status,default_capacity,willing_by_default) values($1,$2,'active',4,true)", [organizationId, driverId]);
  const offer = await pool.query("insert into ride_offers(ride_request_id,driver_person_id,seats_offered,status) values($1,$2,3,'accepted') returning id", [rideRequestId, driverId]);
  const ride = await pool.query(
    "insert into rides(organization_id,event_id,ride_request_id,accepted_offer_id,driver_person_id) values($1,$2,$3,$4,$5) returning id",
    [organizationId, eventId, rideRequestId, offer.rows[0].id, driverId],
  );
  await pool.query("insert into ride_passengers(ride_id,person_id,ride_request_id) select $1,passenger_person_id,id from ride_requests where id=$2 on conflict do nothing", [ride.rows[0].id, rideRequestId]);
  await pool.query("update ride_requests set status='matched' where id=$1", [rideRequestId]);
  return ride.rows[0].id as string;
}

const bearer = (token: string) => ({ authorization: `Bearer ${token}` });

test.beforeAll(async () => {
  api = await request.newContext({ baseURL });
  orgA = await seedOrganization(slugA);
  orgB = await seedOrganization(slugB);
  accountA = await seedAccount(`Adult A ${runId}`, orgA);
  accountB = await seedAccount(`Adult B ${runId}`, orgB);
  const accountLimit = await seedAccount(`Adult Limit ${runId}`, orgA);
  appTokenA = (await seedAppSession(accountA)).token;
  appTokenB = (await seedAppSession(accountB)).token;
  webTokenA = (await seedWebSession(accountA)).token;
  appTokenLimit = (await seedAppSession(accountLimit)).token;

  // Rides for the dashboard: family A and family B each wait for a ride in their own community,
  // and one person in both communities rides with family A in one and family B in the other.
  const accountBoth = await seedAccount(`Adult Both ${runId}`, orgA);
  await pool.query("insert into memberships(organization_id,person_id,role,status,membership_source) values($1,$2,'member','active','e2e')", [orgB, await personIdFor(accountBoth)]);
  appTokenBoth = (await seedAppSession(accountBoth)).token;
  eventA = await seedEvent(orgA, `Practice A ${runId}`);
  eventB = await seedEvent(orgB, `Practice B ${runId}`);
  rideRequestA = await seedRideRequest(orgA, eventA, accountA);
  rideRequestB = await seedRideRequest(orgB, eventB, accountB);
  rideRequestBothA = await seedRideRequest(orgA, eventA, accountBoth);
  rideRequestBothB = await seedRideRequest(orgB, eventB, accountBoth);
  rideBothA = await seedRide(orgA, eventA, rideRequestBothA, accountA);
  rideBothB = await seedRide(orgB, eventB, rideRequestBothB, accountB);
});

test.afterAll(async () => {
  await pool.query("delete from auth_otp_challenges where id=any($1::uuid[]) or identifier_lookup like $2", [createdChallenges, `%${runId}@example.org`]);
  if (createdOrganizations.length) await pool.query("delete from organizations where id=any($1::uuid[])", [createdOrganizations]);
  if (createdPeople.length) await pool.query("delete from people where id=any($1::uuid[])", [createdPeople]);
  if (createdHouseholds.length) await pool.query("delete from households where id=any($1::uuid[])", [createdHouseholds]);
  await pool.end();
  await getDb()?.end();
  await forgetCounts();
  getRedis()?.disconnect();
  await api?.dispose();
});

test("an app token with its own community works", async () => {
  const res = await api.get("/api/v1/ping", { headers: { authorization: `Bearer ${appTokenA}`, "x-bandwagon-organization": orgA } });
  expect(res.status()).toBe(200);
  expect(await res.json()).toEqual({ ok: true, organizationId: orgA });
});

test("another community and a made-up community get the identical answer", async () => {
  const other = await api.get("/api/v1/ping", { headers: { authorization: `Bearer ${appTokenA}`, "x-bandwagon-organization": orgB } });
  const fake = await api.get("/api/v1/ping", { headers: { authorization: `Bearer ${appTokenA}`, "x-bandwagon-organization": "00000000-0000-4000-8000-000000000000" } });
  expect(other.status()).toBe(403);
  expect(fake.status()).toBe(403);
  expect(await other.text()).toBe(await fake.text());
});

test("a member of a community that isn't active gets the same answer as for a made-up one", async () => {
  const organizationId = await seedOrganization(`${runId}-suspended`);
  const { token } = await seedAppSession(await seedAccount(`Adult Suspended ${runId}`, organizationId));
  const ping = (id: string) => api.get("/api/v1/ping", { headers: { ...bearer(token), "x-bandwagon-organization": id } });
  expect((await ping(organizationId)).status()).toBe(200);
  const fake = await ping("00000000-0000-4000-8000-000000000000");
  expect(fake.status()).toBe(403);
  const fakeBody = await fake.text();
  for (const status of ["suspended", "pending", "decommissioning", "Active"]) {
    await pool.query("update organizations set status=$2 where id=$1", [organizationId, status]);
    const res = await ping(organizationId);
    expect(res.status(), status).toBe(403);
    expect(await res.text(), status).toBe(fakeBody);
  }
});

test("the community check holds in the other direction too", async () => {
  const own = await api.get("/api/v1/ping", { headers: { authorization: `Bearer ${appTokenB}`, "x-bandwagon-organization": orgB } });
  expect(await own.json()).toEqual({ ok: true, organizationId: orgB });
  const other = await api.get("/api/v1/ping", { headers: { authorization: `Bearer ${appTokenB}`, "x-bandwagon-organization": orgA } });
  expect(other.status()).toBe(403);
});

test("missing community header is a bad request", async () => {
  const res = await api.get("/api/v1/ping", { headers: { authorization: `Bearer ${appTokenA}` } });
  expect(res.status()).toBe(400);
  expect((await res.json()).error.code).toBe("bad_request");
});

test("a website token is refused as a bearer token", async () => {
  const res = await api.get("/api/v1/ping", { headers: { authorization: `Bearer ${webTokenA}`, "x-bandwagon-organization": orgA } });
  expect(res.status()).toBe(401);
});

test("an app token is refused as a website cookie", async () => {
  const res = await api.get("/api/auth/session", { headers: { cookie: `bw_session=${appTokenA}` } });
  expect(res.status()).toBe(401);
});

test("cookies alone never sign in to v1, and a support cookie is ignored", async () => {
  const cookieOnly = await api.get("/api/v1/ping", { headers: { cookie: `bw_session=${webTokenA}`, "x-bandwagon-organization": orgA } });
  expect(cookieOnly.status()).toBe(401);
  const withSupport = await api.get("/api/v1/ping", { headers: { authorization: `Bearer ${appTokenA}`, cookie: "bw_support=anything", "x-bandwagon-organization": orgA } });
  expect(await withSupport.json()).toEqual({ ok: true, organizationId: orgA });
});

test("a support cookie doesn't block v1 writes, and still blocks every other API write", async () => {
  // ping only has GET, so a write that isn't blocked is a bad request.
  const v1Write = await api.post("/api/v1/ping", { headers: { cookie: "bw_support=anything" }, data: {} });
  expect(v1Write.status()).toBe(400);
  expect(v1Write.headers()["x-bandwagon-support-mode"]).toBeUndefined();

  const siteWrite = await api.post("/api/product", { headers: { cookie: "bw_support=anything" }, data: {} });
  expect(siteWrite.status()).toBe(403);
  expect(siteWrite.headers()["x-bandwagon-support-mode"]).toBe("read-only");
  expect(await siteWrite.json()).toEqual({ error: "Support Mode is read-only. End Support Mode before making changes." });
});

test("a v1 path can't be used to reach another API route past the support block", async () => {
  // Sent raw, because fetch clients tidy these paths before sending them.
  const { hostname, port } = new URL(baseURL);
  for (const path of ["/api/v1/../product", "/api/v1/%2e%2e/product", "/api/v1/..%2fproduct", "/api/v1/..%2Fproduct"]) {
    const status = await new Promise<number>((resolve, reject) => {
      const req = http.request({ hostname, port, path, method: "POST", headers: { cookie: "bw_support=anything", "content-type": "application/json" } }, (res) => { res.resume(); resolve(res.statusCode || 0); });
      req.on("error", reject);
      req.end("{}");
    });
    // The product route itself would answer 401 here, because nobody is signed in.
    expect([403, 404, 405, 308], `${path} answered ${status}`).toContain(status);
  }
});

test("broken authorization headers are 401, never 500", async () => {
  for (const authorization of ["", "Bearer", "bearer abc", `Bearer ${"A".repeat(5000)}`]) {
    const res = await api.get("/api/v1/ping", { headers: { authorization, "x-bandwagon-organization": orgA } });
    expect(res.status()).toBe(401);
    expect((await res.json()).error.code).toBe("not_signed_in");
  }
});

test("good answers and problems both carry the private headers", async () => {
  const good = await api.get("/api/v1/ping", { headers: { authorization: `Bearer ${appTokenA}`, "x-bandwagon-organization": orgA } });
  const refused = await api.get("/api/v1/ping");
  expect([good.status(), refused.status()]).toEqual([200, 401]);
  for (const res of [good, refused]) {
    expect(res.headers()["cache-control"]).toBe("no-store, private");
    expect(res.headers()["x-robots-tag"]).toBe("noindex, nofollow");
  }
});

test("the per account limit answers 429 with retry-after", async () => {
  test.skip(!process.env.REDIS_URL, "needs Redis");
  test.setTimeout(90_000);
  // The limit counts by clock minute. Start early in one so all 125 calls land in it.
  const secondsLeft = 60 - (Date.now() / 1000) % 60;
  if (secondsLeft < 30) await new Promise((resolve) => setTimeout(resolve, (secondsLeft + 0.5) * 1000));
  let last: APIResponse | undefined;
  for (let i = 0; i < 125; i++) last = await api.get("/api/v1/ping", { headers: { authorization: `Bearer ${appTokenLimit}`, "x-bandwagon-organization": orgA } });
  expect(last!.status()).toBe(429);
  expect((await last!.json()).error.code).toBe("too_many_requests");
  expect(Number(last!.headers()["retry-after"])).toBeGreaterThan(0);
  // Another account in the same community isn't slowed down.
  const other = await api.get("/api/v1/ping", { headers: { authorization: `Bearer ${appTokenA}`, "x-bandwagon-organization": orgA } });
  expect(other.status()).toBe(200);
});

const gateClosed = { error: { code: "unavailable", message: "BandWagon for iPhone isn't available yet." } };

test("with the app gate closed, neither code route signs anyone in or starts a code", async () => {
  test.skip(appGateOpen, "the app gate is open in this run");
  const address = `gate-${runId}@example.org`;
  const { challengeId, code } = await seedCode(accountA);
  const asked = await api.post("/api/v1/auth/code/request", { data: { identifier: address } });
  const verified = await api.post("/api/v1/auth/code/verify", { data: { challengeId, code, device: { label: "Test iPhone", appVersion: "1.0.0" } } });
  for (const res of [asked, verified]) {
    expect(res.status()).toBe(503);
    expect(await res.json()).toEqual(gateClosed);
    expect(res.headers()["cache-control"]).toBe("no-store, private");
  }
  expect((await pool.query("select 1 from auth_otp_challenges where identifier_lookup=$1", [address])).rowCount).toBe(0);
  const untouched = await pool.query("select consumed_at,attempts from auth_otp_challenges where id=$1", [challengeId]);
  expect(untouched.rows[0]).toEqual({ consumed_at: null, attempts: 0 });
});

test("a code request answers with a challenge ID and nothing else, even for an unknown address", async () => {
  test.skip(!appGateOpen, "the app gate is closed in this run");
  const known = `known-${runId}@example.org`;
  await pool.query("insert into emails(person_id,normalized_email,verified_at,visibility) values((select person_id from user_accounts where id=$1),$2,now(),'hidden')", [accountA, known]);
  for (const identifier of [`nobody-${runId}@example.org`, known]) {
    const res = await api.post("/api/v1/auth/code/request", { data: { identifier } });
    expect(res.status()).toBe(200);
    expect(Object.keys(await res.json())).toEqual(["challengeId"]);
  }
});

test("the sixth code request in 15 minutes is a 429 with retry-after, account or not", async () => {
  test.skip(!appGateOpen, "the app gate is closed in this run");
  const known = `limit-known-${runId}@example.org`;
  await pool.query("insert into emails(person_id,normalized_email,verified_at,visibility) values((select person_id from user_accounts where id=$1),$2,now(),'hidden')", [accountA, known]);
  for (const identifier of [`limit-nobody-${runId}@example.org`, known]) {
    const ask = () => api.post("/api/v1/auth/code/request", { data: { identifier } });
    for (let i = 0; i < 5; i++) expect((await ask()).status()).toBe(200);
    const refused = await ask();
    expect(refused.status()).toBe(429);
    expect(await refused.json()).toEqual({ error: { code: "too_many_requests", message: "Too many verification requests. Try again shortly." } });
    const retryAfter = Number(refused.headers()["retry-after"]);
    expect(retryAfter).toBeGreaterThan(14 * 60);
    expect(retryAfter).toBeLessThanOrEqual(15 * 60);
  }
});

test("a code request with nothing usable in it is a bad request", async () => {
  test.skip(!appGateOpen, "the app gate is closed in this run");
  for (const data of [{}, [], { identifier: 7 }, { identifier: { a: 1 } }, { identifier: "not an address" }]) {
    const res = await api.post("/api/v1/auth/code/request", { data });
    expect(res.status()).toBe(400);
    expect((await res.json()).error.code).toBe("bad_request");
  }
});

test("a right code signs the phone in, once, with a cleaned device name", async () => {
  test.skip(!appGateOpen, "the app gate is closed in this run");
  const { challengeId, code } = await seedCode(accountA);
  const data = { challengeId, code, device: { label: "  Pat's\u0007 iPhone  ", appVersion: "<script>" } };
  const res = await api.post("/api/v1/auth/code/verify", { data });
  expect(res.status()).toBe(200);
  const body = await res.json();
  expect(Object.keys(body).sort()).toEqual(["expiresAt", "session", "token"]);
  expect(new Date(body.expiresAt).toISOString()).toBe(body.expiresAt);
  expect(new Date(body.expiresAt).getTime()).toBeGreaterThan(Date.now());
  expect(body.session.communities.map((c: { id: string }) => c.id)).toEqual([orgA]);
  expect(res.headers()["set-cookie"]).toBeUndefined();

  const session = await api.get("/api/v1/session", { headers: bearer(body.token) });
  expect(await session.json()).toEqual(body.session);
  const stored = await pool.query("select s.client_kind,d.platform,d.label,d.app_version from auth_sessions s join app_devices d on d.id=s.device_id where s.token_hash=$1", [tokenHash(body.token)]);
  expect(stored.rows).toEqual([{ client_kind: "ios", platform: "ios", label: "Pat's iPhone", app_version: null }]);

  const again = await api.post("/api/v1/auth/code/verify", { data });
  expect(again.status()).toBe(400);
  expect(await again.text()).not.toContain(body.token);
});

test("every code that doesn't work gets the identical answer, account or not", async () => {
  test.skip(!appGateOpen, "the app gate is closed in this run");
  const real = await seedCode(accountA);
  const decoy = await seedCode(null);
  // What's left when a code for a real account couldn't be delivered.
  const undelivered = await seedCode(accountA, { consumed: true });
  const attempts = [
    { challengeId: real.challengeId, code: real.wrongCode },
    { challengeId: decoy.challengeId, code: decoy.wrongCode },
    { challengeId: decoy.challengeId, code: decoy.code },
    { challengeId: undelivered.challengeId, code: undelivered.wrongCode },
    { challengeId: crypto.randomUUID(), code: "123456" },
    { challengeId: "not-a-uuid", code: "123456" },
    { challengeId: real.challengeId },
    {},
  ];
  for (const data of attempts) {
    const res = await api.post("/api/v1/auth/code/verify", { data });
    expect(res.status(), JSON.stringify(data)).toBe(400);
    expect(await res.json(), JSON.stringify(data)).toEqual({ error: { code: "bad_request", message: "That code didn't work. Check it, or ask for a new one." } });
  }
});

test("a student whose consent ended between the code and the sign-in gets no session", async () => {
  test.skip(!appGateOpen, "the app gate is closed in this run");
  const student = await seedManagedStudentWithAppSession(orgA);
  const account = (await pool.query("select id from user_accounts where person_id=$1", [student.personId])).rows[0].id as string;
  const { challengeId, code } = await seedCode(account);
  await pool.query("update guardian_consents set status='revoked',revoked_at=now() where minor_person_id=$1", [student.personId]);
  const res = await api.post("/api/v1/auth/code/verify", { data: { challengeId, code, device: { label: "Late iPhone", appVersion: "1.0.0" } } });
  expect(res.status()).toBe(400);
  expect(await res.text()).not.toContain("token");
  const left = await pool.query("select 1 from app_devices where user_account_id=$1 and label='Late iPhone' and revoked_at is null", [account]);
  expect(left.rowCount).toBe(0);
});

test("session lists only the person's own communities", async () => {
  const res = await api.get("/api/v1/session", { headers: bearer(appTokenA) });
  const body = await res.json();
  expect(res.status()).toBe(200);
  expect(body.communities.map((c: { id: string }) => c.id)).toEqual([orgA]);
  expect(JSON.stringify(body)).not.toContain(orgB);
  expect(body.person.type).toBe("adult");
  expect(Object.keys(body).sort()).toEqual(["communities", "householdId", "person"]);
  expect(Object.keys(body.person).sort()).toEqual(["displayName", "id", "type"]);
});

test("a community shows only its public look, and a closed one isn't listed", async () => {
  const closed = await seedOrganization(`${runId}-closed`);
  const open = await seedOrganization(`${runId}-0-first`);
  await pool.query("update organizations set status='suspended' where id=$1", [closed]);
  await pool.query("update organizations set display_name=$2,tenant_hostname=$3,settings=$4,branding=$5 where id=$1", [
    open, "Aardvark Band", `${runId}.example.org`, { privateSetting: "hide-me" }, { tagline: "Go Band", accentColor: "#ffcc00", logoUrl: "javascript:alert(1)", internalNote: "hide-me" },
  ]);
  const account = await seedAccount(`Adult Two ${runId}`, orgA);
  for (const id of [closed, open]) {
    await pool.query("insert into memberships(organization_id,person_id,role,status,membership_source) values($1,(select person_id from user_accounts where id=$2),'member','active','e2e')", [id, account]);
  }
  const res = await api.get("/api/v1/session", { headers: bearer((await seedAppSession(account)).token) });
  const text = await res.text();
  expect(text).not.toContain("hide-me");
  const { communities } = JSON.parse(text);
  expect(communities.map((c: { id: string }) => c.id)).toEqual([open, orgA]);
  expect(communities[0]).toEqual({
    id: open,
    slug: `${runId}-0-first`,
    displayName: "Aardvark Band",
    primaryHostname: `${runId}.example.org`,
    branding: { communityName: null, tagline: "Go Band", welcomeText: null, logoUrl: null, accentColor: "#ffcc00" },
  });
});

test("signing out ends that token and only that token", async () => {
  const second = await seedAppSession(accountA);
  const out = await api.delete("/api/v1/session", { headers: bearer(second.token) });
  expect(out.status()).toBe(200);
  expect(await out.json()).toEqual({ ok: true });
  expect((await api.get("/api/v1/session", { headers: bearer(second.token) })).status()).toBe(401);
  expect((await api.get("/api/v1/session", { headers: bearer(appTokenA) })).status()).toBe(200);
});

test("signing out takes the phone off the device list and leaves an audit row", async () => {
  const { token, deviceId } = await seedAppSession(accountA);
  expect((await api.delete("/api/v1/session", { headers: bearer(token) })).status()).toBe(200);
  const device = await pool.query("select revoked_at from app_devices where id=$1", [deviceId]);
  expect(device.rows[0].revoked_at).not.toBeNull();
  const audit = await pool.query(
    "select a.target_type from audit_events a join auth_sessions s on s.id::text=a.target_id::text where s.token_hash=$1 and a.action='app_signed_out' and a.actor_person_id=(select person_id from user_accounts where id=$2)",
    [tokenHash(token), accountA],
  );
  expect(audit.rows).toEqual([{ target_type: "auth_session" }]);
  const others = await pool.query("select count(*)::int as count from app_devices where user_account_id=$1 and revoked_at is null", [accountA]);
  expect(others.rows[0].count).toBeGreaterThan(0);
});

test("website sign-out never ends an app session, and app sign-out never ends a website one", async () => {
  const { token, deviceId } = await seedAppSession(accountA);
  await api.delete("/api/auth/session", { headers: { cookie: `bw_session=${token}` } });
  expect((await api.get("/api/v1/session", { headers: bearer(token) })).status()).toBe(200);
  expect((await pool.query("select revoked_at from app_devices where id=$1", [deviceId])).rows[0].revoked_at).toBeNull();

  const web = await seedWebSession(accountA);
  expect((await api.delete("/api/v1/session", { headers: bearer(web.token) })).status()).toBe(401);
  const onSite = () => request.newContext({ baseURL }).then(async (site) => {
    const status = (await site.get("/api/auth/session", { headers: { cookie: `bw_session=${web.token}` } })).status();
    await site.dispose();
    return status;
  });
  expect(await onSite()).toBe(200);
  // The website's own sign-out still works.
  await api.delete("/api/auth/session", { headers: { cookie: `bw_session=${web.token}` } });
  expect(await onSite()).toBe(401);
});

test("a student is signed out the moment guardian consent ends", async () => {
  const student = await seedManagedStudentWithAppSession(orgA);
  const before = await api.get("/api/v1/session", { headers: bearer(student.token) });
  expect(before.status()).toBe(200);
  expect((await before.json()).person.type).toBe("minor");
  // The app also revokes the sessions. Only the consent changes here, to prove that alone is enough.
  await pool.query("update guardian_consents set status='revoked',revoked_at=now() where minor_person_id=$1 and consent_type='platform_minor_use' and status='active'", [student.personId]);
  const after = await api.get("/api/v1/session", { headers: bearer(student.token) });
  expect(after.status()).toBe(401);
  expect((await after.json()).error.code).toBe("not_signed_in");
});

test("a body over 16 KB is refused before it's read as JSON", async () => {
  // Not JSON, so a "Check what you entered" answer would mean it had been parsed.
  const res = await api.post("/api/v1/auth/code/request", { headers: { "content-type": "application/json" }, data: Buffer.alloc(16 * 1024 + 1, "a") });
  expect(res.status()).toBe(400);
  expect(await res.json()).toEqual({ error: { code: "bad_request", message: "That's too much to send at once." } });
  expect(res.headers()["cache-control"]).toBe("no-store, private");
});

type ListedDevice = { id: string; label: string; platform: string; appVersion: string | null; createdAt: string; lastSeenAt: string; current: boolean; signedIn: boolean };

async function listedDevices(token: string): Promise<ListedDevice[]> {
  const res = await api.get("/api/v1/devices", { headers: bearer(token) });
  expect(res.status()).toBe(200);
  return (await res.json()).devices;
}

const removalAudits = (deviceId: string) => pool.query("select actor_person_id,target_type,metadata from audit_events where action='app_device_removed' and target_id=$1", [deviceId]);
const revokedAt = async (deviceId: string) => (await pool.query("select revoked_at from app_devices where id=$1", [deviceId])).rows[0].revoked_at as Date | null;

test("a person sees their own devices and can remove one", async () => {
  const extra = await seedAppSession(accountA, "Old iPhone");
  const list = await (await api.get("/api/v1/devices", { headers: { authorization: `Bearer ${appTokenA}` } })).json();
  expect(list.devices.filter((d: { current: boolean }) => d.current)).toHaveLength(1);
  const old = list.devices.find((d: { label: string }) => d.label === "Old iPhone");
  expect((await api.delete(`/api/v1/devices/${old.id}`, { headers: { authorization: `Bearer ${appTokenA}` } })).status()).toBe(200);
  expect((await api.get("/api/v1/session", { headers: { authorization: `Bearer ${extra.token}` } })).status()).toBe(401);
});

test("someone else's device is not found, and is not removed", async () => {
  const theirs = await seedAppSession(accountB, "B Phone");
  const res = await api.delete(`/api/v1/devices/${theirs.deviceId}`, { headers: { authorization: `Bearer ${appTokenA}` } });
  expect(res.status()).toBe(404);
  expect((await api.get("/api/v1/session", { headers: { authorization: `Bearer ${theirs.token}` } })).status()).toBe(200);
});

test("the device list holds only your own phones, newest first, with when each was last seen", async () => {
  const account = await seedAccount(`Adult Devices ${runId}`, orgA);
  const first = await seedAppSession(account, "First iPhone");
  const second = await seedAppSession(account, "Second iPhone");
  const gone = await seedAppSession(account, "Removed iPhone");
  const unused = await pool.query("insert into app_devices(user_account_id,platform,label,app_version,created_at,last_seen_at) values($1,'android','Spare Phone','1.2.0 (3)',now()-interval '2 days',now()-interval '1 day') returning id,last_seen_at", [account]);
  await pool.query("update app_devices set revoked_at=now() where id=$1", [gone.deviceId]);
  await pool.query("update app_devices set created_at=now()-interval '1 hour',last_seen_at=now()-interval '1 hour' where id=$1", [first.deviceId]);
  // Two sessions on one phone: the newest one says when it was last seen.
  await pool.query("insert into auth_sessions(user_account_id,token_hash,expires_at,client_kind,device_id,last_seen_at) values($1,$2,now()+interval '1 day','ios',$3,now()-interval '3 hours')", [account, crypto.randomUUID(), first.deviceId]);
  await pool.query("update auth_sessions set last_seen_at=now()-interval '2 minutes' where token_hash=$1", [tokenHash(first.token)]);
  const seen = (await pool.query("select last_seen_at from auth_sessions where token_hash=$1", [tokenHash(first.token)])).rows[0].last_seen_at as Date;

  const devices = await listedDevices(second.token);
  expect(devices.map((d) => d.label)).toEqual(["Second iPhone", "First iPhone", "Spare Phone"]);
  expect(devices.map((d) => d.current)).toEqual([true, false, false]);
  expect(Object.keys(devices[0]).sort()).toEqual(["appVersion", "createdAt", "current", "id", "label", "lastSeenAt", "platform", "signedIn"]);
  expect(devices[1].lastSeenAt).toBe(seen.toISOString());
  expect(devices[2]).toMatchObject({ id: unused.rows[0].id, platform: "android", appVersion: "1.2.0 (3)", lastSeenAt: (unused.rows[0].last_seen_at as Date).toISOString() });
});

test("someone else's device, a made-up one and a malformed id get the identical answer", async () => {
  const theirs = await seedAppSession(accountB, "B Tablet");
  const remove = (id: string) => api.delete(`/api/v1/devices/${id}`, { headers: bearer(appTokenA) });
  const made = await remove("00000000-0000-4000-8000-000000000000");
  expect(made.status()).toBe(404);
  const expected = await made.body();
  expect(JSON.parse(expected.toString()).error.code).toBe("not_found");
  for (const id of [theirs.deviceId, "not-a-uuid", "1%27%20or%20%271%27%3D%271", `${theirs.deviceId}x`]) {
    const res = await remove(id);
    expect(res.status(), id).toBe(404);
    expect((await res.body()).equals(expected), id).toBe(true);
    expect(res.headers()["cache-control"], id).toBe("no-store, private");
  }
  expect(await revokedAt(theirs.deviceId)).toBeNull();
  expect((await removalAudits(theirs.deviceId)).rowCount).toBe(0);
});

test("removing a phone ends every session on it and writes one audit row without its name", async () => {
  const phone = await seedAppSession(accountA, "Lost iPhone");
  await pool.query("insert into auth_sessions(user_account_id,token_hash,expires_at,client_kind,device_id) values($1,$2,now()+interval '1 day','ios',$3)", [accountA, crypto.randomUUID(), phone.deviceId]);
  const res = await api.delete(`/api/v1/devices/${phone.deviceId}`, { headers: bearer(appTokenA) });
  expect(res.status()).toBe(200);
  expect(await res.json()).toEqual({ ok: true });
  expect(await revokedAt(phone.deviceId)).not.toBeNull();
  expect((await pool.query("select 1 from auth_sessions where device_id=$1 and revoked_at is null", [phone.deviceId])).rowCount).toBe(0);
  expect((await listedDevices(appTokenA)).map((d) => d.id)).not.toContain(phone.deviceId);
  const person = (await pool.query("select person_id from user_accounts where id=$1", [accountA])).rows[0].person_id;
  expect((await removalAudits(phone.deviceId)).rows).toEqual([{ actor_person_id: person, target_type: "app_device", metadata: {} }]);

  // Already removed is the same as not there.
  expect((await api.delete(`/api/v1/devices/${phone.deviceId}`, { headers: bearer(appTokenA) })).status()).toBe(404);
  expect((await removalAudits(phone.deviceId)).rowCount).toBe(1);
});

test("removing the phone you're using signs it out", async () => {
  const phone = await seedAppSession(accountA, "This iPhone");
  expect((await api.delete(`/api/v1/devices/${phone.deviceId.toUpperCase()}`, { headers: bearer(phone.token) })).status()).toBe(200);
  expect((await api.get("/api/v1/devices", { headers: bearer(phone.token) })).status()).toBe(401);
});

test("a phone stays signed in when its removal can't be audited", async () => {
  const phone = await seedAppSession(accountA, "Audit iPhone");
  const name = `e2e_block_audit_${crypto.randomBytes(6).toString("hex")}`;
  await pool.query(`create function ${name}() returns trigger language plpgsql as $$ begin raise exception 'audit blocked for a test'; end $$`);
  try {
    await pool.query(`create trigger ${name} before insert on audit_events for each row when (new.target_id = '${phone.deviceId}') execute function ${name}()`);
    const res = await api.delete(`/api/v1/devices/${phone.deviceId}`, { headers: bearer(appTokenA) });
    expect(res.status()).toBe(500);
    expect(await revokedAt(phone.deviceId)).toBeNull();
    expect((await api.get("/api/v1/session", { headers: bearer(phone.token) })).status()).toBe(200);
  } finally {
    await pool.query(`drop trigger if exists ${name} on audit_events`);
    await pool.query(`drop function if exists ${name}()`);
  }
});

test("the device routes need an app sign-in", async () => {
  const { deviceId } = await seedAppSession(accountA, "Kept iPhone");
  for (const headers of [{}, bearer(webTokenA), { cookie: `bw_session=${webTokenA}` }] as Record<string, string>[]) {
    expect((await api.get("/api/v1/devices", { headers })).status()).toBe(401);
    expect((await api.delete(`/api/v1/devices/${deviceId}`, { headers })).status()).toBe(401);
  }
  expect(await revokedAt(deviceId)).toBeNull();
});

test("a data export includes your own phones and nobody else's", async () => {
  const account = await seedAccount(`Adult Export ${runId}`, orgA);
  await seedAppSession(account, "Export iPhone");
  const removed = await seedAppSession(account, "Export Old iPhone");
  await pool.query("update app_devices set revoked_at=now() where id=$1", [removed.deviceId]);
  await seedAppSession(accountB, "Not In The Export");
  const res = await api.post("/api/privacy/export", { headers: { cookie: `bw_session=${(await seedWebSession(account)).token}` } });
  expect(res.status()).toBe(200);
  const { appDevices } = await res.json();
  expect(appDevices.map((d: { label: string }) => d.label)).toEqual(["Export iPhone", "Export Old iPhone"]);
  expect(Object.keys(appDevices[0]).sort()).toEqual(["app_version", "created_at", "label", "last_seen_at", "platform", "removed_at"]);
  expect(appDevices[0].removed_at).toBeNull();
  expect(appDevices[1].removed_at).not.toBeNull();
});

// ---- The account: status, data export and deletion ----

/** An account of its own, signed in on a phone. */
async function seedAccountOnPhone(name: string, label = "Test iPhone") {
  const account = await seedAccount(`${name} ${runId}`, orgA);
  return { account, personId: await personIdFor(account), token: (await seedAppSession(account, label)).token };
}

const askDeletion = (token: string, data: unknown = { confirmation: "DELETE MY ACCOUNT" }) => api.post("/api/v1/account/deletion", { headers: bearer(token), data });
const cancelDeletion = (token: string, id: string) => api.delete(`/api/v1/account/deletion/${id}`, { headers: bearer(token) });
const accountStatus = async (token: string) => {
  const res = await api.get("/api/v1/account", { headers: bearer(token) });
  expect(res.status()).toBe(200);
  return res.json();
};
const privacyRows = async (account: string) => (await pool.query("select request_type,status from privacy_requests where user_account_id=$1 order by requested_at", [account])).rows;
const privacyAudits = async (personId: string) => (await pool.query("select action from audit_events where actor_person_id=$1 and action like 'privacy.%' order by id", [personId])).rows.map((row) => row.action as string);

test("the account routes need an app sign-in", async () => {
  const { account } = await seedAccountOnPhone("Adult Private");
  const web = (await seedWebSession(account)).token;
  for (const headers of [{}, bearer(web), { cookie: `bw_session=${web}` }] as Record<string, string>[]) {
    expect((await api.get("/api/v1/account", { headers })).status()).toBe(401);
    expect((await api.get("/api/v1/account/export", { headers })).status()).toBe(401);
    expect((await api.post("/api/v1/account/deletion", { headers, data: { confirmation: "DELETE MY ACCOUNT" } })).status()).toBe(401);
    expect((await api.delete("/api/v1/account/deletion/00000000-0000-4000-8000-000000000000", { headers })).status()).toBe(401);
  }
  expect(await privacyRows(account)).toEqual([]);
});

test("an app data export holds only your own data, including your phones", async () => {
  const mine = await seedAccountOnPhone("Adult App Export", "My Exported iPhone");
  await seedAccountOnPhone("Adult Not Exported", "Their iPhone");
  const res = await api.get("/api/v1/account/export", { headers: bearer(mine.token) });
  expect(res.status()).toBe(200);
  expect(res.headers()["cache-control"]).toBe("no-store, private");
  const text = await res.text();
  const data = JSON.parse(text);
  expect(schemas.exportResponse.parse(data)).toEqual(data);
  expect(data.profile.id).toBe(mine.personId);
  expect(data.appDevices.map((d: { label: string }) => d.label)).toEqual(["My Exported iPhone"]);
  expect(text).not.toContain("Adult Not Exported");
  expect(text).not.toContain("Their iPhone");
  expect(await privacyRows(mine.account)).toEqual([{ request_type: "export", status: "completed" }]);
  expect(await privacyAudits(mine.personId)).toEqual(["privacy.data_exported"]);
});

test("a deletion request without the right words schedules nothing", async () => {
  const { account, token } = await seedAccountOnPhone("Adult Unsure");
  const wrong = await askDeletion(token, { confirmation: "delete my account" });
  expect(wrong.status()).toBe(400);
  expect(await wrong.json()).toEqual({ error: { code: "bad_request", message: 'Type "DELETE MY ACCOUNT" exactly to schedule deletion' } });
  for (const data of [{}, { confirmation: 5 }, { confirmation: "DELETE MY ACCOUNT", requestId: "x" }]) {
    const res = await askDeletion(token, data);
    expect(res.status(), JSON.stringify(data)).toBe(400);
    expect((await res.json()).error.code).toBe("bad_request");
  }
  expect(await privacyRows(account)).toEqual([]);
});

test("a blocked deletion names what is in the way, and the account status lists it", async () => {
  const { account, personId, token } = await seedAccountOnPhone("Adult Owner");
  const organizationId = await seedOrganization(`${runId}-owned`);
  await pool.query("insert into memberships(organization_id,person_id,role,status,membership_source) values($1,$2,'owner','active','e2e')", [organizationId, personId]);
  const message = "Transfer organization ownership to another active owner first.";

  const status = await accountStatus(token);
  expect(schemas.accountResponse.parse(status)).toEqual(status);
  expect(status).toEqual({ requests: [], deletionBlockers: [{ key: "organization_owner", count: 1, items: [`BandWagon ${runId}-owned`], message }] });

  const res = await askDeletion(token);
  expect(res.status()).toBe(403);
  expect(await res.json()).toEqual({ error: { code: "not_allowed", message } });
  expect(await privacyRows(account)).toEqual([]);
});

test("a deletion can be scheduled and cancelled, only by its own account", async () => {
  const mine = await seedAccountOnPhone("Adult Leaving");
  const other = await seedAccountOnPhone("Adult Nosy");

  const asked = await askDeletion(mine.token);
  expect(asked.status()).toBe(200);
  const body = await asked.json();
  expect(schemas.deletionResponse.parse(body)).toEqual(body);
  const { id } = body.request;
  expect(new Date(body.request.scheduledFor).getTime()).toBeGreaterThan(Date.now());

  const again = await askDeletion(mine.token);
  expect(again.status()).toBe(400);
  expect((await again.json()).error.message).toBe("An account deletion request is already active");

  const status = await accountStatus(mine.token);
  expect(schemas.accountResponse.parse(status)).toEqual(status);
  expect(status.requests).toEqual([{ id, type: "delete_account", status: "scheduled", scheduledFor: body.request.scheduledFor, requestedAt: body.request.requestedAt, completedAt: null, cancelledAt: null }]);
  expect((await accountStatus(other.token)).requests).toEqual([]);

  const made = await cancelDeletion(other.token, "00000000-0000-4000-8000-000000000000");
  expect(made.status()).toBe(404);
  const expected = await made.text();
  expect(JSON.parse(expected).error.code).toBe("not_found");
  for (const theirs of [id, "not-a-uuid"]) {
    const res = await cancelDeletion(other.token, theirs);
    expect(res.status(), theirs).toBe(404);
    expect(await res.text(), theirs).toBe(expected);
  }
  expect(await privacyRows(mine.account)).toEqual([{ request_type: "delete_account", status: "scheduled" }]);

  const cancelled = await cancelDeletion(mine.token, id);
  expect(cancelled.status()).toBe(200);
  expect(await cancelled.json()).toEqual({ ok: true });
  expect(await privacyRows(mine.account)).toEqual([{ request_type: "delete_account", status: "cancelled" }]);
  expect((await cancelDeletion(mine.token, id)).status()).toBe(404);
  expect(await privacyAudits(mine.personId)).toEqual(["privacy.account_deletion_scheduled", "privacy.account_deletion_cancelled"]);
});

test("the sixth export in an hour answers 429, counted for each account", async () => {
  test.skip(!process.env.REDIS_URL, "needs Redis");
  test.setTimeout(90_000);
  // The limit counts by clock hour. Don't start right before it turns over.
  const secondsLeft = 3600 - (Date.now() / 1000) % 3600;
  if (secondsLeft < 30) await new Promise((resolve) => setTimeout(resolve, (secondsLeft + 0.5) * 1000));
  const mine = await seedAccountOnPhone("Adult Exporter");
  const secondPhone = (await seedAppSession(mine.account, "Second iPhone")).token;
  const other = await seedAccountOnPhone("Adult Patient");
  const exportAs = (token: string) => api.get("/api/v1/account/export", { headers: bearer(token) });
  for (let i = 0; i < 5; i++) expect((await exportAs(mine.token)).status()).toBe(200);
  for (const token of [mine.token, secondPhone]) {
    const res = await exportAs(token);
    expect(res.status()).toBe(429);
    expect((await res.json()).error.code).toBe("too_many_requests");
    expect(Number(res.headers()["retry-after"])).toBeGreaterThan(0);
    expect(Number(res.headers()["retry-after"])).toBeLessThanOrEqual(3600);
  }
  expect(await privacyRows(mine.account)).toHaveLength(5);
  expect((await exportAs(other.token)).status()).toBe(200);
});

test("an export that can't be counted isn't made", async () => {
  test.skip(!process.env.REDIS_URL, "needs Redis");
  const { account, token } = await seedAccountOnPhone("Adult Uncounted");
  const redis = getRedis()!;
  if (redis.status === "wait") await redis.connect();
  const failure = `forced failure ${runId}`;
  await withBroken(redis as never, "incr", (incr, ...args) => String(args[0]).includes("export:") ? Promise.reject(new TypeError(failure)) : incr(...args), async () => {
    const res = await appExport(new Request(`${baseURL}/api/v1/account/export`, { headers: bearer(token) }), { params: Promise.resolve({}) });
    expect(res.status).toBe(503);
    expect((await res.json()).error.code).toBe("unavailable");
  });
  expect(await privacyRows(account)).toEqual([]);
  await pool.query("delete from application_errors where error_name='TypeError' and message like 'forced failure%'");
});

const dashboard = (token: string, organizationId?: string) =>
  api.get("/api/v1/dashboard", { headers: { ...bearer(token), ...(organizationId ? { "x-bandwagon-organization": organizationId } : {}) } });

const ids = (rows: { id: string }[]) => rows.map((row) => row.id);

test("the dashboard shows the family's own community only", async () => {
  const res = await dashboard(appTokenA, orgA);
  expect(res.status()).toBe(200);
  const text = await res.text();
  expect(text).toContain(rideRequestA);
  expect(text).not.toContain(rideRequestB);
  expect(text).not.toContain(orgB);
  for (const id of [eventB, rideBothB, rideRequestBothB]) expect(text).not.toContain(id);
});

test("a person in two communities sees only the one named in the header", async () => {
  const communities = [
    { organizationId: orgA, eventId: eventA, rideId: rideBothA, own: rideRequestBothA, neighbor: rideRequestA },
    { organizationId: orgB, eventId: eventB, rideId: rideBothB, own: rideRequestBothB, neighbor: rideRequestB },
  ];
  for (const [index, here] of communities.entries()) {
    const there = communities[1 - index];
    const res = await dashboard(appTokenBoth, here.organizationId);
    expect(res.status()).toBe(200);
    const text = await res.text();
    const rest = JSON.parse(text).dashboard;
    expect(ids(rest.organizations)).toEqual([here.organizationId]);
    expect(ids(rest.events)).toEqual([here.eventId]);
    expect(ids(rest.requests)).toEqual([here.own]);
    expect(ids(rest.rides)).toEqual([here.rideId]);
    expect(ids(rest.openRequests)).toEqual([here.neighbor]);
    for (const id of [there.organizationId, there.eventId, there.rideId, there.own, there.neighbor]) expect(text).not.toContain(id);
  }
});

test("the dashboard leaves out the website's identity block", async () => {
  const res = await dashboard(appTokenBoth, orgA);
  expect(res.status()).toBe(200);
  const text = await res.text();
  expect(JSON.parse(text).dashboard).not.toHaveProperty("identity");
  const session = (await pool.query("select id,user_account_id from auth_sessions where token_hash=$1", [tokenHash(appTokenBoth)])).rows[0];
  expect(text).not.toContain(session.id);
  expect(text).not.toContain(session.user_account_id);
});

test("family B cannot read community A", async () => {
  const res = await dashboard(appTokenB, orgA);
  expect(res.status()).toBe(403);
  expect((await res.json()).error.code).toBe("not_allowed");
});

test("the dashboard is never cached", async () => {
  const res = await dashboard(appTokenA, orgA);
  expect(res.status()).toBe(200);
  expect(res.headers()["cache-control"]).toBe("no-store, private");
});

test("a person in two communities has to say which one they mean", async () => {
  const res = await dashboard(appTokenBoth);
  expect(res.status()).toBe(400);
  expect((await res.json()).error.code).toBe("bad_request");
});

const checkInput = { error: { code: "bad_request", message: "Check what you entered and try again." } };

test("a code request refuses a long identifier, control characters and unknown fields", async () => {
  test.skip(!appGateOpen, "the app gate is closed in this run");
  const marker = `refused-${runId}`;
  const long = `${marker}${"a".repeat(255 - marker.length - 12)}@example.org`;
  expect(long).toHaveLength(255);
  const before = (await pool.query("select count(*)::int as count from auth_otp_challenges")).rows[0].count;
  for (const data of [{ identifier: long }, { identifier: `${marker}\u0000@example.org` }, { identifier: `${marker}@example.org`, admin: true }]) {
    const res = await api.post("/api/v1/auth/code/request", { data });
    expect(res.status()).toBe(400);
    expect(await res.json()).toEqual(checkInput);
  }
  expect((await pool.query("select count(*)::int as count from auth_otp_challenges")).rows[0].count).toBe(before);
});

test("a sign-in with unknown fields is refused and leaves the code unused", async () => {
  test.skip(!appGateOpen, "the app gate is closed in this run");
  const { challengeId, code } = await seedCode(accountA);
  for (const data of [{ challengeId, code, admin: true }, { challengeId, code, device: { label: "Test iPhone", admin: true } }]) {
    const res = await api.post("/api/v1/auth/code/verify", { data });
    expect(res.status()).toBe(400);
    expect(await res.json()).toEqual(checkInput);
  }
  const untouched = await pool.query("select consumed_at,attempts from auth_otp_challenges where id=$1", [challengeId]);
  expect(untouched.rows[0]).toEqual({ consumed_at: null, attempts: 0 });
});

test("with the app gate closed, input that would be refused still just says unavailable", async () => {
  test.skip(appGateOpen, "the app gate is open in this run");
  for (const path of ["/api/v1/auth/code/request", "/api/v1/auth/code/verify"]) {
    const res = await api.post(path, { data: { identifier: "a".repeat(255), admin: true } });
    expect(res.status()).toBe(503);
    expect(await res.json()).toEqual(gateClosed);
  }
});

test("the OpenAPI document can be read without signing in", async () => {
  const res = await api.get("/api/v1/openapi.json");
  expect(res.status()).toBe(200);
  expect(res.headers()["cache-control"]).toBe("no-store, private");
  const doc = await res.json();
  expect(doc.openapi).toBe("3.1.0");
  expect(Object.keys(doc.paths)).toContain("/api/v1/dashboard");
});

test("real answers match the documented shapes", async () => {
  const headers = { ...bearer(appTokenA), "x-bandwagon-organization": orgA };
  const matches = async (schema: { parse: (value: unknown) => unknown }, res: APIResponse) => {
    expect(res.status()).toBe(200);
    const body = await res.json();
    expect(schema.parse(body)).toEqual(body);
  };
  await matches(schemas.pingResponse, await api.get("/api/v1/ping", { headers }));
  await matches(schemas.sessionResponse, await api.get("/api/v1/session", { headers }));
  await matches(schemas.devicesResponse, await api.get("/api/v1/devices", { headers }));
  await matches(schemas.dashboardResponse, await api.get("/api/v1/dashboard", { headers }));
  const phone = await seedAppSession(accountA, "Shape iPhone");
  await matches(schemas.okResponse, await api.delete(`/api/v1/devices/${phone.deviceId}`, { headers }));
  await matches(schemas.okResponse, await api.delete("/api/v1/session", { headers: bearer((await seedAppSession(accountA)).token) }));
});

test("real sign-in answers match the documented shapes", async () => {
  test.skip(!appGateOpen, "the app gate is closed in this run");
  const asked = await api.post("/api/v1/auth/code/request", { data: { identifier: `shape-${runId}@example.org` } });
  const askedBody = await asked.json();
  expect(schemas.codeRequestResponse.parse(askedBody)).toEqual(askedBody);
  const { challengeId, code } = await seedCode(accountA);
  const signedIn = await api.post("/api/v1/auth/code/verify", { data: { challengeId, code, device: { label: "Shape iPhone", appVersion: "1.0.0" } } });
  const body = await signedIn.json();
  expect(schemas.codeVerifyResponse.parse(body)).toEqual(body);
});

// ---- App Attest ----

const attestFixture = (name: string) => readFileSync(`tests/fixtures/app-attest/${name}`, "utf8");
const fixtures = JSON.parse(attestFixture("attestations.json"));
const attestTrust = { roots: [attestFixture("test-root.pem")], appId: fixtures.appId as string, allowDevelopment: false };
const attestInput = (name: string) => ({
  keyId: fixtures.attestations[name].keyId as string,
  attestation: new Uint8Array(Buffer.from(fixtures.attestations[name].attestation, "base64")),
  challenge: fixtures.challenge as string,
});
const { method: signedMethod, path: signedPath, assertions: signed } = JSON.parse(attestFixture("assertions.json"));
const refusedApp = { error: { code: "not_allowed", message: "This copy of BandWagon can't be checked. Update the app and try again." } };
const attestKeyRow = async (keyId: string) => (await pool.query("select public_key,sign_count,environment,last_used_at,revoked_at from app_attest_keys where key_id=$1", [keyId])).rows[0];

/** Everything App Attest has stored: rows in both tables, and Redis keys. */
async function attestFootprint(): Promise<{ keys: number; used: number; redis: string[] }> {
  const rows = await pool.query("select (select count(*)::int from app_attest_keys) as keys,(select count(*)::int from app_attest_used_challenges) as used");
  if (!process.env.REDIS_URL) return { ...rows.rows[0], redis: [] };
  const redis = new Redis(process.env.REDIS_URL);
  try {
    // The account limit's keys come and go by the minute, and these routes have no account.
    return { ...rows.rows[0], redis: (await redis.keys("*")).filter((key) => !/^v1:rl:[0-9a-f-]{36}:/.test(key)) };
  } finally {
    redis.disconnect();
  }
}

/** What App Attest has stored since then. Redis keys from other tests may expire at any time, so only new ones count. */
async function storedSince(before: Awaited<ReturnType<typeof attestFootprint>>) {
  const now = await attestFootprint();
  return { keys: now.keys - before.keys, used: now.used - before.used, redis: now.redis.filter((key) => !before.redis.includes(key)).length };
}
const nothing = { keys: 0, used: 0, redis: 0 };

/** Forgets that the fixture challenges were used, wherever that was remembered. */
async function forgetFixtureChallenges() {
  const payloads = [fixtures.challenge, signed.first.challenge, signed.second.challenge].map((challenge: string) => challenge.split(".")[0]);
  await pool.query("delete from app_attest_used_challenges where challenge=any($1::text[])", [payloads]);
  const redis = getRedis();
  if (redis?.status === "wait") await redis.connect();
  await redis?.del(payloads.map((payload) => `v1:attest:used:${payload}`));
}

/** Runs with the fixture's signing secret and app ID, and leaves no fixture key or used challenge behind. */
async function withAttestFixtures(run: () => Promise<void>) {
  const { AUTH_SECRET, APPLE_TEAM_ID, IOS_BUNDLE_ID } = process.env;
  const clean = async () => {
    await pool.query("delete from app_attest_keys where key_id=any($1::text[])", [Object.values(fixtures.attestations).map((a) => (a as { keyId: string }).keyId)]);
    await forgetFixtureChallenges();
  };
  Object.assign(process.env, { AUTH_SECRET: fixtures.authSecret, APPLE_TEAM_ID: "ABCDE12345", IOS_BUNDLE_ID: "club.bandwagon.app" });
  try {
    await clean();
    await run();
  } finally {
    await clean();
    for (const [name, value] of Object.entries({ AUTH_SECRET, APPLE_TEAM_ID, IOS_BUNDLE_ID })) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  }
}

test("with the app gate closed, both App Attest routes answer unavailable and write nothing", async () => {
  test.skip(appGateOpen, "the app gate is open in this run");
  const before = await attestFootprint();
  const { keyId, attestation } = fixtures.attestations.valid;
  for (const [path, data] of [["challenge", undefined], ["register", { keyId, attestation, challenge: issueChallenge() }], ["register", { anything: true }]] as const) {
    const res = await api.post(`/api/v1/attest/${path}`, { data });
    expect(res.status()).toBe(503);
    expect(await res.json()).toEqual(gateClosed);
    expect(res.headers()["cache-control"]).toBe("no-store, private");
  }
  expect(await storedSince(before)).toEqual(nothing);
});

test("200 challenge requests in a row leave nothing behind", async () => {
  test.skip(!appGateOpen, "the app gate is closed in this run");
  const before = await attestFootprint();
  const challenges = new Set<string>();
  for (let i = 0; i < 200; i++) {
    const res = await api.post("/api/v1/attest/challenge");
    expect(res.status()).toBe(200);
    challenges.add(schemas.attestChallengeResponse.parse(await res.json()).challenge);
  }
  expect(challenges.size).toBe(200);
  expect(await storedSince(before)).toEqual(nothing);
});

test("a made-up attestation is refused and stores nothing", async () => {
  test.skip(!appGateOpen, "the app gate is closed in this run");
  // Without an app ID the server refuses every registration, so this would pass without testing anything.
  test.skip(!process.env.APPLE_TEAM_ID || !process.env.IOS_BUNDLE_ID, "start the server and these tests with the made-up APPLE_TEAM_ID and IOS_BUNDLE_ID in docs/TEST_AUTOMATION.md");
  const { challenge } = await (await api.post("/api/v1/attest/challenge")).json();
  const before = await attestFootprint();
  const { keyId, attestation } = fixtures.attestations.valid;
  // The fixture is well formed, but it ends at the test root and not at Apple's.
  for (const data of [{ keyId, attestation: "AQID", challenge }, { keyId, attestation, challenge }, { keyId, attestation, challenge: "made-up" }]) {
    const res = await api.post("/api/v1/attest/register", { data });
    expect(res.status()).toBe(403);
    expect(await res.json()).toEqual(refusedApp);
  }
  expect(await storedSince(before)).toEqual(nothing);
});

test("a registration that's missing something or has something extra is a bad request", async () => {
  test.skip(!appGateOpen, "the app gate is closed in this run");
  const { keyId } = fixtures.attestations.valid;
  const good = { keyId, attestation: "AQID", challenge: "made-up" };
  for (const data of [{}, [], { ...good, keyId: undefined }, { ...good, attestation: "not base64!" }, { ...good, attestation: "" }, { ...good, challenge: 7 }, { ...good, admin: true }]) {
    const res = await api.post("/api/v1/attest/register", { data });
    expect(res.status(), JSON.stringify(data)).toBe(400);
    expect((await res.json()).error.code).toBe("bad_request");
  }
});

for (const store of ["Redis", "the database"]) {
  test(`a challenge can be used once, remembered in ${store}`, async () => {
    test.skip(store === "Redis" && !process.env.REDIS_URL, "needs Redis");
    const redisUrl = env.REDIS_URL;
    if (store !== "Redis") env.REDIS_URL = undefined;
    try {
      const before = await attestFootprint();
      const challenge = issueChallenge();
      const together = await Promise.all(Array.from({ length: 5 }, () => markChallengeUsed(challenge)));
      expect(together.filter(Boolean)).toHaveLength(1);
      expect(await markChallengeUsed(challenge)).toBe(false);
      expect(await markChallengeUsed(issueChallenge())).toBe(true);
      expect(await markChallengeUsed("made-up")).toBe(false);
      expect(await storedSince(before)).toEqual(store === "Redis" ? { ...nothing, redis: 2 } : { ...nothing, used: 2 });
      const [payload] = challenge.split(".");
      if (store === "Redis") {
        const ttl = await getRedis()!.pttl(`v1:attest:used:${payload}`);
        expect(ttl).toBeGreaterThan(5 * 60_000);
        expect(ttl).toBeLessThanOrEqual(6 * 60_000);
      } else {
        const kept = await pool.query("select expires_at>now()+interval '5 minutes' as kept from app_attest_used_challenges where challenge=$1", [payload]);
        expect(kept.rows).toEqual([{ kept: true }]);
      }
    } finally {
      env.REDIS_URL = redisUrl;
    }
  });
}

test("a verified key is stored once, and its challenge can't register another", async () => {
  await withAttestFixtures(async () => {
    const valid = attestInput("valid");
    expect(await registerKey(valid, attestTrust)).toBe(true);
    const row = await attestKeyRow(valid.keyId);
    expect(crypto.createHash("sha256").update(row.public_key).digest("base64")).toBe(valid.keyId);
    expect(row).toMatchObject({ sign_count: "0", environment: "production", last_used_at: null, revoked_at: null });
    // Another good attestation for the same challenge.
    const other = attestInput("revocationAddress");
    expect(await registerKey(other, attestTrust)).toBe(false);
    expect(await attestKeyRow(other.keyId)).toBeUndefined();
    await forgetFixtureChallenges();
    expect(await registerKey(other, attestTrust)).toBe(true);
  });
});

test("a refused attestation stores nothing and leaves its challenge unused", async () => {
  await withAttestFixtures(async () => {
    const before = await attestFootprint();
    const valid = attestInput("valid");
    expect(await registerKey(attestInput("development"), attestTrust)).toBe(false);
    expect(await registerKey(attestInput("signedByAnAppKey"), attestTrust)).toBe(false);
    expect(await registerKey({ ...valid, challenge: issueChallenge() }, attestTrust)).toBe(false);
    expect(await registerKey({ ...valid, challenge: `${valid.challenge.slice(0, -1)}${valid.challenge.endsWith("0") ? "1" : "0"}` }, attestTrust)).toBe(false);
    expect(await registerKey(valid, { ...attestTrust, roots: [attestFixture("other-root.pem")] })).toBe(false);
    expect(await registerKey(valid, null)).toBe(false);
    expect(await storedSince(before)).toEqual(nothing);
    expect(await registerKey(valid, attestTrust)).toBe(true);
  });
});

test("registering a key again keeps its counter, and never brings back a revoked key", async () => {
  await withAttestFixtures(async () => {
    const valid = attestInput("valid");
    expect(await registerKey(valid, attestTrust)).toBe(true);
    await pool.query("update app_attest_keys set sign_count=7 where key_id=$1", [valid.keyId]);
    await forgetFixtureChallenges();
    expect(await registerKey(valid, attestTrust)).toBe(true);
    expect((await attestKeyRow(valid.keyId)).sign_count).toBe("7");
    await pool.query("update app_attest_keys set revoked_at=now() where key_id=$1", [valid.keyId]);
    await forgetFixtureChallenges();
    expect(await registerKey(valid, attestTrust)).toBe(false);
    expect((await attestKeyRow(valid.keyId)).revoked_at).not.toBeNull();
  });
});

test("a registration refused for a used challenge or a revoked key logs one reason code", async () => {
  const realWarn = console.warn;
  const logged: unknown[][] = [];
  await withEnv({ APP_ATTEST_MODE: "enforce" }, () => withAttestFixtures(async () => {
    console.warn = (...line: unknown[]) => { logged.push(line); };
    try {
      const valid = attestInput("valid");
      expect(await registerKey(valid, attestTrust)).toBe(true);
      expect(logged).toEqual([]);
      expect(await registerKey(valid, attestTrust)).toBe(false);
      await forgetFixtureChallenges();
      await pool.query("update app_attest_keys set revoked_at=now() where key_id=$1", [valid.keyId]);
      expect(await registerKey(valid, attestTrust)).toBe(false);
    } finally {
      console.warn = realWarn;
    }
  }));
  expect(logged).toEqual(["bad_challenge", "revoked_key"].map((reason) => ["App Attest refused a registration", { reason }]));
});

/** Checks a request signed by the "valid" fixture key, against the real database and Redis. */
function checkSigned(name: string) {
  const headers = {
    "x-bandwagon-attest-key": fixtures.attestations.valid.keyId,
    "x-bandwagon-attest-challenge": signed[name].challenge,
    "x-bandwagon-attest-assertion": signed[name].assertion,
  };
  return verifyRequestAssertion(new Request(`${baseURL}${signedPath}`, { method: signedMethod, headers }), Buffer.from(signed[name].body, "base64").toString());
}
const signedRefusal = { ok: false, ...refusedApp.error };

test("a registered key's signed request passes once and moves its counter", async () => {
  await withAttestFixtures(async () => {
    const { keyId } = attestInput("valid");
    expect(await checkSigned("first")).toEqual(signedRefusal); // Not registered yet
    expect(await registerKey(attestInput("valid"), attestTrust)).toBe(true);
    expect(await checkSigned("first")).toEqual({ ok: true, attestKeyId: keyId });
    const row = await attestKeyRow(keyId);
    expect(row.sign_count).toBe("1");
    expect(row.last_used_at).not.toBeNull();

    expect(await checkSigned("first")).toEqual(signedRefusal);
    expect(await checkSigned("sameCount")).toEqual(signedRefusal); // A fresh challenge with an old counter
    expect(await checkSigned("second")).toEqual({ ok: true, attestKeyId: keyId });
    expect((await attestKeyRow(keyId)).sign_count).toBe("2");
  });
});

test("a used challenge is refused even when the counter would allow it", async () => {
  await withAttestFixtures(async () => {
    const { keyId } = attestInput("valid");
    expect(await registerKey(attestInput("valid"), attestTrust)).toBe(true);
    expect(await markChallengeUsed(signed.first.challenge)).toBe(true);
    expect(await checkSigned("first")).toEqual(signedRefusal);
    expect(await attestKeyRow(keyId)).toMatchObject({ sign_count: "0", last_used_at: null });
  });
});

test("of two requests racing with the same counter, one passes", async () => {
  await withAttestFixtures(async () => {
    expect(await registerKey(attestInput("valid"), attestTrust)).toBe(true);
    // Different challenges, so only the counter can tell them apart. Holding the
    // key's row until both are waiting for it makes sure both have read the old counter.
    const holder = await pool.connect();
    let racing: ReturnType<typeof checkSigned>[] = [];
    try {
      await holder.query("begin");
      await holder.query("select 1 from app_attest_keys where key_id=$1 for update", [attestInput("valid").keyId]);
      racing = [checkSigned("first"), checkSigned("sameCount")];
      const waiting = () => pool.query("select count(*)::int as count from pg_stat_activity where wait_event_type='Lock' and query like 'update app_attest_keys%'");
      await expect.poll(async () => (await waiting()).rows[0].count).toBe(2);
    } finally {
      await holder.query("rollback");
      holder.release();
    }
    const answers = await Promise.all(racing);
    expect(answers.filter((answer) => answer.ok)).toHaveLength(1);
    expect(answers).toContainEqual(signedRefusal);
  });
});

test("a revoked key's signed request is refused and changes nothing", async () => {
  await withAttestFixtures(async () => {
    const { keyId } = attestInput("valid");
    expect(await registerKey(attestInput("valid"), attestTrust)).toBe(true);
    await pool.query("update app_attest_keys set revoked_at=now() where key_id=$1", [keyId]);
    expect(await checkSigned("first")).toEqual(signedRefusal);
    expect((await attestKeyRow(keyId)).sign_count).toBe("0");
    await pool.query("update app_attest_keys set revoked_at=null where key_id=$1", [keyId]);
    expect(await checkSigned("first")).toEqual({ ok: true, attestKeyId: keyId }); // Its challenge was left unused
  });
});

// ---- Sign-In Limits ----
// Most of these call src/lib or the route handlers in this process, so they run the same with the gate open or closed.

const refusedCode = { error: { code: "bad_request", message: "That code didn't work. Check it, or ask for a new one." } };
const tooManyRequests = "Too many verification requests. Try again shortly.";

/** Runs with these process.env values, then puts the old ones back. Undefined removes the variable. */
async function withEnv<T>(values: Record<string, string | undefined>, run: () => Promise<T>): Promise<T> {
  const before = Object.fromEntries(Object.keys(values).map((name) => [name, process.env[name]]));
  const apply = (next: Record<string, string | undefined>) => {
    for (const [name, value] of Object.entries(next)) {
      if (value === undefined) Reflect.deleteProperty(process.env, name);
      else process.env[name] = value;
    }
  };
  apply(values);
  try {
    return await run();
  } finally {
    apply(before);
  }
}

type V1Handler = (request: Request, route: { params: Promise<Record<string, string>> }) => Promise<Response>;

/** Sends a body to a v1 route in this process. */
const send = (handler: V1Handler, body: string, headers: Record<string, string> = {}, path = "/api/v1/auth/code/request") =>
  handler(new Request(`${baseURL}${path}`, { method: "POST", headers: { "content-type": "application/json", ...headers }, body }), { params: Promise.resolve({}) });
const gateOff = { APP_ATTEST_MODE: "off", NODE_ENV: "test", NEXT_PUBLIC_ENVIRONMENT: undefined };
const sendWithGateOff = (handler: V1Handler, data: unknown) => withEnv(gateOff, () => send(handler, JSON.stringify(data)));

const challengeRow = async (id: string) => (await pool.query("select consumed_at,attempts,failed_attempts from auth_otp_challenges where id=$1", [id])).rows[0];
const challengesFor = async (address: string) => (await pool.query("select count(*)::int as count from auth_otp_challenges where identifier_lookup=$1", [address])).rows[0].count as number;

/** Removes what this run counted in Redis for its made-up app keys. */
async function forgetCounts() {
  const redis = getRedis();
  if (!redis) return;
  if (redis.status === "wait") await redis.connect();
  const keys = await redis.keys(`v1:rl:*${runId}*`);
  if (keys.length) await redis.del(keys);
}

/** Breaks one method for as long as run takes. */
async function withBroken<K extends string>(target: Record<K, unknown>, method: K, broken: (original: (...args: unknown[]) => unknown, ...args: unknown[]) => unknown, run: () => Promise<void>) {
  const original = (target[method] as (...args: unknown[]) => unknown).bind(target);
  target[method] = (...args: unknown[]) => broken(original, ...args);
  try {
    await run();
  } finally {
    Reflect.deleteProperty(target, method);
  }
}

test("the website's answers for too many codes are the same bytes as before", async () => {
  const realFetch = globalThis.fetch;
  const post = (body: unknown) => websiteOtp(new Request(`${baseURL}/api/auth/otp`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }));
  await withEnv({ NEXT_PUBLIC_TURNSTILE_SITE_KEY: "made-up-site-key", TURNSTILE_SECRET_KEY: "made-up-secret" }, async () => {
    globalThis.fetch = async (url) => {
      expect(String(url)).toBe("https://challenges.cloudflare.com/turnstile/v0/siteverify");
      return Response.json({ success: true, action: "otp_request" });
    };
    try {
      const ask = () => post({ action: "request", identifier: `site-limit-${runId}@example.org`, turnstileToken: "made-up" });
      let challengeId = "";
      for (let i = 0; i < 5; i++) {
        const res = await ask();
        expect(res.status).toBe(200);
        challengeId = (await res.json()).challengeId;
      }
      const guess = () => post({ action: "verify", challengeId, code: "000000" });
      for (let i = 0; i < 6; i++) expect(await (await guess()).text()).toBe('{"error":"Incorrect verification code"}');
      for (const [res, body] of [
        [await ask(), '{"error":"Too many verification requests. Try again shortly."}'],
        [await guess(), '{"error":"Too many verification attempts"}'],
      ] as const) {
        expect(res.status).toBe(400);
        expect([...res.headers]).toEqual([["cache-control", "no-store, private"], ["content-type", "application/json"]]);
        expect(Buffer.from(await res.arrayBuffer()).equals(Buffer.from(body))).toBe(true);
      }
    } finally {
      globalThis.fetch = realFetch;
    }
  });
});

for (const [first, second] of [["app", "web"], ["web", "app"]] as const) {
  test(`5 codes asked for through ${first} don't use up the ones for ${second}`, async () => {
    const identifier = `${first}-first-${runId}@example.org`;
    const ask = (channel: "web" | "app") => withEnv(gateOff, () => requestOtp({ identifier, channel }));
    for (const channel of [first, second]) {
      for (let i = 0; i < 5; i++) expect((await ask(channel)).ok).toBe(true);
      await expect(ask(channel)).rejects.toThrow(tooManyRequests);
    }
    // Leaving the channel out means the website.
    await expect(requestOtp({ identifier })).rejects.toThrow(tooManyRequests);
    const rows = await pool.query("select channel,count(*)::int as count from auth_otp_challenges where identifier_lookup=$1 group by channel order by channel", [identifier]);
    expect(rows.rows).toEqual([{ channel: "app", count: 5 }, { channel: "web", count: 5 }]);
  });
}

test("a code only works where it was asked for", async () => {
  const fromSite = await seedCode(accountA, { channel: "web" });
  const res = await sendWithGateOff(appCodeVerify, { challengeId: fromSite.challengeId, code: fromSite.code });
  expect(res.status).toBe(400);
  expect(await res.json()).toEqual(refusedCode);
  const fromApp = await seedCode(accountA);
  await expect(verifyOtp({ challengeId: fromApp.challengeId, code: fromApp.code })).rejects.toThrow("Verification request not found");
  // Neither try counts against the code.
  for (const { challengeId } of [fromSite, fromApp]) expect(await challengeRow(challengeId)).toEqual({ consumed_at: null, attempts: 0, failed_attempts: 0 });
});

test("after 10 wrong codes in 24 hours an address is refused in the app, right code or not, and the website still works", async () => {
  const address = `cap-${runId}@example.org`;
  const verify = (challengeId: string, code: string) => sendWithGateOff(appCodeVerify, { challengeId, code, device: { label: `Cap ${runId}` } });
  // A code that worked isn't a wrong one.
  const worked = await seedCode(accountA, { address });
  expect((await verify(worked.challengeId, worked.code)).status).toBe(200);
  expect(await challengeRow(worked.challengeId)).toMatchObject({ attempts: 1, failed_attempts: 0 });

  const guessed = await Promise.all([1, 2, 3].map(() => seedCode(accountA, { address })));
  const guess = (i: number) => verify(guessed[i % 3].challengeId, guessed[i % 3].wrongCode);
  for (let i = 0; i < 9; i++) expect((await guess(i)).status).toBe(400);
  const ninth = await seedCode(accountA, { address });
  expect((await verify(ninth.challengeId, ninth.code)).status).toBe(200);
  expect((await guess(9)).status).toBe(400);

  const next = await seedCode(accountA, { address });
  const refused = await verify(next.challengeId, next.code);
  expect(refused.status).toBe(400);
  expect(await refused.json()).toEqual(refusedCode);
  expect(refused.headers.get("retry-after")).toBeNull();
  expect(await challengeRow(next.challengeId)).toEqual({ consumed_at: null, attempts: 0, failed_attempts: 0 });

  // Another address, and the same address on the website, carry on.
  const other = await seedCode(accountA);
  expect((await verify(other.challengeId, other.code)).status).toBe(200);
  const onSite = await seedCode(accountA, { address, channel: "web" });
  expect((await verifyOtp({ challengeId: onSite.challengeId, code: onSite.code })).userAccountId).toBe(accountA);

  // The oldest wrong codes leave the count a day after they stopped working.
  await pool.query("update auth_otp_challenges set expires_at=now()-interval '23 hours 59 minutes' where id=$1", [guessed[0].challengeId]);
  expect((await verify(next.challengeId, next.code)).status).toBe(400);
  await pool.query("update auth_otp_challenges set expires_at=now()-interval '24 hours 1 second' where id=$1", [guessed[0].challengeId]);
  expect((await verify(next.challengeId, next.code)).status).toBe(200);
});

test("wrong codes sent all at once can't get past the cap for an address", async () => {
  const address = `rush-${runId}@example.org`;
  const codes = await Promise.all([1, 2, 3, 4].map(() => seedCode(null, { address })));
  const guesses = await Promise.allSettled(Array.from({ length: 24 }, (_, i) => verifyOtp({ challengeId: codes[i % 4].challengeId, code: codes[i % 4].wrongCode, channel: "app" })));
  const reasons = guesses.map((guess) => (guess as PromiseRejectedResult).reason.message);
  expect(reasons.filter((reason) => reason === "Incorrect verification code")).toHaveLength(10);
  expect((await pool.query("select sum(failed_attempts)::int as count from auth_otp_challenges where identifier_lookup=$1", [address])).rows[0].count).toBe(10);
});

test("one copy of the app gets 10 wrong codes a day, across addresses and all at once", async () => {
  test.skip(!process.env.REDIS_URL, "needs Redis");
  const key = `wrong-${runId}`;
  const verify = (attestKeyId: string, challengeId: string, code: string) => verifyOtp({ challengeId, code, channel: "app", attestKeyId });
  const codes = await Promise.all(Array.from({ length: 15 }, () => seedCode(null)));
  const wrong = ({ challengeId, wrongCode }: (typeof codes)[number]) => verify(key, challengeId, wrongCode).then(() => "signed in", (error: Error) => error.message);
  // Part of the way there first, so the ones sent together have to share what's left.
  const answers = [];
  for (const code of codes.slice(0, 5)) answers.push(await wrong(code));
  answers.push(...await Promise.all(codes.slice(5).map(wrong)));
  expect(answers.filter((answer) => answer === "Incorrect verification code")).toHaveLength(10);
  const right = await seedCode(accountA);
  await expect(verify(key, right.challengeId, right.code)).rejects.toMatchObject({ code: "too_many_requests" });
  expect((await verify(`other-${runId}`, right.challengeId, right.code)).userAccountId).toBe(accountA);
});

test("one copy of the app gets 10 codes an hour, across addresses", async () => {
  test.skip(!process.env.REDIS_URL, "needs Redis");
  // The hour is a clock hour, so don't start in the last seconds of one.
  const secondsLeft = 3600 - (Date.now() / 1000) % 3600;
  if (secondsLeft < 15) await new Promise((resolve) => setTimeout(resolve, (secondsLeft + 0.5) * 1000));
  const ask = (i: number, attestKeyId: string) => withEnv(gateOff, () => requestOtp({ identifier: `hour-${i}-${runId}@example.org`, channel: "app", attestKeyId }));
  for (let i = 0; i < 10; i++) expect((await ask(i, `asks-${runId}`)).ok).toBe(true);
  await expect(ask(10, `asks-${runId}`)).rejects.toMatchObject({ code: "too_many_requests" });
  expect(await challengesFor(`hour-10-${runId}@example.org`)).toBe(0);
  expect((await ask(10, `asks-more-${runId}`)).ok).toBe(true);
});

test("over the daily cap, the app's code request is a 429 and the website still sends codes", async () => {
  test.skip(!process.env.REDIS_URL, "needs Redis");
  const identifier = `daily-${runId}@example.org`;
  await withEnv({ ...gateOff, APP_SIGNIN_DAILY_CAP: "0" }, async () => {
    const res = await send(appCodeRequest, JSON.stringify({ identifier }));
    expect(res.status).toBe(429);
    expect(await res.json()).toEqual({ error: { code: "too_many_requests", message: "Too many codes have been asked for. Try again later." } });
    expect(Number(res.headers.get("retry-after"))).toBeGreaterThan(0);
    expect(await challengesFor(identifier)).toBe(0);
    expect((await requestOtp({ identifier })).ok).toBe(true);
  });
});

test("the first app code past half of the daily cap is reported once, with nothing personal", async () => {
  test.skip(!process.env.REDIS_URL, "needs Redis");
  const message = "App sign-in codes passed half of the daily cap";
  const forget = () => pool.query("delete from application_errors where message=$1 returning occurrence_count::int as times,route_path,metadata", [message]);
  const redis = getRedis()!;
  if (redis.status === "wait") await redis.connect();
  const day = Math.floor(Date.now() / 86_400_000) * 86_400;
  const alerted = `v1:rl:app-codes:day:half:${day}`;
  await redis.del(alerted);
  await forget();
  const sentToday = Number(await redis.get(`v1:rl:app-codes:day:all:${day}`));
  try {
    await withEnv({ ...gateOff, APP_SIGNIN_DAILY_CAP: String(sentToday + 3) }, async () => {
      for (let i = 0; i < 3; i++) expect((await send(appCodeRequest, JSON.stringify({ identifier: `half-${i}-${runId}@example.org` }))).status).toBe(200);
    });
    expect((await forget()).rows).toEqual([{ times: 1, route_path: "/api/v1/auth/code/request", metadata: { channel: "app" } }]);
  } finally {
    await redis.del(alerted);
  }
});

test("with Redis down, the app's code request answers unavailable and the failure is reported", async () => {
  test.skip(!process.env.REDIS_URL, "needs Redis");
  const identifier = `down-${runId}@example.org`;
  const outage = "connect ECONNREFUSED for a test";
  await withBroken(getRedis() as never, "incr", () => Promise.reject(new Error(outage)), async () => {
    const res = await sendWithGateOff(appCodeRequest, { identifier });
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ error: { code: "unavailable", message: "Sign-in isn't available right now. Try again in a few minutes." } });
    expect(await challengesFor(identifier)).toBe(0);
  });
  const reported = await pool.query("delete from application_errors where message=$1", [outage]);
  expect(reported.rowCount).toBe(1);
});

test("a signed request is counted for its copy of the app, and needs Redis", async () => {
  test.skip(!process.env.REDIS_URL, "needs Redis");
  const address = "someone@example.org"; // Who the signed fixtures ask for
  const { keyId } = attestInput("valid");
  const sendSigned = (handler: V1Handler, name: string) => send(handler, Buffer.from(signed[name].body, "base64").toString(), {
    "x-bandwagon-attest-key": keyId,
    "x-bandwagon-attest-challenge": signed[name].challenge,
    "x-bandwagon-attest-assertion": signed[name].assertion,
  });
  const clean = async () => {
    await pool.query("delete from auth_otp_challenges where identifier_lookup=$1", [address]);
    const counted = await getRedis()!.keys(`v1:rl:*${keyId.replace(/[*?[\]\\]/g, "?")}*`);
    if (counted.length) await getRedis()!.del(counted);
  };
  await withEnv({ APP_ATTEST_MODE: "enforce" }, () => withAttestFixtures(async () => {
    try {
      await clean();
      expect(await registerKey(attestInput("valid"), attestTrust)).toBe(true);
      const again = async () => { await forgetFixtureChallenges(); await pool.query("update app_attest_keys set sign_count=0 where key_id=$1", [keyId]); };
      const redisUrl = env.REDIS_URL;
      env.REDIS_URL = undefined;
      try {
        for (const handler of [appCodeRequest, appCodeVerify]) {
          await again();
          const res = await sendSigned(handler, "first");
          expect(res.status).toBe(503);
          expect((await res.json()).error.code).toBe("unavailable");
        }
      } finally {
        env.REDIS_URL = redisUrl;
      }
      expect(await challengesFor(address)).toBe(0);

      await again();
      expect((await sendSigned(appCodeRequest, "first")).status).toBe(200);
      const [hourly] = (await getRedis()!.keys("v1:rl:*")).filter((name) => name.includes(keyId) && name.includes("hour"));
      expect(await getRedis()!.get(hourly)).toBe("1");
      await getRedis()!.set(hourly, "10", "KEEPTTL");
      const refused = await sendSigned(appCodeRequest, "second");
      expect(refused.status).toBe(429);
      expect(Number(refused.headers.get("retry-after"))).toBeGreaterThan(0);
      expect(await challengesFor(address)).toBe(1);
    } finally {
      await clean();
    }
  }));
});

test("the app can't finish a sign-up, and a managed student's first sign-in works", async () => {
  test.skip(!appGateOpen, "the app gate is closed in this run");
  const verify = (challengeId: string, code: string) => api.post("/api/v1/auth/code/verify", { data: { challengeId, code, device: { label: "First iPhone" } } });
  const signUp = await seedCode(null, { purpose: "sign_up" });
  for (const code of [signUp.code, signUp.wrongCode]) {
    const res = await verify(signUp.challengeId, code);
    expect(res.status()).toBe(400);
    expect(await res.json()).toEqual(refusedCode);
  }
  expect((await pool.query("select 1 from people where display_name=$1", [`Newcomer ${runId}`])).rowCount).toBe(0);
  expect((await challengeRow(signUp.challengeId)).consumed_at).toBeNull();

  const student = await seedManagedStudentWithAppSession(orgA);
  await pool.query("delete from user_accounts where person_id=$1", [student.personId]);
  const claim = await seedCode(null, { purpose: "managed_student_claim", address: `student-${student.personId}@example.org`, personId: student.personId });
  const claimed = await verify(claim.challengeId, claim.code);
  expect(claimed.status()).toBe(200);
  expect((await claimed.json()).session.person).toMatchObject({ id: student.personId, type: "minor" });
});

test("every refused code takes at least 600 ms", async () => {
  test.skip(!appGateOpen, "the app gate is closed in this run");
  const code = await seedCode(accountA);
  const used = await seedCode(accountA, { consumed: true });
  const signUp = await seedCode(null, { purpose: "sign_up" });
  const capped = await seedCode(accountA);
  await pool.query("update auth_otp_challenges set attempts=1,failed_attempts=10 where id=$1", [capped.challengeId]);
  for (const data of [
    { challengeId: code.challengeId, code: code.wrongCode },
    { challengeId: used.challengeId, code: used.code },
    { challengeId: signUp.challengeId, code: signUp.code },
    { challengeId: capped.challengeId, code: capped.code },
    { challengeId: crypto.randomUUID(), code: "123456" },
    { challengeId: "not-a-uuid" },
  ]) {
    const startedAt = performance.now();
    const res = await api.post("/api/v1/auth/code/verify", { data });
    expect(await res.json()).toEqual(refusedCode);
    expect(performance.now() - startedAt).toBeGreaterThanOrEqual(600);
  }
});

test("a refused code holds no database connection while it waits", async () => {
  const { challengeId, wrongCode } = await seedCode(accountA);
  const answer = sendWithGateOff(appCodeVerify, { challengeId, code: wrongCode });
  await expect.poll(async () => (await challengeRow(challengeId)).failed_attempts, { intervals: [20] }).toBe(1);
  await new Promise((resolve) => setTimeout(resolve, 100));
  const db = getDb()!;
  expect(db.totalCount - db.idleCount).toBe(0);
  let answered = false;
  void answer.then(() => { answered = true; });
  await Promise.resolve();
  expect(answered).toBe(false);
  expect((await answer).status).toBe(400);
});

test("when something fails after the sign-in, no session or phone is left behind", async () => {
  const account = await seedAccount(`Adult Cleanup ${runId}`, orgA);
  const { challengeId, code } = await seedCode(account);
  const failure = `forced failure ${runId}`;
  await withBroken(getDb() as never, "query", (query, ...args) => String(args[0]).includes("from organizations") ? Promise.reject(new TypeError(failure)) : query(...args), async () => {
    const res = await sendWithGateOff(appCodeVerify, { challengeId, code, device: { label: "Cleanup iPhone" } });
    expect(res.status).toBe(500);
    expect((await res.json()).error.code).toBe("server_problem");
  });
  await pool.query("delete from application_errors where error_name='TypeError' and message like 'forced failure%'");
  const left = await pool.query("select s.revoked_at as session_ended,d.revoked_at as phone_removed from auth_sessions s join app_devices d on d.id=s.device_id where s.user_account_id=$1", [account]);
  expect(left.rowCount).toBe(1);
  expect(left.rows[0].session_ended).not.toBeNull();
  expect(left.rows[0].phone_removed).not.toBeNull();
});

// ---- Passkeys ----

const refusedPasskey = { error: { code: "not_signed_in", message: "That passkey didn't work." } };
const madeUpResponse = { id: "A".repeat(27), rawId: "A".repeat(27), type: "public-key", clientExtensionResults: {}, response: { clientDataJSON: "e30", authenticatorData: "AAAA", signature: "AAAA" } };
const passkeyRow = async (credentialId: string) => (await pool.query("select id,person_id,rp_id,nickname,counter,last_used_at from webauthn_credentials where credential_id=$1", [credentialId])).rows[0];

/** How many passkey challenges are waiting, wherever they're kept. */
async function waitingPasskeyChallenges() {
  const rows = (await pool.query("select count(*)::int as count from webauthn_challenges")).rows[0].count as number;
  const redis = getRedis();
  if (redis?.status === "wait") await redis.connect();
  return rows + (redis ? (await redis.keys("bandwagon:webauthn:*")).length : 0);
}

const passkeyOptions = async () => {
  const res = await api.post("/api/v1/auth/passkey/options");
  expect(res.status()).toBe(200);
  return (await res.json()) as { flowId: string; options: { challenge: string; rpId: string } };
};
const passkeyVerify = (data: unknown) => api.post("/api/v1/auth/passkey/verify", { data });

/** Adds a passkey through the app for whoever this token belongs to. */
async function addPasskey(token: string) {
  const passkey = softPasskey();
  const asked = await api.post("/api/v1/passkeys/options", { headers: bearer(token) });
  expect(asked.status()).toBe(200);
  const { flowId, options } = await asked.json();
  const added = await api.post("/api/v1/passkeys/verify", { headers: bearer(token), data: { flowId, response: passkey.register(options) } });
  expect(added.status()).toBe(200);
  return { passkey, asked: { flowId, options }, added: await added.json() };
}

test("with the app gate closed, both passkey sign-in routes answer unavailable, store nothing and ask the database nothing", async () => {
  const waiting = await waitingPasskeyChallenges();
  const bodies = [["options", {}], ["verify", { flowId: "a".repeat(43), response: madeUpResponse }], ["verify", { admin: true }]] as const;
  if (!appGateOpen) {
    for (const [route, data] of bodies) {
      const res = await api.post(`/api/v1/auth/passkey/${route}`, { data });
      expect(res.status()).toBe(503);
      expect(await res.json()).toEqual(gateClosed);
    }
  }
  let queries = 0;
  await withBroken(getDb() as never, "query", (query, ...args) => { queries++; return query(...args); }, () => withEnv({ APP_ATTEST_MODE: undefined }, async () => {
    for (const [route, data] of bodies) {
      const res = await send(route === "options" ? appPasskeyOptions : appPasskeyVerify, JSON.stringify(data));
      expect(res.status).toBe(503);
      expect(await res.json()).toEqual(gateClosed);
    }
  }));
  expect(queries).toBe(0);
  expect(await waitingPasskeyChallenges()).toBe(waiting);
});

test("passkey options hold a flow ID and a challenge, with no cookie and no Origin needed", async () => {
  test.skip(!appGateOpen, "the app gate is closed in this run");
  const res = await api.post("/api/v1/auth/passkey/options");
  expect(res.status()).toBe(200);
  expect(res.headers()["set-cookie"]).toBeUndefined();
  const body = await res.json();
  expect(schemas.passkeyOptionsResponse.parse(body)).toEqual(body);
  expect(body.flowId).toMatch(/^[A-Za-z0-9_-]{43}$/);
  expect(body.options.challenge.length).toBeGreaterThan(20);
  expect(body.options.userVerification).toBe("required");
  expect((await passkeyOptions()).flowId).not.toBe(body.flowId);
});

test("a passkey added in the app signs the phone in, once", async () => {
  test.skip(!appGateOpen, "the app gate is closed in this run");
  const account = await seedAccount(`Adult Passkey ${runId}`, orgA);
  const personId = await personIdFor(account);
  const { passkey, asked, added } = await addPasskey((await seedAppSession(account)).token);
  expect(schemas.passkeyOptionsResponse.parse(asked)).toEqual(asked);
  expect(schemas.passkeyRegisterResponse.parse(added)).toEqual(added);
  const stored = await passkeyRow(passkey.id);
  expect(stored).toMatchObject({ id: added.passkey.id, person_id: personId, nickname: "iPhone" });

  const { flowId, options } = await passkeyOptions();
  expect(stored.rp_id).toBe(options.rpId);
  const userHandle = Buffer.from(personId.replace(/-/g, ""), "hex").toString("base64url");
  const data = { flowId, response: passkey.signIn(options, { counter: 5, userHandle }), device: { label: "  Pat's\u0007 iPhone  ", appVersion: "1.0.0" } };
  const res = await passkeyVerify(data);
  expect(res.status()).toBe(200);
  expect(res.headers()["set-cookie"]).toBeUndefined();
  const body = await res.json();
  expect(schemas.codeVerifyResponse.parse(body)).toEqual(body);
  expect(body.session.person.id).toBe(personId);
  const phone = await pool.query("select s.client_kind,s.ip_hash,d.platform,d.label,d.app_version from auth_sessions s join app_devices d on d.id=s.device_id where s.token_hash=$1", [tokenHash(body.token)]);
  expect(phone.rows).toEqual([{ client_kind: "ios", ip_hash: null, platform: "ios", label: "Pat's iPhone", app_version: "1.0.0" }]);
  expect(await passkeyRow(passkey.id)).toMatchObject({ counter: "5" });

  // The same request again, then a new one whose counter doesn't move.
  const again = await passkeyVerify(data);
  const next = await passkeyOptions();
  const stuck = await passkeyVerify({ flowId: next.flowId, response: passkey.signIn(next.options, { counter: 5 }) });
  for (const refused of [again, stuck]) {
    expect(refused.status()).toBe(401);
    expect(await refused.json()).toEqual(refusedPasskey);
  }

  const written = await pool.query(
    "select metadata::text as text from audit_events where actor_person_id=$1 and action like 'auth.passkey%' union all select metadata::text from auth_events where person_id=$1", [personId],
  );
  expect(written.rowCount).toBeGreaterThanOrEqual(5);
  for (const { text } of written.rows) {
    for (const secret of ["Pat", passkey.id, body.token, flowId, options.challenge]) expect(text).not.toContain(secret);
  }
});

test("every passkey that doesn't work gets the identical answer", async () => {
  test.skip(!appGateOpen, "the app gate is closed in this run");
  const account = await seedAccount(`Adult Refused ${runId}`, orgA);
  const { passkey } = await addPasskey((await seedAppSession(account)).token);
  const other = await addPasskey((await seedAppSession(accountB)).token);
  const attempts: Array<(asked: Awaited<ReturnType<typeof passkeyOptions>>) => unknown> = [
    ({ flowId }) => ({ flowId, response: madeUpResponse }),
    ({ flowId }) => ({ flowId, response: {} }),
    ({ flowId }) => ({ flowId, response: "nope" }),
    ({ flowId }) => ({ flowId, response: { ...madeUpResponse, id: "\u0000" } }),
    ({ flowId }) => ({ flowId }),
    ({ options }) => ({ response: passkey.signIn(options) }),
    ({ options }) => ({ flowId: "a".repeat(43), response: passkey.signIn(options) }),
    ({ options }) => ({ flowId: "\u0000", response: passkey.signIn(options) }),
    ({ flowId, options }) => ({ flowId, response: softPasskey().signIn(options) }), // nobody's passkey
    ({ flowId, options }) => ({ flowId, response: { ...other.passkey.signIn(options), id: passkey.id, rawId: passkey.id } }), // someone else's signature
    ({ flowId, options }) => ({ flowId, response: passkey.signIn({ ...options, challenge: "AAAA" }) }),
    ({ flowId, options }) => ({ flowId, response: passkey.signIn(options, { origin: "https://evil.example" }) }),
    ({ flowId, options }) => ({ flowId, response: passkey.signIn(options, { userHandle: "AAAA" }) }),
  ];
  for (const [i, attempt] of attempts.entries()) {
    const res = await passkeyVerify(attempt(await passkeyOptions()));
    expect(res.status(), `attempt ${i}`).toBe(401);
    expect(await res.json(), `attempt ${i}`).toEqual(refusedPasskey);
  }
  await pool.query("update user_accounts set status='suspended' where id=$1", [account]);
  const { flowId, options } = await passkeyOptions();
  const suspended = await passkeyVerify({ flowId, response: passkey.signIn(options) });
  expect(suspended.status()).toBe(401);
  expect(await suspended.json()).toEqual(refusedPasskey);

  const extra = await passkeyVerify({ flowId, response: madeUpResponse, admin: true });
  expect(extra.status()).toBe(400);
  expect(await extra.json()).toEqual(checkInput);
});

test("a flow ID works once, even when the first try was no good", async () => {
  test.skip(!appGateOpen, "the app gate is closed in this run");
  const { passkey } = await addPasskey((await seedAppSession(accountA)).token);
  const { flowId, options } = await passkeyOptions();
  expect((await passkeyVerify({ flowId, response: madeUpResponse })).status()).toBe(401);
  const res = await passkeyVerify({ flowId, response: passkey.signIn(options) });
  expect(res.status()).toBe(401);
  expect(await res.json()).toEqual(refusedPasskey);
});

test("a passkey made on a community address signs in to the app, and app and website flows don't mix", async () => {
  const hostname = `${runId.slice(-20).replace(/^-+/, "")}.bandwagon.club`;
  await pool.query("insert into organization_domains(organization_id,hostname,domain_type,status) values($1,$2,'platform','active')", [orgA, hostname]);
  const account = await seedAccount(`Adult Community ${runId}`, orgA);
  const identity = (await identityForSessionToken((await seedWebSession(account)).token, ["web"]))!;
  const fromSite = (host: string) => new Request(`https://${host}/api/auth/passkey`, { method: "POST", headers: { host, origin: `https://${host}` } });

  await withEnv({ ...gateOff, APP_URL: "https://bandwagon.club" }, async () => {
    const passkey = softPasskey();
    const created = await startPasskeyRegistration(fromSite(hostname), identity);
    await finishPasskeyRegistration(fromSite(hostname), identity, { response: passkey.register(created, `https://${hostname}`) });

    const asked = await (await send(appPasskeyOptions, "")).json();
    expect(asked.options.rpId).toBe("bandwagon.club");
    const res = await send(appPasskeyVerify, JSON.stringify({ flowId: asked.flowId, response: passkey.signIn(asked.options) }));
    expect(res.status).toBe(200);
    expect((await res.json()).session.person.id).toBe(identity.personId);

    // Same passkey, same address, and still a website flow can't finish in the app or the other way around.
    const site = await startPasskeySignIn(fromSite("bandwagon.club"));
    const crossed = await send(appPasskeyVerify, JSON.stringify({ flowId: site.flowId, response: passkey.signIn(site.options) }));
    expect(crossed.status).toBe(401);
    expect(await crossed.json()).toEqual(refusedPasskey);
    const app = await (await send(appPasskeyOptions, "")).json();
    const onSite = (flowId: string, options: { challenge: string; rpId?: string }) => finishPasskeySignIn(fromSite("bandwagon.club"), { flowId, response: passkey.signIn(options) });
    await expect(onSite(app.flowId, app.options)).rejects.toThrow("We could not sign you in with that passkey.");
    // The website still finishes its own.
    expect((await onSite(site.flowId, site.options)).personId).toBe(identity.personId);
  });
});

test("adding a passkey needs an app sign-in from the last ten minutes, and a flow ID from the same phone", async () => {
  for (const path of ["/api/v1/passkeys/options", "/api/v1/passkeys/verify"]) {
    for (const headers of [{}, bearer(webTokenA), { cookie: `bw_session=${webTokenA}` }] as Record<string, string>[]) {
      expect((await api.post(path, { headers, data: {} })).status(), path).toBe(401);
    }
  }
  const account = await seedAccount(`Adult Adding ${runId}`, orgA);
  const { token } = await seedAppSession(account);
  const { token: secondPhone } = await seedAppSession(account);
  const ask = async (by: string) => (await api.post("/api/v1/passkeys/options", { headers: bearer(by) })).json();
  const finish = (by: string, data: unknown) => api.post("/api/v1/passkeys/verify", { headers: bearer(by), data });
  const expired = { error: { code: "bad_request", message: "That request expired. Try adding the passkey again." } };

  const passkey = softPasskey();
  const first = await ask(token);
  const response = passkey.register(first.options);
  for (const [by, flowId] of [[secondPhone, first.flowId], [token, "a".repeat(43)], [token, "\u0000"]]) {
    const res = await finish(by, { flowId, response });
    expect(res.status()).toBe(400);
    expect(await res.json()).toEqual(expired);
  }
  expect((await finish(token, { flowId: first.flowId, response })).status()).toBe(200);
  expect(await (await finish(token, { flowId: first.flowId, response })).json()).toEqual(expired);
  for (const data of [{}, { flowId: first.flowId, response, nickname: "x" }]) expect(await (await finish(token, data)).json()).toEqual(checkInput);

  const second = await ask(token);
  expect(second.options.excludeCredentials.map((c: { id: string }) => c.id)).toEqual([passkey.id]);
  await pool.query("update auth_sessions set created_at=now()-interval '11 minutes' where token_hash=$1", [tokenHash(token)]);
  const tooOld = { error: { code: "not_allowed", message: "For your security, sign in again before adding a passkey." } };
  for (const res of [await api.post("/api/v1/passkeys/options", { headers: bearer(token) }), await finish(token, { flowId: second.flowId, response: softPasskey().register(second.options) })]) {
    expect(res.status()).toBe(403);
    expect(await res.json()).toEqual(tooOld);
  }
});

test("an account can start adding a passkey 10 times an hour, and the answer says how long to wait", async () => {
  const account = await seedAccount(`Adult Eager ${runId}`, orgA);
  const { token } = await seedAppSession(account);
  const bucket = `passkey-reg:${account}`;
  await pool.query("insert into auth_rate_limit_events(bucket,created_at) select $1,now()-interval '30 minutes' from generate_series(1,10)", [bucket]);
  const res = await api.post("/api/v1/passkeys/options", { headers: bearer(token) });
  expect(res.status()).toBe(429);
  expect((await res.json()).error.code).toBe("too_many_requests");
  const retryAfter = Number(res.headers()["retry-after"]);
  expect(retryAfter).toBeGreaterThan(29 * 60);
  expect(retryAfter).toBeLessThanOrEqual(30 * 60);
  await pool.query("delete from auth_rate_limit_events where bucket=$1", [bucket]);
});

test("one copy of the app can start 20 passkey sign-ins an hour, and an unsigned request gets nothing", async () => {
  test.skip(!process.env.REDIS_URL, "needs Redis");
  const path = "/api/v1/auth/passkey/options";
  const app = softAppKey("ABCDE12345.club.bandwagon.app");
  const countedKeys = async () => (await getRedis()!.keys("v1:rl:*")).filter((name) => name.includes(app.keyId));
  await pool.query("insert into app_attest_keys(key_id,public_key,environment) values($1,$2,'production')", [app.keyId, app.publicKey]);
  try {
    await withEnv({ APP_ATTEST_MODE: "enforce", APPLE_TEAM_ID: "ABCDE12345", IOS_BUNDLE_ID: "club.bandwagon.app" }, async () => {
      const start = () => send(appPasskeyOptions, "", app.sign(path, "", issueChallenge()), path);
      const waiting = await waitingPasskeyChallenges();
      const unsigned = await send(appPasskeyOptions, "", {}, path);
      expect(unsigned.status).toBe(403);
      expect(await unsigned.json()).toEqual(refusedApp);
      expect(await waitingPasskeyChallenges()).toBe(waiting);

      expect((await start()).status).toBe(200);
      const [hourly] = await countedKeys();
      expect(await getRedis()!.get(hourly)).toBe("1");
      await getRedis()!.set(hourly, "19", "KEEPTTL");
      expect((await start()).status).toBe(200);
      const stored = await waitingPasskeyChallenges();
      const refused = await start();
      expect(refused.status).toBe(429);
      expect(await refused.json()).toEqual({ error: { code: "too_many_requests", message: "Too many passkey attempts. Try again later." } });
      expect(Number(refused.headers.get("retry-after"))).toBeGreaterThan(0);
      expect(await waitingPasskeyChallenges()).toBe(stored);
    });
  } finally {
    await pool.query("delete from app_attest_keys where key_id=$1", [app.keyId]);
    const counted = await countedKeys();
    if (counted.length) await getRedis()!.del(counted);
  }
});

test("with passkeys turned off, the app hears that they're unavailable", async () => {
  await withEnv({ ...gateOff, PASSKEYS_ENABLED: "false" }, async () => {
    for (const [handler, data] of [[appPasskeyOptions, {}], [appPasskeyVerify, { flowId: "a".repeat(43), response: madeUpResponse }]] as const) {
      const res = await send(handler, JSON.stringify(data));
      expect(res.status).toBe(503);
      expect(await res.json()).toEqual({ error: { code: "unavailable", message: "Passkeys are turned off" } });
    }
  });
});

test("when something fails after a passkey sign-in, no session or phone is left behind", async () => {
  const account = await seedAccount(`Adult Passkey Cleanup ${runId}`, orgA);
  const { passkey } = await addPasskey((await seedAppSession(account)).token);
  // This process and the server can run with different settings, so both ends are set here.
  await pool.query("update webauthn_credentials set rp_id='bandwagon.club' where credential_id=$1", [passkey.id]);
  const failure = `forced failure ${runId}`;
  const verify = async () => {
    const asked = await (await send(appPasskeyOptions, "")).json();
    return send(appPasskeyVerify, JSON.stringify({ flowId: asked.flowId, response: passkey.signIn(asked.options), device: { label: "Passkey Cleanup" } }));
  };
  const left = () => pool.query("select 1 from auth_sessions s join app_devices d on d.id=s.device_id where s.user_account_id=$1 and d.label='Passkey Cleanup' and (s.revoked_at is null or d.revoked_at is null)", [account]);
  const made = async () => (await pool.query("select 1 from app_devices where user_account_id=$1 and label='Passkey Cleanup'", [account])).rowCount;
  await withEnv({ ...gateOff, APP_URL: "https://bandwagon.club" }, async () => {
    await withBroken(getDb() as never, "query", (query, ...args) => String(args[0]).includes("from organizations") ? Promise.reject(new TypeError(failure)) : query(...args), async () => {
      const res = await verify();
      expect(res.status).toBe(500);
      expect((await res.json()).error.code).toBe("server_problem");
    });
    expect(await made()).toBe(1);
    expect((await left()).rowCount).toBe(0);
    // The account stops being able to sign in right after the passkey was accepted.
    await withBroken(getDb() as never, "query", (query, ...args) => String(args[0]).includes("from auth_sessions s") ? Promise.resolve({ rows: [], rowCount: 0 }) : query(...args), async () => {
      const res = await verify();
      expect(res.status).toBe(401);
      expect(await res.json()).toEqual(refusedPasskey);
    });
    expect(await made()).toBe(2);
    expect((await left()).rowCount).toBe(0);
  });
  await pool.query("delete from application_errors where error_name='TypeError' and message like 'forced failure%'");
});

// ---- The website's Security page: the same phones, signed in with the website cookie ----

const webCookie = (token: string) => ({ cookie: `bw_session=${token}` });
const signedOutAudits = (personId: string) => pool.query("select 1 from audit_events where actor_person_id=$1 and action='app_signed_out'", [personId]);

/** An account of its own with one phone and a website sign-in. */
async function seedPhoneAndWebsite(name: string, label = "Test iPhone") {
  const seeded = await seedAccountOnPhone(name, label);
  return { ...seeded, web: (await seedWebSession(seeded.account)).token, deviceId: (await pool.query("select id from app_devices where user_account_id=$1", [seeded.account])).rows[0].id as string };
}

test("a phone with no live session is listed as signed out until it's removed", async () => {
  const account = await seedAccount(`Adult Signed Out ${runId}`, orgA);
  const current = await seedAppSession(account, "Live iPhone");
  const expired = await seedAppSession(account, "Expired iPhone");
  const revoked = await seedAppSession(account, "Revoked iPhone");
  const idle = await seedAppSession(account, "Idle iPhone");
  await pool.query("insert into app_devices(user_account_id,platform,label) values($1,'ios','No Session iPhone')", [account]);
  await pool.query("update auth_sessions set expires_at=now()-interval '1 minute' where device_id=$1", [expired.deviceId]);
  await pool.query("update auth_sessions set revoked_at=now() where device_id=$1", [revoked.deviceId]);
  await pool.query("update auth_sessions set last_seen_at=now()-interval '400 days' where device_id=$1", [idle.deviceId]);
  const expected = { "Live iPhone": true, "Expired iPhone": false, "Revoked iPhone": false, "Idle iPhone": false, "No Session iPhone": false };
  const byLabel = (devices: ListedDevice[]) => Object.fromEntries(devices.map((d) => [d.label, d.signedIn]));
  const devices = await listedDevices(current.token);
  expect(byLabel(devices)).toEqual(expected);
  expect(schemas.devicesResponse.parse({ devices })).toEqual({ devices });
  const res = await api.get("/api/auth/devices", { headers: webCookie((await seedWebSession(account)).token) });
  expect(byLabel((await res.json()).devices)).toEqual(expected);
});

test("a website sign-in lists the account's phones and removes one, which is signed out", async () => {
  const phone = await seedPhoneAndWebsite("Adult Lost Phone", "Lost At The Game");
  await seedAccountOnPhone("Adult Elsewhere", "Not Listed iPhone");
  const res = await api.get("/api/auth/devices", { headers: webCookie(phone.web) });
  expect(res.status()).toBe(200);
  expect(res.headers()["cache-control"]).toBe("no-store, private");
  const listed = await res.json();
  expect(listed.readOnly).toBe(false);
  expect(listed.devices.map((d: ListedDevice) => [d.id, d.label, d.signedIn, d.current])).toEqual([[phone.deviceId, "Lost At The Game", true, false]]);

  const removed = await api.delete(`/api/auth/devices/${phone.deviceId}`, { headers: webCookie(phone.web) });
  expect(removed.status()).toBe(200);
  expect(removed.headers()["cache-control"]).toBe("no-store, private");
  expect(await removed.json()).toEqual({ ok: true });
  const next = await api.get("/api/v1/session", { headers: bearer(phone.token) });
  expect(next.status()).toBe(401);
  expect((await next.json()).error.code).toBe("not_signed_in");
  expect((await removalAudits(phone.deviceId)).rows).toEqual([{ actor_person_id: phone.personId, target_type: "app_device", metadata: {} }]);
  expect((await (await api.get("/api/auth/devices", { headers: webCookie(phone.web) })).json()).devices).toEqual([]);
  // The website stays signed in.
  expect((await api.get("/api/auth/session", { headers: webCookie(phone.web) })).status()).toBe(200);
});

test("a website sign-in can't remove another account's phone", async () => {
  const mine = await seedPhoneAndWebsite("Adult Nosy");
  const theirs = await seedPhoneAndWebsite("Adult Target");
  const remove = (id: string) => api.delete(`/api/auth/devices/${id}`, { headers: webCookie(mine.web) });
  const made = await remove("00000000-0000-4000-8000-000000000000");
  expect(made.status()).toBe(404);
  const expected = await made.body();
  for (const id of [theirs.deviceId, "not-a-uuid"]) {
    const res = await remove(id);
    expect(res.status(), id).toBe(404);
    expect((await res.body()).equals(expected), id).toBe(true);
  }
  expect(await revokedAt(theirs.deviceId)).toBeNull();
  expect((await removalAudits(theirs.deviceId)).rowCount).toBe(0);
});

test("the website phone routes need a website sign-in and never take a bearer token", async () => {
  const phone = await seedPhoneAndWebsite("Adult Cookie Only");
  for (const headers of [{}, bearer(phone.web), bearer(phone.token), webCookie(phone.token)] as Record<string, string>[]) {
    expect((await api.get("/api/auth/devices", { headers })).status()).toBe(401);
    expect((await api.delete(`/api/auth/devices/${phone.deviceId}`, { headers })).status()).toBe(401);
  }
  expect(await revokedAt(phone.deviceId)).toBeNull();
});

test("Support Mode shows the family's phones read-only and can't remove one", async () => {
  const operator = await seedPhoneAndWebsite("Operator", "Operator iPhone");
  const family = await seedPhoneAndWebsite("Adult Supported", "Family iPhone");
  const support = crypto.randomBytes(32).toString("base64url");
  await pool.query(
    "insert into platform_support_sessions(operator_user_account_id,target_user_account_id,reason,token_hash,expires_at) values($1,$2,'end to end test',$3,now()+interval '10 minutes')",
    [operator.account, family.account, lookupHash(support)],
  );
  const headers = { cookie: `bw_session=${operator.web}; bw_support=${support}` };
  const res = await api.get("/api/auth/devices", { headers });
  expect(res.status()).toBe(200);
  const listed = await res.json();
  expect(listed.readOnly).toBe(true);
  expect(listed.devices.map((d: ListedDevice) => d.label)).toEqual(["Family iPhone"]);
  for (const deviceId of [family.deviceId, operator.deviceId]) {
    const blocked = await api.delete(`/api/auth/devices/${deviceId}`, { headers });
    expect(blocked.status()).toBe(403);
    expect(blocked.headers()["x-bandwagon-support-mode"]).toBe("read-only");
    expect(await revokedAt(deviceId)).toBeNull();
  }
});

test("signing out on a phone stays signed in when it can't be audited", async () => {
  const phone = await seedPhoneAndWebsite("Adult Sign-Out Audit");
  const name = `e2e_block_audit_${crypto.randomBytes(6).toString("hex")}`;
  await pool.query(`create function ${name}() returns trigger language plpgsql as $$ begin raise exception 'audit blocked for a test'; end $$`);
  try {
    await pool.query(`create trigger ${name} before insert on audit_events for each row when (new.actor_person_id = '${phone.personId}') execute function ${name}()`);
    expect((await api.delete("/api/v1/session", { headers: bearer(phone.token) })).status()).toBe(500);
    expect(await revokedAt(phone.deviceId)).toBeNull();
    expect((await api.get("/api/v1/session", { headers: bearer(phone.token) })).status()).toBe(200);
  } finally {
    await pool.query(`drop trigger if exists ${name} on audit_events`);
    await pool.query(`drop function if exists ${name}()`);
  }
});

test("removing a phone locks its sessions before the phone, the same order as signing out", async () => {
  const phone = await seedPhoneAndWebsite("Adult Lock Order");
  const holder = await pool.connect();
  let removal: Promise<APIResponse> | undefined;
  try {
    await holder.query("begin");
    await holder.query("select 1 from auth_sessions where device_id=$1 for update", [phone.deviceId]);
    removal = api.delete(`/api/auth/devices/${phone.deviceId}`, { headers: webCookie(phone.web) });
    // Wait until the removal is stuck behind the session lock.
    await expect.poll(async () => (await pool.query("select count(*)::int as count from pg_stat_activity where $1::int=any(pg_blocking_pids(pid))", [(holder as any).processID])).rows[0].count, { timeout: 15_000 }).toBeGreaterThan(0);
    // Sign-out holds the session and then needs the phone, so the phone must still be free.
    await holder.query("select 1 from app_devices where id=$1 for update nowait", [phone.deviceId]);
  } finally {
    await holder.query("rollback");
    holder.release();
  }
  expect((await removal!).status()).toBe(200);
});

test("removing a phone while it signs out never fails", async () => {
  const account = await seedAccount(`Adult Race ${runId}`, orgA);
  const personId = await personIdFor(account);
  const web = (await seedWebSession(account)).token;
  const rounds = 40;
  for (let round = 0; round < rounds; round++) {
    const phone = await seedAppSession(account, `Race iPhone ${round}`);
    const [removal, signOut] = await Promise.all([
      api.delete(`/api/auth/devices/${phone.deviceId}`, { headers: webCookie(web) }),
      api.delete("/api/v1/session", { headers: bearer(phone.token) }),
    ]);
    // Whichever loses finds the phone already gone.
    expect([200, 404], `removal ${round}`).toContain(removal.status());
    expect([200, 401], `sign-out ${round}`).toContain(signOut.status());
    expect(await revokedAt(phone.deviceId)).not.toBeNull();
    // At most one audit row for each side that did the work, and at least one.
    const audits = (await removalAudits(phone.deviceId)).rowCount! + (await pool.query("select 1 from audit_events where action='app_signed_out' and target_id in (select id::text from auth_sessions where device_id=$1)", [phone.deviceId])).rowCount!;
    expect(audits, `audit rows ${round}`).toBe(1);
  }
  expect((await signedOutAudits(personId)).rowCount! + (await pool.query("select 1 from audit_events where actor_person_id=$1 and action='app_device_removed'", [personId])).rowCount!).toBe(rounds);
});

// ---- Edges ----

const noSuchPath = { error: { code: "not_found", message: "There's nothing at this address." } };
const wrongMethod = { error: { code: "bad_request", message: "That can't be done at this address." } };
const METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE"];
const expectPrivate = (res: APIResponse, name: string) => {
  expect(res.headers()["cache-control"], name).toBe("no-store, private");
  expect(res.headers()["x-robots-tag"], name).toBe("noindex, nofollow");
};

test("an unknown v1 path is not found in the v1 shape, whatever is sent to it", async () => {
  for (const path of ["/api/v1/nope", "/api/v1/devices/a/b", "/api/v1/auth", "/api/v1/account/nope?x=1"]) {
    for (const method of [...METHODS, "OPTIONS"]) {
      const res = await api.fetch(path, { method });
      expect(res.status(), `${method} ${path}`).toBe(404);
      expect(await res.json()).toEqual(noSuchPath);
      expectPrivate(res, `${method} ${path}`);
    }
  }
  const head = await api.head("/api/v1/nope");
  expect(head.status()).toBe(404);
  expectPrivate(head, "HEAD");
  for (const data of ["{broken", "a".repeat(20 * 1024)]) {
    const res = await api.post("/api/v1/nope", { headers: { "content-type": "application/json", authorization: "Bearer nonsense" }, data: Buffer.from(data) });
    expect(res.status()).toBe(404);
    expect(await res.json()).toEqual(noSuchPath);
  }
});

const madeUpPath = (path: string) => path.replace("{id}", "00000000-0000-4000-8000-000000000000");

test("every v1 route answers a method it doesn't have as a bad request", async () => {
  for (const path of new Set(v1Routes.map((route) => route.path))) {
    const has = v1Routes.filter((route) => route.path === path).map((route) => route.method as string);
    for (const method of METHODS.filter((name) => !has.includes(name))) {
      const res = await api.fetch(madeUpPath(path), { method });
      expect(res.status(), `${method} ${path}`).toBe(400);
      expect(await res.json(), `${method} ${path}`).toEqual(wrongMethod);
      expectPrivate(res, `${method} ${path}`);
    }
  }
});

test("no real v1 route or method is answered by the catch-all", async () => {
  // Nobody is signed in and nothing is sent, so none of these can change anything.
  for (const { method, path } of v1Routes) {
    const res = await api.fetch(madeUpPath(path), { method });
    const body = await res.json();
    expect(body, `${method} ${path}`).not.toEqual(noSuchPath);
    expect(body, `${method} ${path}`).not.toEqual(wrongMethod);
    expect([200, 400, 401, 403, 503], `${method} ${path} answered ${res.status()}`).toContain(res.status());
  }
  expect((await api.head("/api/v1/openapi.json")).status()).toBe(200);
});

const hung = () => new Promise<never>(() => {});
const redisHung = "Redis didn't answer within 150 ms";
const forgetReport = (message: string) => pool.query("delete from application_errors where message=$1 returning route_path,occurrence_count::int as times,metadata", [message]);

test("a hung Redis slows the account limit down three times, then not at all, and is reported once", async () => {
  test.skip(!process.env.REDIS_URL, "needs Redis");
  await forgetReport(redisHung);
  const ping = () => appPing(new Request(`${baseURL}/api/v1/ping`, { headers: { ...bearer(appTokenA), "x-bandwagon-organization": orgA } }), { params: Promise.resolve({}) });
  expect((await ping()).status).toBe(200);
  await withBroken(getRedis() as never, "incr", hung, async () => {
    for (let i = 0; i < 3; i++) {
      const startedAt = performance.now();
      expect((await ping()).status).toBe(200);
      expect(performance.now() - startedAt).toBeLessThan(1500);
    }
    const startedAt = performance.now();
    for (let i = 0; i < 10; i++) expect((await ping()).status).toBe(200);
    // Waiting on Redis each time would take at least 1,500 ms.
    expect(performance.now() - startedAt).toBeLessThan(1400);
  });
  expect((await forgetReport(redisHung)).rows).toEqual([{ route_path: "/api/v1/ping", times: 1, metadata: {} }]);
});

test("with Redis hung, app sign-in answers unavailable soon and holds no database connection", async () => {
  test.skip(!process.env.REDIS_URL, "needs Redis");
  await forgetReport(redisHung);
  const identifier = `hung-${runId}@example.org`;
  const { challengeId, code, wrongCode } = await seedCode(accountA);
  const verify = (sent: string) => verifyOtp({ challengeId, code: sent, channel: "app", attestKeyId: `hung-${runId}` });
  const soon = async (run: () => Promise<unknown>) => {
    const startedAt = performance.now();
    await run();
    expect(performance.now() - startedAt).toBeLessThan(1500);
  };
  await withBroken(getRedis() as never, "incr", hung, async () => {
    await soon(async () => {
      const res = await sendWithGateOff(appCodeRequest, { identifier });
      expect(res.status).toBe(503);
      expect((await res.json()).error.code).toBe("unavailable");
    });
    // The right code needs no count written, so only a wrong one gets this far.
    await soon(() => expect(verify(wrongCode)).rejects.toMatchObject({ code: "unavailable" }));
  });
  await withBroken(getRedis() as never, "get", hung, () => soon(() => expect(verify(code)).rejects.toMatchObject({ code: "unavailable" })));
  expect(await challengesFor(identifier)).toBe(0);
  // The wrong code still counts against the address.
  expect(await challengeRow(challengeId)).toEqual({ consumed_at: null, attempts: 1, failed_attempts: 1 });
  const db = getDb()!;
  expect(db.totalCount - db.idleCount).toBe(0);
  expect((await forgetReport(redisHung)).rows).toHaveLength(1);
});

test("wrong codes count against the address when Redis can't count them", async () => {
  test.skip(!process.env.REDIS_URL, "needs Redis");
  const address = `uncounted-${runId}@example.org`;
  const codes = await Promise.all([1, 2, 3].map(() => seedCode(accountA, { address })));
  const verify = (i: number, code: string) => verifyOtp({ challengeId: codes[i % 3].challengeId, code, channel: "app", attestKeyId: `uncounted-${runId}` });
  await withBroken(getRedis() as never, "incr", () => Promise.reject(new Error("connect ECONNREFUSED")), async () => {
    for (let i = 0; i < 10; i++) await expect(verify(i, codes[i % 3].wrongCode)).rejects.toMatchObject({ code: "unavailable" });
    const counted = await pool.query("select sum(failed_attempts)::int as failed,sum(attempts)::int as attempts from auth_otp_challenges where identifier_lookup=$1", [address]);
    expect(counted.rows).toEqual([{ failed: 10, attempts: 10 }]);
    // So the cap for the address holds through the outage.
    await expect(verify(1, codes[1].code)).rejects.toMatchObject({ code: "too_many_requests" });
  });
});

test("a challenge can't be used while Redis is hung", async () => {
  test.skip(!process.env.REDIS_URL, "needs Redis");
  await withBroken(getRedis() as never, "set", hung, async () => {
    const startedAt = performance.now();
    await expect(markChallengeUsed(issueChallenge())).rejects.toMatchObject({ code: "unavailable" });
    expect(performance.now() - startedAt).toBeLessThan(1000);
  });
});

test("with the gate enforcing and Redis hung, signed requests answer unavailable and are reported once", async () => {
  test.skip(!process.env.REDIS_URL, "needs Redis");
  await withEnv({ APP_ATTEST_MODE: "enforce" }, () => withAttestFixtures(async () => {
    const { keyId } = attestInput("valid");
    // This also uses a challenge, so Redis has answered since any earlier outage.
    expect(await registerKey(attestInput("valid"), attestTrust)).toBe(true);
    await forgetReport(redisHung);
    await withBroken(getRedis() as never, "set", hung, async () => {
      for (let i = 0; i < 5; i++) {
        const res = await send(appCodeRequest, Buffer.from(signed.first.body, "base64").toString(), {
          "x-bandwagon-attest-key": keyId,
          "x-bandwagon-attest-challenge": signed.first.challenge,
          "x-bandwagon-attest-assertion": signed.first.assertion,
        });
        expect(res.status).toBe(503);
        expect(await res.json()).toEqual({ error: { code: "unavailable", message: "Sign-in isn't available right now. Try again in a few minutes." } });
      }
    });
    expect((await attestKeyRow(keyId)).sign_count).toBe("0");
    expect((await forgetReport(redisHung)).rows).toEqual([{ route_path: "/api/v1/auth/code/request", times: 1, metadata: {} }]);
  }));
});

const undelivered = "A sign-in code couldn't be delivered";

test("a code that couldn't be delivered is closed, and reported without the address", async () => {
  await forgetReport(undelivered);
  const account = await seedAccount(`Adult Undelivered ${runId}`, orgA);
  const address = `undelivered-${runId}@example.org`;
  await pool.query("insert into emails(person_id,normalized_email,verified_at,visibility) values($1,$2,now(),'hidden')", [await personIdFor(account), address]);
  const realFetch = globalThis.fetch;
  // With no mail service set up nothing is sent. With one, it's refused here.
  globalThis.fetch = async () => Response.json({ data: { error: `${address} was rejected` } }, { status: 400 });
  let challengeId = "";
  try {
    const res = await sendWithGateOff(appCodeRequest, { identifier: address });
    expect(res.status).toBe(200);
    challengeId = (await res.json()).challengeId;
    await expect.poll(async () => (await challengeRow(challengeId)).consumed_at).not.toBeNull();
    // Someone without an account was never sent anything, so there's nothing to report.
    expect((await sendWithGateOff(appCodeRequest, { identifier: `nobody-${runId}@example.org` })).status).toBe(200);
  } finally {
    globalThis.fetch = realFetch;
  }

  // Nobody ever saw the code, so give it one we know.
  const code = "123456";
  await pool.query("update auth_otp_challenges set code_hash=$2 where id=$1", [challengeId, crypto.createHmac("sha256", authSecret!).update(`${challengeId}:${code}`).digest("hex")]);
  const res = await sendWithGateOff(appCodeVerify, { challengeId, code });
  expect(res.status).toBe(400);
  expect(await res.json()).toEqual(refusedCode);
  expect((await pool.query("select 1 from auth_sessions where user_account_id=$1", [account])).rowCount).toBe(0);

  const report = await pool.query("select * from application_errors where message=$1", [undelivered]);
  expect(report.rows).toHaveLength(1);
  expect(Number(report.rows[0].occurrence_count)).toBe(1);
  expect(report.rows[0].metadata).toEqual({ challengeId, channel: "app" });
  expect(JSON.stringify(report.rows[0])).not.toContain("undelivered-");
  await forgetReport(undelivered);
});

test("error reports group by route and leave out the ID in the path", async () => {
  const failure = "forced grouping failure"; // The run ID would be redacted as a phone number
  await forgetReport(failure);
  // pg's own query() calls connect with a callback. Only revokeDevice calls it without one.
  await withBroken(getDb() as never, "connect", (connect, ...args) => args.length ? connect(...args) : Promise.reject(new TypeError(failure)), async () => {
    for (const id of [crypto.randomUUID(), crypto.randomUUID()]) {
      const res = await appDeviceRemoval(new Request(`${baseURL}/api/v1/devices/${id}`, { method: "DELETE", headers: bearer(appTokenA) }), { params: Promise.resolve({ id }) });
      expect(res.status).toBe(500);
    }
  });
  expect((await forgetReport(failure)).rows).toEqual([{ route_path: "/api/v1/devices/[id]", times: 2, metadata: {} }]);
});

/** Stands in for GlitchTip and keeps the events it's sent. */
async function withGlitchTip(run: (events: Record<string, any>[]) => Promise<void>) {
  const events: Record<string, any>[] = [];
  const server = http.createServer(async (req, res) => {
    let text = "";
    for await (const chunk of req) text += chunk;
    events.push(JSON.parse(text.split("\n")[2]));
    res.end("{}");
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as { port: number };
  try {
    await withEnv({ GLITCHTIP_DSN: `http://made-up@127.0.0.1:${port}/1` }, () => run(events));
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

let reportNumber = 0;
/** GlitchTip gets the same error once a minute, so each report says something new. */
const appReport = (change: Record<string, unknown> = {}) => ({ message: `report ${++reportNumber} in ${runId}`, appVersion: "1.0.0 (14)", ...change });
const postReport = (data: unknown, headers: Record<string, string> = {}) => send(appClientErrors, JSON.stringify(data), headers, "/api/v1/client-errors");

test("with the app gate closed, a problem report answers unavailable and goes nowhere", async () => {
  await withGlitchTip((events) => withEnv({ APP_ATTEST_MODE: undefined }, async () => {
    await withBroken(getDb() as never, "query", () => { throw new Error("the database was asked"); }, async () => {
      for (const data of [appReport(), { anything: true }]) {
        const res = await postReport(data, bearer(appTokenA));
        expect(res.status).toBe(503);
        expect(await res.json()).toEqual(gateClosed);
      }
    });
    expect(events).toEqual([]);
  }));
});

test("a problem report is scrubbed, sent on and stored nowhere", async () => {
  const errors = async () => (await pool.query("select coalesce(sum(occurrence_count),0)::int as count from application_errors")).rows[0].count;
  const before = await errors();
  await withGlitchTip((events) => withEnv(gateOff, async () => {
    const res = await postReport(appReport({
      message: `Can't reach jane@example.com at +1 (469) 555-0123, code 482913 ${runId} ${JSON.stringify({ token: appTokenB })}`,
      stack: `Error: jane@example.com ${appTokenA}\n    at load (/app/main.jsbundle:10:5)`,
      screen: "/rides?token=secret123",
    }), bearer(appTokenA));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    expect(events).toHaveLength(1);
    expect(events[0].tags).toMatchObject({ source: "app", app_version: "1.0.0 (14)", route: "/rides" });
    expect(events[0].exception.values[0].stacktrace.frames).toHaveLength(1);
    const text = JSON.stringify(events[0]);
    for (const leak of ["jane@", "555-0123", "482913", "secret123", accountA, appTokenA, appTokenB]) expect(text).not.toContain(leak);
  }));
  expect(await errors()).toBe(before);
});

test("a problem report that's too big or not right is a bad request", async () => {
  await withGlitchTip((events) => withEnv(gateOff, async () => {
    const bad = [{}, [], appReport({ message: "" }), appReport({ message: " \u0000 " }), appReport({ appVersion: undefined }), appReport({ appVersion: "latest" }), appReport({ email: "x" }), appReport({ stack: "x".repeat(8 * 1024) }), appReport({ stack: "\u20ac".repeat(3 * 1024) })];
    for (const data of bad) {
      const res = await postReport(data, bearer(appTokenA));
      expect(res.status, JSON.stringify(data).slice(0, 80)).toBe(400);
      expect((await res.json()).error.code).toBe("bad_request");
    }
    expect(events).toEqual([]);
  }));
});

/** Sends reports until one is refused, and says how many got through. */
async function reportsAllowed(headers: Record<string, string>, limit: number) {
  for (let sent = 0; sent <= limit; sent++) {
    const res = await postReport(appReport(), headers);
    if (res.status === 429) {
      expect(Number(res.headers.get("retry-after"))).toBeGreaterThan(0);
      return sent;
    }
    expect(res.status).toBe(200);
  }
  return Infinity;
}

test("problem reports are limited by account, by copy of the app, and together when there's neither", async () => {
  test.skip(!process.env.REDIS_URL, "needs Redis");
  test.setTimeout(90_000);
  // The limits count by clock hour. Don't start right before it turns over.
  const secondsLeft = 3600 - (Date.now() / 1000) % 3600;
  if (secondsLeft < 30) await new Promise((resolve) => setTimeout(resolve, (secondsLeft + 0.5) * 1000));
  const { keyId } = attestInput("valid");
  const withKey = { "x-bandwagon-attest-key": keyId };
  const clean = async () => {
    const counted = await getRedis()!.keys("v1:rl:client-errors:*");
    if (counted.length) await getRedis()!.del(counted);
  };
  const { account, token } = await seedAccountOnPhone("Adult Reporter");
  const secondPhone = (await seedAppSession(account, "Second iPhone")).token;
  await withGlitchTip(async () => {
    try {
      await clean();
      await withEnv(gateOff, async () => {
        // Signed in, the account is what's counted, whatever key comes along.
        expect(await reportsAllowed({ ...bearer(token), ...withKey }, 20)).toBe(20);
        expect((await postReport(appReport(), bearer(secondPhone))).status).toBe(429);
        expect((await postReport(appReport(), bearer(appTokenB))).status).toBe(200);
        // With nothing to go by, or a key nobody registered, everyone shares one count.
        for (let i = 0; i < 10; i++) expect((await postReport(appReport(), withKey)).status).toBe(200);
        expect(await reportsAllowed({}, 60)).toBe(50);
      });

      await withEnv({ APP_ATTEST_MODE: "enforce" }, () => withAttestFixtures(async () => {
        const refusedWith = async (headers: Record<string, string>) => {
          const res = await postReport(appReport(), headers);
          expect(res.status).toBe(403);
          expect(await res.json()).toEqual(refusedApp);
        };
        await refusedWith({});
        await refusedWith(withKey); // Not registered yet
        await refusedWith({ "x-bandwagon-attest-key": "made-up" });
        await refusedWith(bearer("A".repeat(43)));
        expect(await registerKey(attestInput("valid"), attestTrust)).toBe(true);
        expect(await reportsAllowed(withKey, 20)).toBe(20);
        await pool.query("update app_attest_keys set revoked_at=now() where key_id=$1", [keyId]);
        await refusedWith(withKey);
      }));
    } finally {
      await clean();
    }
  });
});
