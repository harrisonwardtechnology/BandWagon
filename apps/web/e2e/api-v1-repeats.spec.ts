import crypto from "node:crypto";
import { test, expect } from "@playwright/test";
import { POST as viewLocation } from "../src/app/api/v1/locations/[id]/view/route";
import { POST as offerRide } from "../src/app/api/v1/ride-requests/[id]/offers/route";
import { POST as askForRide } from "../src/app/api/v1/ride-requests/route";
import { POST as inviteAdult } from "../src/app/api/v1/trusted-adults/route";
import { redisOutage } from "../src/lib/api-v1/rate-limit";
import { rideRoute } from "../src/lib/api-v1/ride-route";
import { dashboardResponse, trustedAdultInviteResponse } from "../src/lib/api-v1/schemas";
import { encryptSensitive } from "../src/lib/data-security";
import { getDb } from "../src/lib/db";
import { previewDelegateInvitation } from "../src/lib/household-delegates";
import { getRedis } from "../src/lib/redis";
import { bearer, createV1Seeds } from "./v1-seeds";

// Writes sent again with the same Idempotency-Key. The routes run in this process against the real database and
// Redis, so what they send to people can be counted and none of it leaves. No browser page is opened.
const runId = `e2e-v1-repeats-${Date.now()}-${crypto.randomBytes(4).toString("hex")}`;
const name = (who: string) => `${who} ${runId}`;
const NOTE = `Knock at the teal gate ${runId}`;
const ADDRESS = `7731 Quillfeather Hollow ${runId}`;

test.skip(!process.env.DATABASE_URL || !process.env.REDIS_URL || !(process.env.AUTH_SECRET || process.env.DATA_ENCRYPTION_KEY), "DATABASE_URL, REDIS_URL and AUTH_SECRET are required");

const seeds = createV1Seeds();
const { pool, createdPeople, personIdFor, seedOrganization, seedAccount, seedAppSession, seedEvent, seedRide } = seeds;

type Person = { account: string; id: string; token: string };
type Handler = ReturnType<typeof rideRoute>;

let org = "", otherOrg = "", event = "";
let guardian: Person, adult: Person, driver: Person;
let child = "";
const realDelivery = process.env.NOTIFICATION_DELIVERY;

async function seedPerson(who: string): Promise<Person> {
  const account = await seedAccount(name(who), org);
  return { account, id: await personIdFor(account), token: (await seedAppSession(account)).token };
}

async function seedRequest() {
  return (await pool.query("insert into ride_requests(organization_id,event_id,requester_person_id,passenger_person_id,direction,created_via) values($1,$2,$3,$4,'to_event','user') returning id", [org, event, guardian.id, child])).rows[0].id as string;
}

test.beforeAll(async () => {
  // Notifications go to the job table, where they can be counted.
  process.env.NOTIFICATION_DELIVERY = "queue";
  org = await seedOrganization(`${runId}-a`);
  otherOrg = await seedOrganization(`${runId}-b`);
  event = await seedEvent(org, name("Practice"));
  guardian = await seedPerson("Guardian");
  adult = await seedPerson("Adult");
  driver = await seedPerson("Driver");
  await pool.query("insert into memberships(organization_id,person_id,role,status,membership_source) values($1,$2,'member','active','e2e')", [otherOrg, guardian.id]);
  await pool.query("insert into household_members(household_id,person_id,household_role,can_manage_household) select household_id,id,'manager',true from people where id=$1", [guardian.id]);
  child = (await pool.query("insert into people(household_id,display_name,person_type,age_band,status) select household_id,$1,'minor','13_17','active' from people where id=$2 returning id", [name("Child"), guardian.id])).rows[0].id;
  createdPeople.push(child);
  await pool.query("insert into household_members(household_id,person_id,household_role) select household_id,id,'student' from people where id=$1", [child]);
  await pool.query("insert into guardian_relationships(guardian_person_id,minor_person_id) values($1,$2)", [guardian.id, child]);
  await pool.query("insert into guardian_consents(guardian_person_id,minor_person_id,consent_type) values($1,$2,'platform_minor_use')", [guardian.id, child]);
  await pool.query("insert into memberships(organization_id,person_id,role,status,membership_source) values($1,$2,'member','active','e2e')", [org, child]);
  await pool.query(
    `insert into household_delegates(household_id,delegate_person_id,invited_by_person_id,relationship_label,can_request_rides,can_approve_rides,can_view_ride_details,can_receive_notifications,child_scope)
     select household_id,$2,$1,'Aunt',true,true,true,true,'all' from people where id=$1`,
    [guardian.id, adult.id],
  );
  await pool.query("insert into driver_profiles(person_id,default_capacity,status) values($1,4,'active')", [driver.id]);
  await pool.query("insert into driver_organization_settings(organization_id,driver_person_id,status) values($1,$2,'active')", [org, driver.id]);
});

test.afterAll(async () => {
  if (realDelivery === undefined) delete process.env.NOTIFICATION_DELIVERY;
  else process.env.NOTIFICATION_DELIVERY = realDelivery;
  await seeds.remove();
  await pool.end();
  // The server's own database and Redis clients stay open: another spec can run in this process next.
});

const newKey = () => crypto.randomUUID();
type Sending = { key?: string; path?: string; params?: Record<string, string>; organizationId?: string; method?: string };

async function send(handler: Handler, person: Person, data: unknown, { key, path = "/api/v1/ride-requests", params = {}, organizationId = org, method = "POST" }: Sending = {}) {
  const headers = { ...bearer(person.token), "x-bandwagon-organization": organizationId, ...(key === undefined ? {} : { "idempotency-key": key }) };
  const res = await handler(new Request(`http://127.0.0.1:3000${path}`, { method, headers, body: JSON.stringify(data) }), { params: Promise.resolve(params) });
  expect(res.headers.get("cache-control")).toBe("no-store, private");
  return { status: res.status, body: await res.json() };
}

/** Takes the notifications waiting for these people out of the job table. */
const takeAlerts = async (...personIds: string[]) =>
  (await pool.query("delete from background_jobs where kind='notification.deliver' and payload->>'personId'=any($1::text[]) returning payload->>'personId' as person", [personIds])).rows.map((row) => row.person);
const requestsWithNote = async (note: string) => (await pool.query("select * from ride_requests where pickup_note=$1", [note])).rows;

async function redis() {
  const client = getRedis()!;
  if (client.status === "wait") await client.connect();
  return client;
}
/** What the run left in Redis under Idempotency-Keys, with each one's name. */
async function storedBy(run: () => Promise<unknown>) {
  const client = await redis();
  const before = new Set(await client.keys("v1:repeat:*"));
  await run();
  const names = (await client.keys("v1:repeat:*")).filter((key) => !before.has(key));
  return Promise.all(names.map(async (key) => ({ name: key, value: (await client.get(key))!, secondsLeft: await client.ttl(key) })));
}

test("asking twice with one key makes one request and tells the family once", async () => {
  const note = `${NOTE} once`;
  const data = { passengerPersonId: child, eventId: event, direction: "to_event", pickupNote: note };
  const key = newKey();
  const first = await send(askForRide, adult, data, { key });
  expect(first.status).toBe(200);
  expect(dashboardResponse.parse(first.body)).toEqual(first.body);
  const [row] = await requestsWithNote(note);
  expect(await takeAlerts(guardian.id, adult.id)).toEqual([guardian.id]);

  // The repeat reads again, so it says what's true now.
  await pool.query("update ride_requests set status='cancelled' where id=$1", [row.id]);
  const again = await send(askForRide, adult, data, { key });
  expect(again.status).toBe(200);
  expect(dashboardResponse.parse(again.body)).toEqual(again.body);
  const ids = (answer: typeof first) => answer.body.dashboard.requests.map((r: { id: string }) => r.id);
  expect(ids(first)).toContain(row.id);
  expect(ids(again)).not.toContain(row.id);
  expect(await requestsWithNote(note)).toHaveLength(1);
  expect(await takeAlerts(guardian.id, adult.id)).toEqual([]);

  // Without a key each call asks again, as before.
  for (let i = 0; i < 2; i++) expect((await send(askForRide, adult, data)).status).toBe(200);
  expect(await requestsWithNote(note)).toHaveLength(3);
  await takeAlerts(guardian.id, adult.id);
});

test("two taps at once with one key make one request, and both are answered", async () => {
  const note = `${NOTE} together`;
  const data = { passengerPersonId: child, direction: "other", pickupNote: note };
  const key = newKey();
  const answers = await Promise.all([1, 2, 3].map(() => send(askForRide, guardian, data, { key })));
  expect(answers.map((answer) => answer.status)).toEqual([200, 200, 200]);
  expect(answers[1].body).toEqual(answers[0].body);
  expect(await requestsWithNote(note)).toHaveLength(1);
});

/**
 * Runs with email set up, and a stand-in for the service that sends it. A build labelled staging only sends
 * to addresses on its allow-list, and CI runs this spec on such a build, so this run's addresses go on it.
 */
async function withEmail(run: (sent: { to: string[]; text_body: string }[]) => Promise<void>) {
  const realFetch = globalThis.fetch;
  const real = { SMTP2GO_API_KEY: process.env.SMTP2GO_API_KEY, EMAIL_FROM: process.env.EMAIL_FROM, SANDBOX_ALLOWED_EMAILS: process.env.SANDBOX_ALLOWED_EMAILS };
  const sent: { to: string[]; text_body: string }[] = [];
  const allowed = ["family", "gail", "unread", "private"].map((who) => `${who}-${runId}@example.org`).join(",");
  Object.assign(process.env, { SMTP2GO_API_KEY: "not-a-real-key", EMAIL_FROM: "rides@example.org", SANDBOX_ALLOWED_EMAILS: allowed });
  globalThis.fetch = (async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    if (!String(input).startsWith("https://api.smtp2go.com/")) return realFetch(input, init);
    sent.push(JSON.parse(String(init!.body)));
    return Response.json({ data: { succeeded: 1, email_id: "made-up" } });
  }) as typeof fetch;
  try {
    await run(sent);
  } finally {
    globalThis.fetch = realFetch;
    for (const [setting, value] of Object.entries(real)) {
      if (value === undefined) delete process.env[setting];
      else process.env[setting] = value;
    }
  }
}

test("offering twice with one key makes one offer, tells the family once and puts nothing back", async () => {
  const asked = await seedRequest();
  const sending = { key: newKey(), path: `/api/v1/ride-requests/${asked}/offers`, params: { id: asked } };
  const data = { seatsOffered: 3, note: NOTE, proposedPickupAt: "2027-01-02T17:15:00.000Z" };
  const offers = async () => (await pool.query("select * from ride_offers where ride_request_id=$1", [asked])).rows;
  // An offer's alert doesn't go through the job table. The family has no phone set up, so it's an email.
  const inbox = `family-${runId}@example.org`;
  await pool.query("insert into emails(person_id,normalized_email,verified_at) values($1,$2,now())", [guardian.id, inbox]);
  await withEmail(async (sent) => {
    expect((await send(offerRide, driver, data, sending)).status).toBe(200);
    expect(sent.map((email) => email.to)).toEqual([[inbox]]);
    // Changed since, for example on the website.
    await pool.query("update ride_offers set seats_offered=2,note='Changed',proposed_pickup_at='2027-01-02T18:00:00Z' where ride_request_id=$1", [asked]);
    const before = await offers();
    const again = await send(offerRide, driver, data, sending);
    expect(again.status).toBe(200);
    expect(again.body.dashboard.openRequests.find((r: { id: string }) => r.id === asked).myOffer).toEqual({ id: before[0].id, seatsOffered: 2 });
    expect(await offers()).toEqual(before);
    expect(before).toHaveLength(1);
    expect(sent).toHaveLength(1);
  });
});

const invitation = (who: string) => ({ contactType: "email", contact: `${who}-${runId}@example.org`, relationshipLabel: "Grandma", scopes: { viewRideDetails: true }, childScope: "all" });
const inviting = (key: string) => ({ key, path: "/api/v1/trusted-adults" });

test("inviting twice with one key sends one email, and its link still works", async () => {
  await withEmail(async (sent) => {
    const key = newKey();
    const first = await send(inviteAdult, guardian, invitation("gail"), inviting(key));
    const again = await send(inviteAdult, guardian, invitation("gail"), inviting(key));
    for (const answer of [first, again]) {
      expect([answer.status, answer.body.emailSent]).toEqual([200, true]);
      expect(trustedAdultInviteResponse.parse(answer.body)).toEqual(answer.body);
    }
    expect(again.body).toEqual(first.body);
    const rows = await pool.query("select id from household_delegate_invitations where normalized_email=$1", [invitation("gail").contact]);
    expect(first.body.invitationId).toBe(rows.rows[0].id);
    expect(first.body.invitations.map((row: { id: string }) => row.id)).toContain(first.body.invitationId);
    expect(sent.map((email) => email.to)).toEqual([[invitation("gail").contact]]);
    const token = sent[0].text_body.match(/\/household-invite\/([A-Za-z0-9_-]+)/)![1];
    expect((await previewDelegateInvitation(token))?.state).toBe("active");

    // A new tap has a new key. It replaces the first invitation, as on the website.
    const replaced = await send(inviteAdult, guardian, invitation("gail"), inviting(newKey()));
    expect(replaced.body.invitationId).not.toBe(first.body.invitationId);
    // The first tap's repeat still names the first one, which is no longer waiting.
    const late = await send(inviteAdult, guardian, invitation("gail"), inviting(key));
    expect(late.body.invitationId).toBe(first.body.invitationId);
    expect(late.body.invitations.map((row: { id: string }) => row.id)).not.toContain(first.body.invitationId);
    expect(sent).toHaveLength(2);
    expect((await previewDelegateInvitation(token))?.state).not.toBe("active");
  });
});

/** Fails one query that starts with `start`, the first one after `armed` says so. `armed` hears each query that went before. */
async function withFailedRead(start: string, armed: (earlier: string[]) => boolean, run: () => Promise<void>) {
  const db = getDb()!;
  const realQuery = db.query;
  const failure = "The read after the write failed in the repeat tests";
  const forget = () => pool.query("delete from application_errors where message=$1", [failure]);
  let failures = 0;
  const earlier: string[] = [];
  db.query = ((...args: unknown[]) => {
    const text = String(args[0]).trimStart();
    if (failures === 0 && armed(earlier) && text.startsWith(start)) {
      failures++;
      return Promise.reject(new Error(failure));
    }
    earlier.push(text);
    return (realQuery as (...all: unknown[]) => unknown).apply(db, args);
  }) as typeof db.query;
  try {
    await run();
    expect(failures).toBe(1);
  } finally {
    db.query = realQuery;
    await forget();
  }
}

test("a ride asked for whose answer couldn't be read isn't asked for again by a repeat", async () => {
  const note = `${NOTE} unread`;
  const data = { passengerPersonId: child, eventId: event, direction: "to_event", pickupNote: note };
  const key = newKey();
  await takeAlerts(guardian.id, adult.id);
  // The dashboard's first query, once the request is saved.
  await withFailedRead("select o.id,coalesce(o.display_name,o.name) as name,o.slug", (earlier) => earlier.some((text) => text.startsWith("insert into ride_requests")), async () => {
    const first = await send(askForRide, adult, data, { key });
    expect([first.status, first.body.error.code]).toEqual([500, "server_problem"]);
  });
  const [row] = await requestsWithNote(note);
  const again = await send(askForRide, adult, data, { key });
  expect(again.status).toBe(200);
  expect(again.body.dashboard.requests.map((r: { id: string }) => r.id)).toContain(row.id);
  expect(await requestsWithNote(note)).toHaveLength(1);
  expect(await takeAlerts(guardian.id, adult.id)).toEqual([guardian.id]);
});

test("an invitation whose answer couldn't be read isn't sent again by a repeat", async () => {
  await withEmail(async (sent) => {
    const sending = inviting(newKey());
    await withFailedRead("select hd.*,h.name as household_name", () => sent.length > 0, async () => {
      const first = await send(inviteAdult, guardian, invitation("unread"), sending);
      expect([first.status, first.body.error.code]).toEqual([500, "server_problem"]);
    });
    const again = await send(inviteAdult, guardian, invitation("unread"), sending);
    expect([again.status, again.body.emailSent]).toEqual([200, true]);
    expect(trustedAdultInviteResponse.parse(again.body)).toEqual(again.body);
    expect(again.body.invitationId).toBe((await pool.query("select id from household_delegate_invitations where normalized_email=$1", [invitation("unread").contact])).rows[0].id);
    expect(sent).toHaveLength(1);
    expect((await pool.query("select count(*)::int as count from household_delegate_invitations where normalized_email=$1", [invitation("unread").contact])).rows[0].count).toBe(1);
    const token = sent[0].text_body.match(/\/household-invite\/([A-Za-z0-9_-]+)/)![1];
    expect((await previewDelegateInvitation(token))?.state).toBe("active");
  });
});

test("one key with another body is refused, and so is a badly formed key, before anything is written", async () => {
  const note = `${NOTE} refused`;
  const data = { passengerPersonId: child, direction: "other", pickupNote: note };
  const key = newKey();
  expect((await send(askForRide, guardian, data, { key })).status).toBe(200);
  const changed = await send(askForRide, guardian, { ...data, seatsNeeded: 2 }, { key });
  expect([changed.status, changed.body]).toEqual([400, { error: { code: "bad_request", message: "That was already sent with something else in it. Start again." } }]);
  for (const bad of ["", "short", "k".repeat(65), `${newKey()}!`, `${newKey()}, ${newKey()}`]) {
    const refused = await send(askForRide, guardian, data, { key: bad });
    expect([refused.status, refused.body.error.code], bad).toEqual([400, "bad_request"]);
  }
  expect(await requestsWithNote(note)).toHaveLength(1);
});

test("a key does nothing for another account, community, method or path", async () => {
  let runs = 0;
  const handler = rideRoute({ auth: "session", organization: true, repeat: { again: async () => ({ repeated: true }) } }, async () => ({ runs: ++runs }));
  const key = newKey();
  const wrote = async (person: Person, sending: Sending = {}) => (await send(handler, person, {}, { key, ...sending })).body;
  expect(await wrote(guardian)).toEqual({ runs: 1 });
  expect(await wrote(driver)).toEqual({ runs: 2 });
  expect(await wrote(guardian, { organizationId: otherOrg })).toEqual({ runs: 3 });
  expect(await wrote(guardian, { method: "PUT" })).toEqual({ runs: 4 });
  expect(await wrote(guardian, { path: "/api/v1/rides" })).toEqual({ runs: 5 });
  // Another phone on the same account is still that person.
  const samePerson = { ...guardian, token: (await seedAppSession(guardian.account)).token };
  for (const person of [guardian, samePerson]) expect(await wrote(person)).toEqual({ repeated: true });
  expect(runs).toBe(5);
});

test("a repeat waits up to 5 seconds for the first one, and a refused first one gives the key back", async () => {
  test.setTimeout(60_000);
  let finish = (_: unknown) => {};
  let runs = 0;
  const handler = rideRoute({ auth: "session", organization: true, repeat: { again: async () => ({ repeated: true }) } }, () => { runs++; return new Promise((resolve) => { finish = resolve; }); });
  const key = newKey();
  const first = send(handler, guardian, {}, { key });
  await expect.poll(() => runs).toBe(1);
  const startedAt = Date.now();
  const early = await send(handler, guardian, {}, { key });
  expect([early.status, early.body]).toEqual([503, { error: { code: "unavailable", message: "That's still being saved. Try again in a moment." } }]);
  expect(Date.now() - startedAt).toBeGreaterThanOrEqual(5_000);
  expect(Date.now() - startedAt).toBeLessThan(8_000);
  const waiting = send(handler, guardian, {}, { key });
  await new Promise((resolve) => setTimeout(resolve, 500));
  finish({ first: true });
  expect((await first).body).toEqual({ first: true });
  expect((await waiting).body).toEqual({ repeated: true });
  expect(runs).toBe(1);

  let tries = 0;
  const refusesOnce = rideRoute({ auth: "session", organization: true, repeat: { again: async () => ({ repeated: true }) } }, async () => {
    if (++tries === 1) throw new Error("Ride not found");
    return { tries };
  });
  const retried = newKey();
  expect((await send(refusesOnce, guardian, {}, { key: retried })).status).toBe(404);
  expect((await send(refusesOnce, guardian, {}, { key: retried })).body).toEqual({ tries: 2 });
});

test("what's kept in Redis lasts 15 minutes and holds nothing about anyone", async () => {
  const key = newKey();
  const contact = invitation("private").contact;
  const stored = await storedBy(async () => {
    await send(askForRide, guardian, { passengerPersonId: child, eventId: event, direction: "to_event", pickupNote: `${NOTE} stored` }, { key });
    await withEmail(async () => { await send(inviteAdult, guardian, invitation("private"), inviting(key)); });
  });
  expect(stored).toHaveLength(2);
  // The one ID kept is the new invitation's, a random number that names nobody.
  const made = (await pool.query("select id from household_delegate_invitations where normalized_email=$1", [contact])).rows[0].id;
  expect(stored.map(({ value }) => JSON.parse(value).kept.invitationId).filter(Boolean)).toEqual([made]);
  for (const { name: storedName, value, secondsLeft } of stored) {
    expect(secondsLeft).toBeGreaterThan(880);
    expect(secondsLeft).toBeLessThanOrEqual(900);
    expect(value).toMatch(/^\{"body":"[0-9a-f]{64}","status":200,"kept":\{("emailSent":true,"invitationId":"[0-9a-f-]{36}")?\}\}$/);
    expect(storedName).toMatch(/^v1:repeat:[0-9a-f]{64}$/);
    for (const secret of [runId, NOTE, contact, "example.org", key, guardian.id, guardian.account, guardian.token, child, org, event]) expect(storedName + value).not.toContain(secret);
  }
});

test("looking at an address with one key is checked and recorded every time", async () => {
  const place = (await pool.query("insert into private_locations(organization_id,owner_person_id,label,address_ciphertext,generalized_area) values($1,$2,'Pickup',$3,'Flower Mound, TX') returning id", [org, guardian.id, encryptSensitive(ADDRESS)])).rows[0].id as string;
  const asked = await seedRequest();
  await pool.query("update ride_requests set pickup_location_id=$2 where id=$1", [asked, place]);
  const ride = await seedRide(org, event, asked, driver.account);
  const sending = { key: newKey(), path: `/api/v1/locations/${place}/view`, params: { id: place } };
  const views = async () => (await pool.query("select count(*)::int as count from location_access_events where private_location_id=$1", [place])).rows[0].count;
  const stored = await storedBy(async () => {
    for (let i = 1; i <= 2; i++) {
      expect(await send(viewLocation, driver, { rideId: ride }, sending)).toEqual({ status: 200, body: { location: { label: "Pickup", address: ADDRESS } } });
      expect(await views()).toBe(i);
    }
  });
  expect(stored).toHaveLength(1);
  expect(stored[0].value).not.toContain(ADDRESS);
  // The key doesn't outlast the driver's right to see it.
  await pool.query("update rides set status='completed' where id=$1", [ride]);
  expect((await send(viewLocation, driver, { rideId: ride }, sending)).status).toBe(404);
  expect(await views()).toBe(2);
});

test("with Redis down a write with a key goes ahead, as it does past the 60 a minute limit", async () => {
  const client = await redis();
  const outage = "connect ECONNREFUSED in the repeat tests";
  const forget = () => pool.query("delete from application_errors where message=$1", [outage]);
  await forget();
  let runs = 0;
  const handler = rideRoute({ auth: "session", organization: true, repeat: { again: async () => ({ repeated: true }) } }, async () => ({ runs: ++runs }));
  const broken = ["incr", "set", "get", "eval"] as const;
  redisOutage.answered();
  try {
    for (const command of broken) Object.assign(client, { [command]: () => Promise.reject(new Error(outage)) });
    const key = newKey();
    for (let i = 1; i <= 5; i++) expect(await send(handler, guardian, {}, { key })).toEqual({ status: 200, body: { runs: i } });
    expect((await pool.query("select coalesce(sum(occurrence_count),0)::int as count from application_errors where message=$1", [outage])).rows[0].count).toBe(1);
  } finally {
    for (const command of broken) Reflect.deleteProperty(client, command);
    redisOutage.answered();
    await forget();
  }
});
