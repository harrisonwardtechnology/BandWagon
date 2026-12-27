import crypto from "node:crypto";
import { test, expect, request, type APIRequestContext, type APIResponse } from "@playwright/test";
import pg from "pg";
import { requestOtp } from "../src/lib/auth-service";
import { encryptSensitive } from "../src/lib/data-security";
import { platformHostnames } from "../src/lib/platform-hosts";

// Request API only: these tests never open a browser page.
const { Pool } = pg;
const databaseUrl = process.env.DATABASE_URL;
const authSecret = process.env.AUTH_SECRET || process.env.DATA_ENCRYPTION_KEY;
const cronSecret = process.env.PRIVACY_MAINTENANCE_CRON_SECRET || process.env.SAFETY_CRON_SECRET;
const baseURL = process.env.E2E_BASE_URL || "http://127.0.0.1:3000";
const runId = `e2e-rules-${Date.now()}-${crypto.randomBytes(4).toString("hex")}`;

test.skip(!databaseUrl || !authSecret, "DATABASE_URL and AUTH_SECRET are required");

const pool = new Pool({ connectionString: databaseUrl, ssl: process.env.DATABASE_SSL === "true" ? { rejectUnauthorized: false } : false });
const createdPeople: string[] = [];
const createdHouseholds: string[] = [];
let api: APIRequestContext;

type Person = { personId: string; accountId: string; name: string };

const keyed = (value: string) => crypto.createHmac("sha256", authSecret!).update(value).digest("hex");
const newEmail = () => `${crypto.randomUUID()}-${runId}@example.org`;

async function seedHousehold() {
  const household = await pool.query("insert into households(name,status) values($1,'active') returning id", [`${runId} Household`]);
  createdHouseholds.push(household.rows[0].id);
  return household.rows[0].id as string;
}

async function seedPerson(householdId: string, label: string, personType: "adult" | "minor"): Promise<Person> {
  const name = `${label} ${crypto.randomBytes(3).toString("hex")}`;
  const person = await pool.query(
    "insert into people(household_id,display_name,person_type,age_band,status) values($1,$2,$3,$4,'active') returning id",
    [householdId, name, personType, personType === "minor" ? "13_17" : "adult"],
  );
  const personId = person.rows[0].id as string;
  createdPeople.push(personId);
  await pool.query("insert into household_members(household_id,person_id,household_role,can_manage_household) values($1,$2,$3,$4)", [householdId, personId, personType === "minor" ? "student" : "manager", personType === "adult"]);
  const account = await pool.query("insert into user_accounts(person_id,status,onboarding_completed_at) values($1,'active',now()) returning id", [personId]);
  return { personId, accountId: account.rows[0].id, name };
}

const guard = (guardian: Person, student: Person) =>
  pool.query("insert into guardian_relationships(guardian_person_id,minor_person_id,relationship_label,can_approve_rides,can_manage_profile) values($1,$2,'Parent / Guardian',true,true)", [guardian.personId, student.personId]);
const consent = (guardian: Person, student: Person) =>
  pool.query("insert into guardian_consents(minor_person_id,guardian_person_id,consent_type,status) values($1,$2,'platform_minor_use','active')", [student.personId, guardian.personId]);

/** Signs a person in on the website, or on a phone, and returns the token. */
async function signIn(person: Person, kind: "web" | "ios" = "web", client: pg.Pool | pg.PoolClient = pool) {
  const token = crypto.randomBytes(32).toString("base64url");
  const deviceId = kind === "ios" ? (await client.query("insert into app_devices(user_account_id,platform,label) values($1,'ios','Test iPhone') returning id", [person.accountId])).rows[0].id : null;
  await client.query("insert into auth_sessions(user_account_id,token_hash,expires_at,client_kind,device_id) values($1,$2,now()+interval '1 day',$3,$4)", [person.accountId, keyed(`session:${token}`), kind, deviceId]);
  return token;
}

const openSessions = async (person: Person) => (await pool.query("select 1 from auth_sessions where user_account_id=$1 and revoked_at is null", [person.accountId])).rowCount;

/** Two parents who manage one household, and their student. Only the first parent gave consent. */
async function seedFamily() {
  const household = await seedHousehold();
  const parent = await seedPerson(household, "Parent", "adult");
  const other = await seedPerson(household, "Other Parent", "adult");
  const student = await seedPerson(household, "Student", "minor");
  await guard(parent, student);
  await guard(other, student);
  await consent(parent, student);
  return { parent, other, student, parentToken: await signIn(parent), otherToken: await signIn(other) };
}

const post = (path: string, token: string, data: unknown) => api.post(path, { headers: { cookie: `bw_session=${token}` }, data });

async function setSignIn(token: string, student: Person, email: string, enabled = true) {
  const res = await post("/api/onboarding", token, { action: "set_student_account_access", studentPersonId: student.personId, email, enabled });
  expect(res.status(), await res.text()).toBe(200);
}

/** A family whose student already signs in with an email. */
async function seedStudentSignIn() {
  const family = await seedFamily();
  const email = newEmail();
  await setSignIn(family.parentToken, family.student, email);
  return { ...family, email };
}

/** A code already sent to an address. */
async function seedCode(person: Person, address: string, purpose: "sign_in" | "managed_student_claim" = "sign_in") {
  const challengeId = crypto.randomUUID();
  const code = String(crypto.randomInt(100000, 1000000));
  await pool.query(
    `insert into auth_otp_challenges(id,purpose,destination_type,identifier_lookup,destination_ciphertext,person_id,user_account_id,code_hash,expires_at)
     values($1,$2,'email',$3,$4,$5,$6,$7,now()+interval '10 minutes')`,
    [challengeId, purpose, address, encryptSensitive(address), person.personId, purpose === "sign_in" ? person.accountId : null, keyed(`${challengeId}:${code}`)],
  );
  return { challengeId, code };
}

const useCode = (sent: { challengeId: string; code: string }) => api.post("/api/auth/otp", { data: { action: "verify", ...sent } });
const codeIsOpen = async (sent: { challengeId: string }) => (await pool.query("select consumed_at from auth_otp_challenges where id=$1", [sent.challengeId])).rows[0].consumed_at === null;
const lastAudit = async (student: Person) =>
  (await pool.query("select metadata from audit_events where target_id=$1 and action like 'guardian.student_account_%' order by occurred_at desc limit 1", [student.personId])).rows[0].metadata;

/** Waits until a query that matches is itself waiting for a lock. */
const untilWaiting = (query: string) =>
  expect.poll(async () => (await pool.query("select 1 from pg_stat_activity where datname=current_database() and wait_event_type='Lock' and pid<>pg_backend_pid() and query ~ $1", [query])).rowCount, { timeout: 20_000 }).toBeGreaterThan(0);

/** Runs a test's own transaction and always lets go of it, even when the test fails partway. */
async function inTransaction(run: (client: pg.PoolClient) => Promise<void>) {
  const client = await pool.connect();
  try {
    await client.query("begin");
    await run(client);
  } finally {
    await client.query("rollback").catch(() => undefined);
    client.release();
  }
}

/** Starts a guardian's change and keeps it open, just before it ends the student's sessions, while the test runs. */
const whileChangeIsOpen = (student: Person, change: () => Promise<void>, run: () => Promise<void>) =>
  inTransaction(async (client) => {
    await client.query("select 1 from auth_sessions where user_account_id=$1 for share", [student.accountId]);
    const saving = change();
    saving.catch(() => undefined);
    await untilWaiting("^update auth_sessions set revoked_at");
    await run();
    await client.query("commit");
    await saving;
  });

async function setConsent(token: string, student: Person, guardianConsentGranted: boolean) {
  const res = await post("/api/onboarding", token, { action: "update_student_settings", studentPersonId: student.personId, studentApprovalRequired: true, requireVerifiedPickup: false, guardianConsentGranted });
  expect(res.status(), await res.text()).toBe(200);
}

// Passkeys work on the site's own address. A production server refuses them on a local one.
const siteHost = platformHostnames()[0];
const siteOrigin = `https://${siteHost}`;
const cborHead = (major: number, length: number) => (length < 24 ? Buffer.from([(major << 5) | length]) : length < 256 ? Buffer.from([(major << 5) | 24, length]) : Buffer.from([(major << 5) | 25, length >> 8, length & 255]));
const cborText = (value: string) => Buffer.concat([cborHead(3, value.length), Buffer.from(value)]);
const cborBytes = (value: Buffer) => Buffer.concat([cborHead(2, value.length), value]);

/** What a browser sends back when someone adds a passkey, made with a new key. */
function newPasskey(options: { challenge: string; rp: { id: string } }) {
  const jwk = crypto.generateKeyPairSync("ec", { namedCurve: "P-256" }).publicKey.export({ format: "jwk" });
  const id = crypto.randomBytes(32);
  // COSE key: type EC2, algorithm ES256, curve P-256, then x and y.
  const key = Buffer.concat([Buffer.from([0xa5, 0x01, 0x02, 0x03, 0x26, 0x20, 0x01, 0x21]), cborBytes(Buffer.from(jwk.x!, "base64url")), Buffer.from([0x22]), cborBytes(Buffer.from(jwk.y!, "base64url"))]);
  // Flags: person present, person verified, key included.
  const authData = Buffer.concat([crypto.createHash("sha256").update(options.rp.id).digest(), Buffer.from([0x45]), Buffer.alloc(4), Buffer.alloc(16), Buffer.from([0, id.length]), id, key]);
  const attestationObject = Buffer.concat([cborHead(5, 3), cborText("fmt"), cborText("none"), cborText("attStmt"), cborHead(5, 0), cborText("authData"), cborBytes(authData)]);
  const clientDataJSON = Buffer.from(JSON.stringify({ type: "webauthn.create", challenge: options.challenge, origin: siteOrigin, crossOrigin: false }));
  return {
    id: id.toString("base64url"),
    rawId: id.toString("base64url"),
    type: "public-key",
    clientExtensionResults: {},
    response: { clientDataJSON: clientDataJSON.toString("base64url"), attestationObject: attestationObject.toString("base64url"), transports: ["internal"] },
  };
}

const passkeys = (token: string, data: unknown) => api.post("/api/auth/passkeys", { headers: { cookie: `bw_session=${token}`, origin: siteOrigin, "x-forwarded-host": siteHost }, data });
async function startPasskey(token: string) {
  const res = await passkeys(token, { action: "register_options" });
  expect(res.status(), await res.text()).toBe(200);
  return newPasskey((await res.json()).options);
}
const savedPasskeys = async (person: Person) => (await pool.query("select 1 from webauthn_credentials where person_id=$1", [person.personId])).rowCount;

test.beforeAll(async () => {
  api = await request.newContext({ baseURL });
});

test.afterAll(async () => {
  await pool.query("delete from auth_otp_challenges where identifier_lookup like $1 or person_id=any($2::uuid[])", [`%${runId}@example.org`, createdPeople]);
  await pool.query("delete from privacy_requests where person_id=any($1::uuid[])", [createdPeople]);
  await pool.query("delete from people where id=any($1::uuid[])", [createdPeople]);
  await pool.query("delete from households where id=any($1::uuid[])", [createdHouseholds]);
  await pool.end();
  await api?.dispose();
});

test("changing a student's sign-in email signs the student out everywhere and nobody else", async () => {
  const { parent, other, student, parentToken } = await seedStudentSignIn();
  await signIn(student, "web");
  await signIn(student, "ios");
  await setSignIn(parentToken, student, newEmail());
  expect(await openSessions(student)).toBe(0);
  expect(await openSessions(parent)).toBe(1);
  expect(await openSessions(other)).toBe(1);
  expect((await lastAudit(student)).sessionsEnded).toBe(2);
});

test("turning student sign-in on, or saving the same email again, signs nobody out", async () => {
  const { student, parentToken } = await seedFamily();
  await signIn(student);
  const email = newEmail();
  await setSignIn(parentToken, student, email);
  expect(await openSessions(student)).toBe(1);
  await setSignIn(parentToken, student, email.toUpperCase());
  expect(await openSessions(student)).toBe(1);
  expect((await lastAudit(student)).sessionsEnded).toBe(0);
});

test("turning student sign-in off still signs the student out", async () => {
  const { student, parentToken, email } = await seedStudentSignIn();
  await signIn(student);
  await setSignIn(parentToken, student, email, false);
  expect(await openSessions(student)).toBe(0);
  expect((await lastAudit(student)).sessionsEnded).toBe(1);
});

test("a code sent to the earlier email is closed when the email changes", async () => {
  const { student, parentToken, email } = await seedStudentSignIn();
  const sent = await seedCode(student, email);
  const next = newEmail();
  const current = await seedCode(student, next);
  await setSignIn(parentToken, student, next);
  expect(await codeIsOpen(sent)).toBe(false);
  expect((await useCode(sent)).status()).toBe(400);
  expect(await openSessions(student)).toBe(0);
  expect((await useCode(current)).status()).toBe(200);
  expect(await openSessions(student)).toBe(1);
});

test("a code sent to the earlier email is closed when the email changes as sign-in is turned off", async () => {
  const { student, parentToken, email } = await seedStudentSignIn();
  const sent = await seedCode(student, email);
  const next = newEmail();
  await setSignIn(parentToken, student, next, false);
  await setSignIn(parentToken, student, next);
  expect((await useCode(sent)).status()).toBe(400);
  expect(await openSessions(student)).toBe(0);
});

test("only the email a guardian authorized finishes a student's sign-in, whenever the code was stored", async () => {
  const { student, parentToken, email } = await seedStudentSignIn();
  await setSignIn(parentToken, student, newEmail());
  const late = await seedCode(student, email);
  expect((await useCode(late)).status()).toBe(400);
  expect(await openSessions(student)).toBe(0);
});

test("an invitation sent to the earlier email can't be claimed after the change", async () => {
  const { student, parentToken, email } = await seedStudentSignIn();
  await pool.query("delete from user_accounts where id=$1", [student.accountId]);
  await setSignIn(parentToken, student, newEmail());
  expect((await useCode(await seedCode(student, email, "managed_student_claim"))).status()).toBe(400);
  expect((await pool.query("select 1 from user_accounts where person_id=$1", [student.personId])).rowCount).toBe(0);
});

test("the earlier email can't start a student's sign-in", async () => {
  const { student, parentToken, email } = await seedStudentSignIn();
  const next = newEmail();
  await setSignIn(parentToken, student, next);
  for (const [identifier, expected] of [[email, null], [next, student.personId]]) {
    const asked = await requestOtp({ identifier: identifier!, deliverInBackground: true });
    expect(asked.ok).toBe(true);
    const row = await pool.query("select person_id from auth_otp_challenges where id=$1", [(asked as { challengeId: string }).challengeId]);
    expect(row.rows[0].person_id).toBe(expected);
  }
});

test("a sign-in that is finishing while the email changes is ended too", async () => {
  const { student, parentToken } = await seedStudentSignIn();
  await inTransaction(async (client) => {
    await client.query("select 1 from people where id=$1 for key share", [student.personId]);
    await signIn(student, "web", client);
    const saving = setSignIn(parentToken, student, newEmail());
    saving.catch(() => undefined);
    await untilWaiting("from people p\\s+where p.id=\\$1 and p.person_type='minor'");
    await client.query("commit");
    await saving;
  });
  expect(await openSessions(student)).toBe(0);
});

test("a code checked while the email change is being saved waits for it, then is refused", async () => {
  const { student, parentToken, email } = await seedStudentSignIn();
  await signIn(student);
  const sent = await seedCode(student, email);
  let checking: Promise<APIResponse> | undefined;
  await inTransaction(async (client) => {
    // The code is already being checked, so the change leaves it alone.
    await client.query("select 1 from auth_otp_challenges where id=$1 for update", [sent.challengeId]);
    await whileChangeIsOpen(student, () => setSignIn(parentToken, student, newEmail()), async () => {
      checking = useCode(sent);
      await untilWaiting("^select \\* from auth_otp_challenges where id=\\$1 for update");
      await client.query("commit");
      // Reached the student's row, which the change holds.
      await untilWaiting("^select 1 from people where id=\\$1 for key share|^insert into auth_events");
    });
  });
  expect((await checking!).status()).toBe(400);
  expect(await openSessions(student)).toBe(0);
});

test("a parent and a student can each add a passkey while signed in", async () => {
  const { parent, student, parentToken } = await seedStudentSignIn();
  for (const [person, token] of [[parent, parentToken], [student, await signIn(student)]] as const) {
    const res = await passkeys(token, { action: "register_verify", response: await startPasskey(token) });
    expect(res.status(), await res.text()).toBe(200);
    expect(await savedPasskeys(person)).toBe(1);
  }
});

for (const [name, change] of [
  ["the email change", (token: string, student: Person) => setSignIn(token, student, newEmail())],
  ["the end of the last consent", (token: string, student: Person) => setConsent(token, student, false)],
] as const) {
  test(`a passkey added while ${name} is being saved is refused`, async () => {
    const { student, parentToken } = await seedStudentSignIn();
    const token = await signIn(student);
    const response = await startPasskey(token);
    let adding: Promise<APIResponse> | undefined;
    await whileChangeIsOpen(student, () => change(parentToken, student), async () => {
      adding = passkeys(token, { action: "register_verify", response });
      await untilWaiting("^select 1 from people where id=\\$1 for key share|for update of msa|^insert into webauthn_credentials");
    });
    const res = await adding!;
    expect(await savedPasskeys(student)).toBe(0);
    expect(res.status()).toBe(403);
    expect((await res.json()).code).toBe("recent_sign_in_required");
  });
}

type Blocker = { key: string; message: string; count?: number; items?: string[] };
async function blockersFor(token: string) {
  const res = await api.get("/api/privacy", { headers: { cookie: `bw_session=${token}` } });
  expect(res.status()).toBe(200);
  return (await res.json()).deletionBlockers as Blocker[];
}
const soleConsent = (blockers: Blocker[]) => blockers.find((blocker) => blocker.key === "sole_consent");

test("a parent who gave the only consent can't delete until another guardian turns theirs on", async () => {
  const { other, student, parentToken, otherToken } = await seedFamily();
  const blockers = await blockersFor(parentToken);
  expect(blockers.map((blocker) => blocker.key)).toEqual(["sole_consent"]);
  expect(soleConsent(blockers)).toMatchObject({ count: 1, items: [student.name] });
  expect(soleConsent(blockers)!.message).toContain("Guardian Consent");
  expect(soleConsent(blockers)!.message).toContain("Household page");
  expect(soleConsent(blockers)!.message).toContain("Or turn yours off there. The student is then signed out");
  expect(soleConsent(await blockersFor(otherToken))).toBeUndefined();

  const asked = await (await post("/api/privacy", parentToken, { action: "request_deletion", confirmation: "DELETE MY ACCOUNT" })).json();
  expect(asked.result).toMatchObject({ scheduled: false, blockers: [{ key: "sole_consent" }] });

  // The way out: the other parent sees the student on their Household page and turns the switch on.
  const page = await (await api.get("/api/onboarding", { headers: { cookie: `bw_session=${otherToken}` } })).json();
  expect(page.context.household.can_manage_household).toBe(true);
  expect(page.context.members.find((member: { id: string }) => member.id === student.personId).guardian_consent_status).toBe("not_granted");
  await setConsent(otherToken, student, true);
  expect(await blockersFor(parentToken)).toEqual([]);

  // Consent from someone whose own account isn't active doesn't count.
  await pool.query("update user_accounts set status='suspended' where id=$1", [other.accountId]);
  expect(soleConsent(await blockersFor(parentToken))?.items).toEqual([student.name]);
});

test("a parent who turns their own consent off is no longer held by it, and the student is signed out", async () => {
  const { student, parentToken } = await seedFamily();
  await signIn(student);
  expect(soleConsent(await blockersFor(parentToken))).toBeDefined();
  await setConsent(parentToken, student, false);
  expect(await blockersFor(parentToken)).toEqual([]);
  expect(await openSessions(student)).toBe(0);
});

test("a student with one guardian shows both reasons, and one who is no longer active shows neither", async () => {
  const household = await seedHousehold();
  const parent = await seedPerson(household, "Parent", "adult");
  const student = await seedPerson(household, "Student", "minor");
  await guard(parent, student);
  await consent(parent, student);
  const token = await signIn(parent);
  const listed = (await blockersFor(token)).filter((blocker) => blocker.items?.includes(student.name)).map((blocker) => blocker.key);
  expect(listed.sort()).toEqual(["sole_consent", "sole_guardian"]);
  await pool.query("update people set status='deleted' where id=$1", [student.personId]);
  expect(await blockersFor(token)).toEqual([]);
});

test("the deletion job stops while the person holds the only consent", async () => {
  test.skip(!cronSecret, "needs the privacy maintenance secret");
  const { parent, other, student, otherToken } = await seedFamily();
  await consent(other, student);
  // Scheduled while both parents had given consent. The other one takes theirs back before it runs.
  const scheduled = await pool.query("insert into privacy_requests(request_type,person_id,user_account_id,status,scheduled_for) values('delete_account',$1,$2,'scheduled',now()-interval '1 year') returning id", [parent.personId, parent.accountId]);
  await setConsent(otherToken, student, false);

  await api.post("/api/cron/privacy-maintenance", { headers: { authorization: `Bearer ${cronSecret}` } });
  const row = (await pool.query("select status,blockers from privacy_requests where id=$1", [scheduled.rows[0].id])).rows[0];
  expect(row.status).toBe("blocked");
  expect(row.blockers.map((blocker: Blocker) => blocker.key)).toEqual(["sole_consent"]);
  expect((await pool.query("select 1 from guardian_consents where minor_person_id=$1 and guardian_person_id=$2 and status='active'", [student.personId, parent.personId])).rowCount).toBe(1);
  expect((await pool.query("select status from user_accounts where id=$1", [parent.accountId])).rows[0].status).toBe("active");
});
