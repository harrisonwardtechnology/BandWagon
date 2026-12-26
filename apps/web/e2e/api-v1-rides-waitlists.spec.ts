import crypto from "node:crypto";
import { test, expect, request, type APIRequestContext } from "@playwright/test";
import { POST as joinRoute } from "../src/app/api/v1/rides/[id]/waitlist/route";
import { dashboardResponse } from "../src/lib/api-v1/schemas";
import { getDb } from "../src/lib/db";
// What the worker runs for a waitlist job. The server's own worker runs those jobs
// too; calling it here means a test doesn't wait for the worker's next poll.
import { processRideWaitlist } from "../src/lib/ride-waitlists";
import { bearer, createV1Seeds } from "./v1-seeds";

// Request API only, like api-v1-rides.spec.ts.
const baseURL = process.env.E2E_BASE_URL || "http://127.0.0.1:3000";
const runId = `e2e-v1-waitlists-${Date.now()}-${crypto.randomBytes(4).toString("hex")}`;
/** Written into private columns seeded here. No answer may hold it. */
const SECRET = `private-${runId}`;
const AREA = "Flower Mound, TX";

test.skip(!process.env.DATABASE_URL || !(process.env.AUTH_SECRET || process.env.DATA_ENCRYPTION_KEY), "DATABASE_URL and AUTH_SECRET are required");

const seeds = createV1Seeds();
const { pool, createdPeople, personIdFor, seedOrganization, seedAccount, seedAppSession, seedEvent, seedRideRequest, seedRide } = seeds;

type Person = { account: string; id: string; token: string };
const name = (who: string) => `${who} ${runId}`;
const NOT_FOUND = { error: { code: "not_found", message: "We Couldn't Find That. It May Have Changed." } };
const OFFER_GONE = { error: { code: "bad_request", message: "That Seat Isn't Available Anymore" } };

let api: APIRequestContext;
let org = "";
let otherOrg = "";

async function seedPerson(who: string): Promise<Person> {
  const account = await seedAccount(name(who), org);
  return { account, id: await personIdFor(account), token: (await seedAppSession(account)).token };
}

async function seedChild(who: string, guardian: Person) {
  const row = await pool.query("insert into people(household_id,display_name,person_type,age_band,status) select household_id,$1,'minor','13_17','active' from people where id=$2 returning id", [name(who), guardian.id]);
  const id = row.rows[0].id as string;
  createdPeople.push(id);
  await pool.query("insert into guardian_relationships(guardian_person_id,minor_person_id) values($1,$2)", [guardian.id, id]);
  await pool.query("insert into guardian_consents(guardian_person_id,minor_person_id,consent_type) values($1,$2,'platform_minor_use')", [guardian.id, id]);
  await pool.query("insert into memberships(organization_id,person_id,role,status,membership_source) values($1,$2,'member','active','e2e')", [org, id]);
  return id;
}

type Family = { parent: Person; child: string };
async function seedFamily(who: string): Promise<Family> {
  const parent = await seedPerson(`${who} Parent`);
  return { parent, child: await seedChild(`${who} Child`, parent) };
}

/** A carpool with no free seat, for an event of its own. */
async function seedFullCarpool(who: string) {
  const event = await seedEvent(org, `${who} Practice ${runId}`);
  const driver = await seedPerson(`${who} Driver`);
  const rider = await seedPerson(`${who} First Rider`);
  const firstRequest = await seedRideRequest(org, event, rider.account);
  // The first rider's own pickup place. Only its general area may be said.
  const pickup = await pool.query(
    "insert into private_locations(organization_id,owner_person_id,label,address_ciphertext,generalized_area) values($1,$2,$3,$3,$4) returning id",
    [org, rider.id, SECRET, AREA],
  );
  await pool.query("update ride_requests set pickup_location_id=$2 where id=$1", [firstRequest, pickup.rows[0].id]);
  const ride = await seedRide(org, event, firstRequest, driver.account);
  await pool.query("update rides set capacity_snapshot=1,cancellation_reason=$2 where id=$1", [ride, SECRET]);
  return { ride, event, driver };
}

const inCommunity = (token: string, organizationId: string) => ({ ...bearer(token), "x-bandwagon-organization": organizationId });

async function answerOf(res: { status(): number; text(): Promise<string> }) {
  const text = await res.text();
  expect(text).not.toContain(SECRET);
  const body = JSON.parse(text);
  // Strict all the way down, so a field that isn't on the list fails here.
  if (res.status() === 200) expect(dashboardResponse.parse(body)).toEqual(body);
  return { status: res.status(), text, body };
}

const join = async (person: Person, rideId: string, passengerPersonId: string, organizationId = org) =>
  answerOf(await api.post(`/api/v1/rides/${rideId}/waitlist`, { headers: inCommunity(person.token, organizationId), data: { passengerPersonId } }));
const leave = async (person: Person, entryId: string, organizationId = org) =>
  answerOf(await api.delete(`/api/v1/waitlist-entries/${entryId}`, { headers: inCommunity(person.token, organizationId) }));
const respond = async (person: Person, entryId: string, data: unknown, organizationId = org) =>
  answerOf(await api.post(`/api/v1/waitlist-entries/${entryId}/standby`, { headers: inCommunity(person.token, organizationId), data }));
const overview = async (person: Person) => (await answerOf(await api.get("/api/v1/dashboard", { headers: inCommunity(person.token, org) }))).body.dashboard;

const entriesFor = async (rideId: string) =>
  (await pool.query("select id,passenger_person_id,status from ride_waitlist_entries where ride_id=$1 order by joined_at,id", [rideId])).rows;
const seated = async (rideId: string, personId: string) =>
  (await pool.query("select count(*)::int as count from ride_passengers where ride_id=$1 and person_id=$2 and assignment_status='confirmed'", [rideId, personId])).rows[0].count;
/** Everything a waitlist action changes, so "nothing changed" can be checked. */
const lineState = async (rideId: string) => (await pool.query(
  `select (select coalesce(json_agg(json_build_array(w.id,w.status,w.updated_at) order by w.id),'[]'::json) from ride_waitlist_entries w where w.ride_id=r.id) as entries,
          r.seats_reserved from rides r where r.id=$1`,
  [rideId],
)).rows[0];

/** Joins and returns the new entry's ID. */
async function joined(family: Family, rideId: string) {
  const answer = await join(family.parent, rideId, family.child);
  expect(answer.status).toBe(200);
  return (answer.body.dashboard.waitlists as { id: string; rideId: string }[]).find((entry) => entry.rideId === rideId)!.id;
}

/** The driver adds a seat and the worker's job runs, so the first in line is offered it. */
async function openSeat(carpool: { ride: string; driver: Person }) {
  const res = await api.put(`/api/v1/rides/${carpool.ride}/seats`, { headers: inCommunity(carpool.driver.token, org), data: { seats: 2 } });
  expect(res.status()).toBe(200);
  await processRideWaitlist(carpool.ride);
}

/** Waits for the worker to finish this ride's jobs, so it isn't the one found waiting on the lock. */
const workerIdle = (rideId: string) => expect.poll(async () => (await pool.query(
  "select count(*)::int as count from background_jobs where payload->>'rideId'=$1 and (status='running' or (status='queued' and run_at<=now()))",
  [rideId],
)).rows[0].count, { timeout: 30_000 }).toBe(0);

/**
 * Holds the ride's row so both calls get past the route's checks and wait in the
 * library together.
 */
async function twoAtOnce<Answer>(rideId: string, send: () => Promise<Answer>) {
  await workerIdle(rideId);
  const lock = await pool.connect();
  let both: Promise<Answer[]>;
  try {
    await lock.query("begin");
    await lock.query("select 1 from rides where id=$1 for update", [rideId]);
    both = Promise.all([send(), send()]);
    await expect.poll(async () => (await pool.query(
      "select count(*)::int as count from pg_stat_activity where datname=current_database() and wait_event_type='Lock' and query like 'select r.*,rr.direction,e.title%'",
    )).rows[0].count, { timeout: 30_000 }).toBe(2);
  } finally {
    await lock.query("rollback");
    lock.release();
  }
  return both;
}

test.beforeAll(async () => {
  api = await request.newContext({ baseURL });
  org = await seedOrganization(`${runId}-a`);
  otherOrg = await seedOrganization(`${runId}-b`);
});

test.afterAll(async () => {
  await seeds.remove();
  await pool.end();
  await api?.dispose();
});

test("a parent joins a full carpool's waitlist, sees the place in line and leaves", async () => {
  const carpool = await seedFullCarpool("Join");
  const first = await seedFamily("Join First");
  const second = await seedFamily("Join Second");
  expect((await overview(first.parent)).carpools.find((c: { rideId: string }) => c.rideId === carpool.ride))
    .toMatchObject({ direction: "to_event", pickupArea: AREA, remainingSeats: 0, waitlistLength: 0, waitlistsEnabled: true });

  await joined(first, carpool.ride);
  const answer = await join(second.parent, carpool.ride.toUpperCase(), second.child.toUpperCase());
  expect(answer.status).toBe(200);
  const [entry] = answer.body.dashboard.waitlists;
  expect(entry).toMatchObject({ rideId: carpool.ride, passengerPersonId: second.child, passengerName: name("Join Second Child"), position: 2, waitlistLength: 2, status: "waiting", awaitingApproval: false, endReason: null, standbyOfferExpiresAt: null });
  expect(answer.body.dashboard.carpools.find((c: { rideId: string }) => c.rideId === carpool.ride)).toMatchObject({ waitlistLength: 2 });
  expect(answer.text).not.toContain(name("Join First Child"));
  // The driver sees who waits, as on the website.
  expect((await overview(carpool.driver)).rides[0].waitlist).toHaveLength(2);

  const gone = await leave(second.parent, entry.id.toUpperCase());
  expect(gone.status).toBe(200);
  expect(gone.body.dashboard.waitlists).toEqual([expect.objectContaining({ id: entry.id, status: "left", endReason: "left", position: null })]);
  const after = await lineState(carpool.ride);
  const again = await leave(second.parent, entry.id);
  expect([again.status, again.body]).toEqual([200, gone.body]);
  expect(await lineState(carpool.ride)).toEqual(after);
});

test("joining twice, one after the other or at once, makes one entry", async () => {
  const carpool = await seedFullCarpool("Twice");
  const family = await seedFamily("Twice");
  const answers = await twoAtOnce(carpool.ride, () => join(family.parent, carpool.ride, family.child));
  expect(answers.map((a) => a.status)).toEqual([200, 200]);
  const third = await join(family.parent, carpool.ride, family.child);
  expect(third.status).toBe(200);
  for (const answer of [...answers, third]) expect(answer.body.dashboard.waitlists).toHaveLength(1);
  expect(await entriesFor(carpool.ride)).toHaveLength(1);
});

/**
 * Runs `change` after the overview has read the carpools and before it reads the
 * family's places in line, for a route run in this process.
 */
async function withChangeDuringOverview<T>(change: () => Promise<unknown>, run: () => Promise<T>): Promise<T> {
  const db = getDb()!;
  const realQuery = db.query;
  const send = (args: unknown[]) => (realQuery as (...all: unknown[]) => Promise<unknown>).apply(db, args);
  let carpools: Promise<unknown> | undefined;
  let changes = 0;
  db.query = (async (...args: unknown[]) => {
    const sql = typeof args[0] === "string" ? args[0] : "";
    // Only the first read's is kept. A later read asks the database again.
    if (!carpools && sql.startsWith("select r.id,r.organization_id,r.event_id,e.title")) return (carpools = send(args));
    if (changes === 0 && sql.startsWith("select w.id,w.ride_id,w.offered_ride_id")) {
      changes++;
      await expect.poll(() => Boolean(carpools)).toBe(true);
      await carpools;
      await change();
    }
    return send(args);
  }) as typeof db.query;
  try {
    const result = await run();
    expect(changes).toBe(1);
    return result;
  } finally {
    db.query = realQuery;
  }
}

test("a second join that overlaps the first answers with the line as it is now", async () => {
  const carpool = await seedFullCarpool("Overlap");
  const family = await seedFamily("Overlap");
  let first: Awaited<ReturnType<typeof join>> | undefined;
  const second = await withChangeDuringOverview(async () => { first = await join(family.parent, carpool.ride, family.child); }, async () => {
    const res = await joinRoute(
      new Request(`${baseURL}/api/v1/rides/${carpool.ride}/waitlist`, { method: "POST", headers: inCommunity(family.parent.token, org), body: JSON.stringify({ passengerPersonId: family.child }) }),
      { params: Promise.resolve({ id: carpool.ride }) },
    );
    return answerOf({ status: () => res.status, text: () => res.text() });
  });
  expect(first!.status).toBe(200);
  expect(second.status).toBe(200);
  expect(second.body.dashboard.carpools.find((c: { rideId: string }) => c.rideId === carpool.ride)).toMatchObject({ waitlistLength: 1 });
  expect(second.body).toEqual(first!.body);
  expect(await entriesFor(carpool.ride)).toHaveLength(1);
});

/**
 * Sends a leave while the ride's row is held, and changes the entry before the
 * library can look at it again, as the worker would between those two reads.
 */
async function leaveWhileEntryChanges(person: Person, rideId: string, entryId: string, change: string, values: unknown[]) {
  await workerIdle(rideId);
  const lock = await pool.connect();
  let answer: ReturnType<typeof leave>;
  try {
    await lock.query("begin");
    await lock.query("select 1 from rides where id=$1 for update", [rideId]);
    answer = leave(person, entryId);
    await expect.poll(async () => (await pool.query(
      "select count(*)::int as count from pg_stat_activity where datname=current_database() and wait_event_type='Lock' and query like 'select r.*,rr.direction,e.title%'",
    )).rows[0].count, { timeout: 30_000 }).toBe(1);
    await lock.query(change, [entryId, ...values]);
    await lock.query("commit");
  } catch (error) {
    await lock.query("rollback");
    throw error;
  } finally {
    lock.release();
  }
  return answer;
}

test("leaving just as a seat is offered from another carpool says to try again", async () => {
  const carpool = await seedFullCarpool("Changed");
  const sibling = await seedFullCarpool("Changed Sibling");
  const family = await seedFamily("Changed");
  const entry = await joined(family, carpool.ride);
  const answer = await leaveWhileEntryChanges(family.parent, carpool.ride, entry,
    "update ride_waitlist_entries set status='offered',offered_ride_id=$2,offered_at=now(),offer_expires_at=now()+interval '10 minutes' where id=$1", [sibling.ride]);
  expect([answer.status, answer.body]).toEqual([400, { error: { code: "bad_request", message: "The Waitlist Just Changed. Try Again." } }]);
  expect(await entriesFor(carpool.ride)).toEqual([expect.objectContaining({ id: entry, status: "offered" })]);
  // And trying again works.
  expect((await leave(family.parent, entry)).status).toBe(200);
  expect(await entriesFor(carpool.ride)).toEqual([expect.objectContaining({ id: entry, status: "left" })]);
});

test("leaving just as the place is ended by something else is not found", async () => {
  const carpool = await seedFullCarpool("Closed Under");
  const family = await seedFamily("Closed Under");
  const entry = await joined(family, carpool.ride);
  const answer = await leaveWhileEntryChanges(family.parent, carpool.ride, entry,
    "update ride_waitlist_entries set status='removed',ended_at=now(),end_reason='left_organization' where id=$1", []);
  expect([answer.status, answer.body]).toEqual([404, NOT_FOUND]);
});

test("a standby offer is accepted and becomes a seat, and accepting again changes nothing", async () => {
  const carpool = await seedFullCarpool("Accept");
  const family = await seedFamily("Accept");
  const entry = await joined(family, carpool.ride);
  await openSeat(carpool);
  const [offered] = (await overview(family.parent)).waitlists;
  expect(offered).toMatchObject({ id: entry, status: "offered", standbyOfferExpiresAt: expect.any(String) });

  const answers = await twoAtOnce(carpool.ride, () => respond(family.parent, entry, { accept: true }));
  expect(answers.map((a) => a.status)).toEqual([200, 200]);
  const [yes] = answers;
  expect(yes.body.dashboard.waitlists).toEqual([expect.objectContaining({ id: entry, status: "accepted", standbyOfferExpiresAt: null })]);
  expect(yes.body.dashboard.rides.find((r: { id: string }) => r.id === carpool.ride)).toMatchObject({ role: "rider", passengerNames: [name("Accept Child")] });
  expect(await seated(carpool.ride, family.child)).toBe(1);
  const after = await lineState(carpool.ride);

  const again = await respond(family.parent, entry, { accept: true });
  expect([again.status, again.body]).toEqual([200, yes.body]);
  // Changing their mind isn't a repeat, and nor is leaving a line that ended this way.
  const no = await respond(family.parent, entry, { accept: false });
  expect([no.status, no.body]).toEqual([400, OFFER_GONE]);
  const gone = await leave(family.parent, entry);
  expect([gone.status, gone.body]).toEqual([404, NOT_FOUND]);
  expect(await lineState(carpool.ride)).toEqual(after);
});

test("declining passes the seat to the next family, and declining again changes nothing", async () => {
  const carpool = await seedFullCarpool("Decline");
  const first = await seedFamily("Decline First");
  const second = await seedFamily("Decline Second");
  const entry = await joined(first, carpool.ride);
  const next = await joined(second, carpool.ride);
  await openSeat(carpool);

  const no = await respond(first.parent, entry, { accept: false });
  expect(no.status).toBe(200);
  expect(no.body.dashboard.waitlists).toEqual([expect.objectContaining({ id: entry, status: "declined", endReason: "declined" })]);
  expect((await overview(second.parent)).waitlists).toEqual([expect.objectContaining({ id: next, status: "offered" })]);
  const after = await lineState(carpool.ride);
  const again = await respond(first.parent, entry, { accept: false });
  expect([again.status, again.body]).toEqual([200, no.body]);
  const yes = await respond(first.parent, entry, { accept: true });
  expect([yes.status, yes.body]).toEqual([400, OFFER_GONE]);
  expect(await lineState(carpool.ride)).toEqual(after);
  expect(await seated(carpool.ride, first.child)).toBe(0);
});

test("two leaves at once are both answered", async () => {
  const carpool = await seedFullCarpool("Leave Twice");
  const family = await seedFamily("Leave Twice");
  const entry = await joined(family, carpool.ride);
  const answers = await twoAtOnce(carpool.ride, () => leave(family.parent, entry));
  expect(answers.map((a) => a.status)).toEqual([200, 200]);
  expect(await entriesFor(carpool.ride)).toEqual([expect.objectContaining({ status: "left" })]);
});

test("an offer that ran out, or a place that never had one, is refused in plain words", async () => {
  const carpool = await seedFullCarpool("Late");
  const family = await seedFamily("Late");
  const entry = await joined(family, carpool.ride);
  const early = await respond(family.parent, entry, { accept: true });
  expect([early.status, early.body]).toEqual([400, OFFER_GONE]);
  await openSeat(carpool);
  await pool.query("update ride_waitlist_entries set offer_expires_at=now()-interval '1 minute' where id=$1", [entry]);
  const late = await respond(family.parent, entry, { accept: true });
  expect([late.status, late.body]).toEqual([400, OFFER_GONE]);
  await processRideWaitlist(carpool.ride);
  const gone = await respond(family.parent, entry, { accept: false });
  expect([gone.status, gone.body]).toEqual([400, OFFER_GONE]);
  expect(await seated(carpool.ride, family.child)).toBe(0);
});

test("leaving a place that someone else ended is not found", async () => {
  const carpool = await seedFullCarpool("Ended");
  const family = await seedFamily("Ended");
  const other = await seedPerson("Ended Other Parent");
  await pool.query("insert into guardian_relationships(guardian_person_id,minor_person_id) values($1,$2)", [other.id, family.child]);
  const entry = await joined(family, carpool.ride);
  expect((await leave(other, entry)).status).toBe(200);
  const mine = await leave(family.parent, entry);
  expect([mine.status, mine.body]).toEqual([404, NOT_FOUND]);
});

test("another family's place in line is not found, even for the carpool's driver", async () => {
  const carpool = await seedFullCarpool("Theirs");
  const family = await seedFamily("Theirs");
  const stranger = await seedFamily("Theirs Stranger");
  const entry = await joined(family, carpool.ride);
  await openSeat(carpool);
  const before = await lineState(carpool.ride);
  const madeUp = await leave(stranger.parent, crypto.randomUUID());
  expect([madeUp.status, madeUp.body]).toEqual([404, NOT_FOUND]);
  for (const person of [stranger.parent, carpool.driver]) {
    for (const refused of [await leave(person, entry), await respond(person, entry, { accept: true }), await respond(person, entry, { accept: false })]) {
      expect([refused.status, refused.text]).toEqual([404, madeUp.text]);
    }
  }
  expect(await lineState(carpool.ride)).toEqual(before);
});

test("a stranger can't put someone else's child in line, and can't tell the child exists", async () => {
  const carpool = await seedFullCarpool("Stranger");
  const family = await seedFamily("Stranger Target");
  const stranger = await seedPerson("Stranger");
  const real = await join(stranger, carpool.ride, family.child);
  const madeUp = await join(stranger, carpool.ride, crypto.randomUUID());
  const noRide = await join(stranger, crypto.randomUUID(), family.child);
  expect([madeUp.status, madeUp.body]).toEqual([404, NOT_FOUND]);
  for (const refused of [real, noRide]) expect([refused.status, refused.text]).toEqual([404, madeUp.text]);
  // Not even once the child is in line: a repeat answer is only for their own family.
  await joined(family, carpool.ride);
  const repeat = await join(stranger, carpool.ride, family.child);
  expect([repeat.status, repeat.text]).toEqual([404, madeUp.text]);
  expect(await entriesFor(carpool.ride)).toHaveLength(1);
});

test("one community's carpool and entry IDs do nothing under the other's header", async () => {
  const carpool = await seedFullCarpool("Two Communities");
  const family = await seedFamily("Two Communities");
  for (const personId of [family.parent.id, family.child]) {
    await pool.query("insert into memberships(organization_id,person_id,role,status,membership_source) values($1,$2,'member','active','e2e')", [otherOrg, personId]);
  }
  const wrongJoin = await join(family.parent, carpool.ride, family.child, otherOrg);
  expect([wrongJoin.status, wrongJoin.body]).toEqual([404, NOT_FOUND]);
  expect(await entriesFor(carpool.ride)).toHaveLength(0);
  const entry = await joined(family, carpool.ride);
  await openSeat(carpool);
  const before = await lineState(carpool.ride);
  for (const refused of [await leave(family.parent, entry, otherOrg), await respond(family.parent, entry, { accept: true }, otherOrg)]) {
    expect([refused.status, refused.text]).toEqual([404, wrongJoin.text]);
  }
  expect(await lineState(carpool.ride)).toEqual(before);
});

test("the library's refusals to join are passed on in plain words, and bad input is refused", async () => {
  const carpool = await seedFullCarpool("Refused");
  const family = await seedFamily("Refused");
  await pool.query("update rides set capacity_snapshot=2 where id=$1", [carpool.ride]);
  const open = await join(family.parent, carpool.ride, family.child);
  expect([open.status, open.body.error.message]).toEqual([400, "This Carpool Still Has Open Seats"]);
  await pool.query("update rides set capacity_snapshot=1 where id=$1", [carpool.ride]);
  await pool.query("insert into organization_waitlist_settings(organization_id,waitlists_enabled) values($1,false)", [org]);
  try {
    expect((await overview(family.parent)).carpools.find((c: { rideId: string }) => c.rideId === carpool.ride)).toMatchObject({ waitlistsEnabled: false });
    const off = await join(family.parent, carpool.ride, family.child);
    expect([off.status, off.body.error.message]).toEqual([403, "This Community Doesn't Use Waitlists"]);
  } finally {
    await pool.query("delete from organization_waitlist_settings where organization_id=$1", [org]);
  }
  const headers = inCommunity(family.parent.token, org);
  const badInputs = [
    await answerOf(await api.post(`/api/v1/rides/${carpool.ride}/waitlist`, { headers, data: {} })),
    await answerOf(await api.post(`/api/v1/rides/${carpool.ride}/waitlist`, { headers, data: { passengerPersonId: family.child, seatsNeeded: 2 } })),
    await respond(family.parent, crypto.randomUUID(), {}),
    await respond(family.parent, crypto.randomUUID(), { accept: "yes" }),
  ];
  for (const refused of badInputs) expect([refused.status, refused.body.error.code]).toEqual([400, "bad_request"]);
  expect(await entriesFor(carpool.ride)).toHaveLength(0);
});
