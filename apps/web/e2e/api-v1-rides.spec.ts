import crypto from "node:crypto";
import { test, expect, request, type APIRequestContext } from "@playwright/test";
import { POST as askForRide } from "../src/app/api/v1/ride-requests/route";
import { PUT as putSeats } from "../src/app/api/v1/rides/[id]/seats/route";
import { POST as setStatus } from "../src/app/api/v1/rides/[id]/status/route";
import { V1Problem } from "../src/lib/api-v1/policy";
import { rideRoute } from "../src/lib/api-v1/ride-route";
import { dashboardResponse, locationViewResponse } from "../src/lib/api-v1/schemas";
import { decryptSensitive, encryptSensitive } from "../src/lib/data-security";
import { getDb } from "../src/lib/db";
import { getRedis } from "../src/lib/redis";
import { acceptRideOffer, createRideOffer } from "../src/lib/rides";
import { bearer, createV1Seeds } from "./v1-seeds";

// Request API only: these tests never open a browser page. They need a session
// and not the app gate, so they pass with the gate open or closed.
const baseURL = process.env.E2E_BASE_URL || "http://127.0.0.1:3000";
const runId = `e2e-v1-rides-${Date.now()}-${crypto.randomBytes(4).toString("hex")}`;
/** Written into every private column seeded here. No answer may hold it. */
const SECRET = `private-${runId}`;

test.skip(!process.env.DATABASE_URL || !(process.env.AUTH_SECRET || process.env.DATA_ENCRYPTION_KEY), "DATABASE_URL and AUTH_SECRET are required");

const seeds = createV1Seeds();
const { pool, createdPeople, personIdFor, seedOrganization, seedAccount, seedAppSession, seedEvent, seedRide } = seeds;

type Person = { account: string; id: string; token: string };
const name = (who: string) => `${who} ${runId}`;

let api: APIRequestContext;
let org = "";
let otherOrg = "";
let parent: Person, driver: Person, neighbor: Person, groupMember: Person;
let child = "", childElsewhere = "", neighborChild = "";
let event = "", groupEvent = "", privateEvent = "";
let pendingRequest = "", ride = "", rideLocation = "";

async function seedPerson(who: string): Promise<Person> {
  const account = await seedAccount(name(who), org);
  return { account, id: await personIdFor(account), token: (await seedAppSession(account)).token };
}

async function seedChild(who: string, guardianId: string, organizationId: string) {
  const row = await pool.query("insert into people(household_id,display_name,person_type,age_band,status) select household_id,$1,'minor','13_17','active' from people where id=$2 returning id", [name(who), guardianId]);
  const id = row.rows[0].id as string;
  createdPeople.push(id);
  await pool.query("insert into guardian_relationships(guardian_person_id,minor_person_id) values($1,$2)", [guardianId, id]);
  await pool.query("insert into memberships(organization_id,person_id,role,status,membership_source) values($1,$2,'member','active','e2e')", [organizationId, id]);
  return id;
}

async function seedLocation(ownerId: string, area: string) {
  const row = await pool.query("insert into private_locations(organization_id,owner_person_id,label,address_ciphertext,generalized_area) values($1,$2,$3,$3,$4) returning id", [org, ownerId, SECRET, area]);
  return row.rows[0].id as string;
}

async function seedRequestFor(input: { requesterId: string; passengerId: string; eventId: string | null; status?: string; approval?: string; pickupLocationId?: string }) {
  const row = await pool.query(
    `insert into ride_requests(organization_id,event_id,requester_person_id,passenger_person_id,direction,status,guardian_approval_status,pickup_location_id,pickup_note,dropoff_note,created_via)
     values($1,$2,$3,$4,'to_event',$5,$6,$7,$8,$8,'user') returning id`,
    [org, input.eventId, input.requesterId, input.passengerId, input.status ?? "open", input.approval ?? "not_required", input.pickupLocationId ?? null, SECRET],
  );
  return row.rows[0].id as string;
}

/** Puts a second family's request into a ride, as pooling does. */
async function seatInRide(rideId: string, requestId: string) {
  await pool.query("insert into ride_request_assignments(ride_id,ride_request_id) values($1,$2)", [rideId, requestId]);
  await pool.query("insert into ride_passengers(ride_id,person_id,ride_request_id) select $1,passenger_person_id,id from ride_requests where id=$2", [rideId, requestId]);
  await pool.query("update ride_requests set status='matched' where id=$1", [requestId]);
}

const inCommunity = (token: string, organizationId = org) => ({ ...bearer(token), "x-bandwagon-organization": organizationId });

async function overview(person: Person, headers: Record<string, string> = {}) {
  const res = await api.get("/api/v1/dashboard", { headers: { ...inCommunity(person.token), ...headers } });
  expect(res.status()).toBe(200);
  const text = await res.text();
  const body = JSON.parse(text);
  // Strict all the way down, so a field that isn't on the list fails here.
  expect(dashboardResponse.parse(body)).toEqual(body);
  expect(text).not.toContain(SECRET);
  return { ...body.dashboard, text };
}

const ids = (rows: { id: string }[]) => rows.map((row) => row.id);

test.beforeAll(async () => {
  api = await request.newContext({ baseURL });
  org = await seedOrganization(`${runId}-a`);
  otherOrg = await seedOrganization(`${runId}-b`);
  parent = await seedPerson("Parent");
  driver = await seedPerson("Driver");
  neighbor = await seedPerson("Neighbor");
  groupMember = await seedPerson("Group Member");
  child = await seedChild("Child", parent.id, org);
  childElsewhere = await seedChild("Child Elsewhere", parent.id, otherOrg);
  neighborChild = await seedChild("Neighbor Child", neighbor.id, org);

  event = await seedEvent(org, `Practice ${runId}`);
  groupEvent = await seedEvent(org, `Group Practice ${runId}`);
  privateEvent = await seedEvent(org, `Private Meeting ${runId}`);
  await pool.query("update events set location_address=$2,description=$2 where organization_id=$1", [org, SECRET]);
  const group = (await pool.query("insert into groups(organization_id,name) values($1,$2) returning id", [org, `Group ${runId}`])).rows[0].id;
  await pool.query("update events set visibility='group' where id=$1", [groupEvent]);
  await pool.query("update events set visibility='private' where id=$1", [privateEvent]);
  await pool.query("insert into event_groups(event_id,group_id) values($1,$2)", [groupEvent, group]);
  await pool.query("insert into memberships(organization_id,group_id,person_id,role,status,membership_source) values($1,$2,$3,'member','active','e2e')", [org, group, groupMember.id]);

  pendingRequest = await seedRequestFor({ requesterId: child, passengerId: child, eventId: event, status: "pending_approval", approval: "pending" });
  rideLocation = await seedLocation(parent.id, "Flower Mound, TX");
  const seated = await seedRequestFor({ requesterId: parent.id, passengerId: child, eventId: event, pickupLocationId: rideLocation });
  ride = await seedRide(org, event, seated, driver.account);
  await pool.query("update rides set capacity_snapshot=3,cancellation_reason=$2 where id=$1", [ride, SECRET]);
  await pool.query("update driver_profiles set notes=$2 where person_id=$1", [driver.id, SECRET]);
  await seatInRide(ride, await seedRequestFor({ requesterId: neighbor.id, passengerId: neighborChild, eventId: event }));
});

test.afterAll(async () => {
  await seeds.remove();
  await pool.end();
  await api?.dispose();
  // The server's own database and Redis clients stay open: api-v1.spec.ts can run in this process next and closes them.
});

test("a family's overview has their people, events, requests and rides, and nothing private", async () => {
  const mine = await overview(parent);
  expect(mine.people).toEqual([{ id: parent.id, displayName: name("Parent"), isSelf: true, actingFor: false, mayDo: [] }, { id: child, displayName: name("Child"), isSelf: false, actingFor: false, mayDo: [] }]);
  expect(ids(mine.events)).toEqual([event]);
  expect(mine.requests).toHaveLength(2);
  expect(mine.requests.find((r: { id: string }) => r.id === pendingRequest)).toMatchObject({ passengerPersonId: child, passengerName: name("Child"), status: "pending_approval", needsApproval: true, offers: [] });
  expect(mine.requests.find((r: { id: string }) => r.id !== pendingRequest)).toMatchObject({ status: "matched", needsApproval: false, pickupArea: "Flower Mound, TX", offers: [{ driverName: name("Driver"), status: "accepted" }] });
  expect(mine.rides).toHaveLength(1);
  expect(mine.rides[0]).toMatchObject({ id: ride, role: "rider", driverName: name("Driver"), passengerNames: [name("Child")], pickupLocationId: rideLocation, nextStatuses: ["cancelled"] });
  expect(mine.rides[0]).not.toHaveProperty("waitlist");
});

test("a person from the family's other community isn't in this one's people", async () => {
  expect((await overview(parent)).text).not.toContain(childElsewhere);
  // The parent isn't a member there, so nothing is shown for it either.
  const res = await api.get("/api/v1/dashboard", { headers: inCommunity(parent.token, otherOrg) });
  const madeUp = await api.get("/api/v1/dashboard", { headers: inCommunity(parent.token, crypto.randomUUID()) });
  expect([res.status(), (await res.json()).error.code]).toEqual([403, "not_allowed"]);
  expect(await res.text()).toBe(await madeUp.text());
});

test("a child who left the community isn't in its people", async () => {
  const leaver = await seedChild("Leaver", neighbor.id, org);
  expect(ids((await overview(neighbor)).people)).toContain(leaver);
  await pool.query("update memberships set status='removed' where person_id=$1", [leaver]);
  expect(ids((await overview(neighbor)).people)).not.toContain(leaver);
});

test("group and private events are nowhere in the overview, and neither are their requests and carpools", async () => {
  const requests = await Promise.all([groupEvent, privateEvent].map((eventId) => seedRequestFor({ requesterId: neighbor.id, passengerId: neighborChild, eventId })));
  const shared = await seedRide(org, privateEvent, await seedRequestFor({ requesterId: neighbor.id, passengerId: neighbor.id, eventId: privateEvent }), driver.account);
  // Being in the group makes no difference until the website can say which group an event is for.
  for (const person of [parent, groupMember, driver]) {
    const { text: whole, events, rides } = await overview(person);
    // A person's own rides stay, whatever they're for.
    const text = person === driver ? whole.replace(JSON.stringify(rides), "") : whole;
    expect(ids(events)).toEqual([event]);
    for (const hidden of [groupEvent, privateEvent, "Group Practice", "Private Meeting", ...requests, shared]) expect(text).not.toContain(hidden);
  }
  // The website still has them, which is what makes the check above mean something.
  await pool.query("update events set visibility='organization' where id=any($1::uuid[])", [[groupEvent, privateEvent]]);
  // Someone who is ready to drive, because open requests are only sent to them.
  const open = await overview(driver);
  expect(ids(open.events).sort()).toEqual([event, groupEvent, privateEvent].sort());
  expect(ids(open.openRequests).sort()).toEqual(requests.sort());
  expect((await overview(parent)).carpools.map((c: { rideId: string }) => c.rideId)).toContain(shared);
  await pool.query("update events set visibility='group' where id=$1", [groupEvent]);
  await pool.query("update events set visibility='private' where id=$1", [privateEvent]);
});

test("a family sees open and accepted offers, and not who declined, withdrew or ran out of time", async () => {
  const asked = await seedRequestFor({ requesterId: parent.id, passengerId: child, eventId: event });
  const others: Record<string, Person> = {};
  for (const status of ["offered", "declined", "withdrawn", "expired"]) {
    others[status] = await seedPerson(`Offer ${status}`);
    // A driver has to be cleared to drive while their offer is open.
    await pool.query("insert into driver_profiles(person_id,default_capacity,status) values($1,4,'active')", [others[status].id]);
    await pool.query("insert into driver_organization_settings(organization_id,driver_person_id,status) values($1,$2,'active')", [org, others[status].id]);
    await pool.query("insert into ride_offers(ride_request_id,driver_person_id,seats_offered,note,status) values($1,$2,2,$3,$4)", [asked, others[status].id, SECRET, status]);
  }
  try {
    const mine = await overview(parent);
    const offersOn = (id: string) => mine.requests.find((r: { id: string }) => r.id === id).offers;
    expect(offersOn(asked)).toEqual([expect.objectContaining({ driverName: name("Offer offered"), status: "offered", seatsOffered: 2 })]);
    for (const status of ["declined", "withdrawn", "expired"]) expect(mine.text).not.toContain(name(`Offer ${status}`));
    const matched = mine.requests.find((r: { status: string }) => r.status === "matched");
    expect(matched.offers).toEqual([expect.objectContaining({ driverName: name("Driver"), status: "accepted" })]);
  } finally {
    await pool.query("delete from ride_requests where id=$1", [asked]);
  }
});

test("a driver sees their ride's buttons and first rider, and not who else rides", async () => {
  const mine = (await overview(driver)).rides.find((r: { id: string }) => r.id === ride);
  expect(mine).toMatchObject({ role: "driver", passengerNames: [name("Child")], remainingSeats: 2, pickupLocationId: rideLocation, nextStatuses: ["driver_en_route", "cancelled", "no_show"], waitlist: [] });
});

test("families in one carpool don't see each other", async () => {
  const theirs = await overview(neighbor);
  const shared = theirs.rides.find((r: { id: string }) => r.id === ride);
  // Their own child, no button for the whole ride, and no ID for the other family's pickup place.
  expect(shared).toMatchObject({ role: "rider", passengerNames: [name("Neighbor Child")], nextStatuses: [], pickupLocationId: null });
  for (const other of [child, name("Child"), rideLocation, parent.id]) expect(theirs.text).not.toContain(`"${other}"`);
  expect((await overview(parent)).text).not.toContain(name("Neighbor Child"));
});

test("a guardian who may not approve rides gets no approval and no cancel button", async () => {
  await pool.query("update guardian_relationships set can_approve_rides=false where guardian_person_id=$1 and minor_person_id=$2", [parent.id, child]);
  const requester = await pool.query("update ride_requests set requester_person_id=$1 where id=(select ride_request_id from rides where id=$2) returning id", [child, ride]);
  try {
    const mine = await overview(parent);
    expect(mine.requests.every((r: { needsApproval: boolean }) => !r.needsApproval)).toBe(true);
    expect(mine.rides[0].nextStatuses).toEqual([]);
  } finally {
    await pool.query("update guardian_relationships set can_approve_rides=true where guardian_person_id=$1 and minor_person_id=$2", [parent.id, child]);
  }
  // Now a guardian who may, though they didn't ask for the ride themself.
  expect((await overview(parent)).rides[0].nextStatuses).toEqual(["cancelled"]);
  await pool.query("update ride_requests set requester_person_id=$1 where id=$2", [parent.id, requester.rows[0].id]);
});

test("an open request reaches a driver without the rider's name", async () => {
  const open = await seedRequestFor({ requesterId: neighbor.id, passengerId: neighborChild, eventId: event, pickupLocationId: await seedLocation(neighbor.id, "Argyle, TX") });
  const { openRequests, text } = await overview(driver);
  expect(openRequests).toEqual([expect.objectContaining({ id: open, passengerName: null, pickupArea: "Argyle, TX", eventTitle: `Practice ${runId}` })]);
  expect(text).not.toContain(name("Neighbor Child"));
  expect(ids((await overview(neighbor)).openRequests)).not.toContain(open);
});

test("only a driver who is ready gets other families' open requests", async () => {
  const asked = await seedRequestFor({ requesterId: neighbor.id, passengerId: neighborChild, eventId: event });
  try {
    expect(ids((await overview(driver)).openRequests)).toContain(asked);
    const uncleared = await overview(parent);
    expect([uncleared.driver.ready, uncleared.openRequests]).toEqual([false, []]);
    expect(uncleared.text).not.toContain(asked);
  } finally {
    await pool.query("delete from ride_requests where id=$1", [asked]);
  }
});

test("a ready driver's own seats are there, at most 8, and nobody else's", async () => {
  const wheel = await seedPerson("Big Van");
  expect((await overview(wheel)).driver).toMatchObject({ ready: false, seatCapacity: null });
  await pool.query("insert into driver_profiles(person_id,default_capacity,status) values($1,2,'active')", [wheel.id]);
  await pool.query("insert into driver_organization_settings(organization_id,driver_person_id,status,default_capacity) values($1,$2,'active',6)", [org, wheel.id]);
  // The community's own number, which the website's form starts from.
  expect((await overview(wheel)).driver).toEqual({ ready: true, seatCapacity: 6 });
  await pool.query("update driver_organization_settings set default_capacity=12 where driver_person_id=$1", [wheel.id]);
  expect((await overview(wheel)).driver).toEqual({ ready: true, seatCapacity: 8 });
});

test("a driver still sees who rides when they have more than 25 newer rides", async () => {
  const wheel = await seedPerson("Drives A Lot");
  const passenger = await seedChild("First Of Many", parent.id, org);
  const first = await seedRide(org, event, await seedRequestFor({ requesterId: parent.id, passengerId: passenger, eventId: event }), wheel.account);
  // Rides anywhere count, so these are in another community.
  await pool.query("insert into memberships(organization_id,person_id,role,status,membership_source) values($1,$2,'member','active','e2e')", [otherOrg, wheel.id]);
  const elsewhere = await seedEvent(otherOrg, `Far Away ${runId}`);
  await pool.query("insert into driver_organization_settings(organization_id,driver_person_id,status) values($1,$2,'active')", [otherOrg, wheel.id]);
  for (let i = 0; i < 26; i++) {
    const asked = (await pool.query("insert into ride_requests(organization_id,event_id,requester_person_id,passenger_person_id,direction,created_via) values($1,$2,$3,$3,'to_event','user') returning id", [otherOrg, elsewhere, childElsewhere])).rows[0].id;
    await seedRide(otherOrg, elsewhere, asked, wheel.account);
  }
  const { rides } = await overview(wheel);
  expect(rides.map((r: { id: string; passengerNames: string[] }) => [r.id, r.passengerNames])).toEqual([[first, [name("First Of Many")]]]);
});

test("driver readiness follows the check an offer has to pass", async () => {
  expect((await overview(driver)).driver).toEqual({ ready: true, seatCapacity: 4 });
  // The address never comes from the request.
  const notReady = (await overview(parent, { "x-forwarded-host": "evil.example", "x-forwarded-proto": "http" })).driver;
  expect(notReady.ready).toBe(false);
  expect(new URL(notReady.setupUrl)).toMatchObject({ protocol: "https:", pathname: "/app/driver" });
  expect(notReady.setupUrl).not.toContain("evil.example");
  // An active profile isn't enough once the community asks for insurance.
  await pool.query("insert into organization_driver_requirements(organization_id,minimum_driver_age,insurance_mode) values($1,16,'required')", [org]);
  expect((await overview(driver)).driver.ready).toBe(false);
  await pool.query("delete from organization_driver_requirements where organization_id=$1", [org]);
});

// ---- rideRoute, called in this process ----

type Handler = ReturnType<typeof rideRoute>;
const call = (handler: Handler, token: string, method = "POST") =>
  handler(new Request(`${baseURL}/api/v1/dashboard`, { method, headers: inCommunity(token) }), { params: Promise.resolve({}) });
const throwing = (error: unknown) => rideRoute({ auth: "session", organization: true }, async () => { throw error; });
const reportsOf = async (message: string) => (await pool.query("select coalesce(sum(occurrence_count),0)::int as count from application_errors where message=$1", [message])).rows[0].count;

test("a ride route answers known errors in plain words and reports the rest without repeating them", async () => {
  const answers = await Promise.all(["Ride not found", "You cannot manage rides for that person", "Person is not authorized to update this ride"].map(async (message) => {
    const res = await call(throwing(new Error(message)), parent.token);
    return [res.status, await res.text()];
  }));
  expect(answers[0][0]).toBe(404);
  expect(answers[1]).toEqual(answers[0]);
  expect(answers[2]).toEqual(answers[0]);

  const known = await call(throwing(new Error("Verified pickup is required before marking this rider picked up")), parent.token);
  expect([known.status, await known.json()]).toEqual([403, { error: { code: "not_allowed", message: "This Pickup Needs to Be Checked First" } }]);

  // Not the run's ID: reports redact long runs of characters.
  const unknown = "Something new in the ride route tests";
  const forget = () => pool.query("delete from application_errors where message=$1", [unknown]);
  await forget();
  const res = await call(throwing(new Error(unknown)), parent.token);
  expect([res.status, await res.json()]).toEqual([500, { error: { code: "server_problem", message: "Something went wrong. Try again." } }]);
  expect(await reportsOf(unknown)).toBe(1);
  await forget();

  const own = await call(throwing(new V1Problem("bad_request", "Check what you entered and try again.")), parent.token);
  expect([own.status, (await own.json()).error.message]).toEqual([400, "Check what you entered and try again."]);
});

test("ride writes stop at 60 a minute for an account, and reads go on", async () => {
  test.skip(!process.env.REDIS_URL, "needs Redis");
  test.setTimeout(90_000);
  // The limit counts by clock minute. Start early in one so every call lands in it.
  const secondsLeft = 60 - (Date.now() / 1000) % 60;
  if (secondsLeft < 30) await new Promise((resolve) => setTimeout(resolve, (secondsLeft + 0.5) * 1000));
  const busy = await seedPerson("Busy");
  let runs = 0;
  const handler = rideRoute({ auth: "session", organization: true }, async () => { runs++; return { ok: true }; });
  for (let i = 0; i < 60; i++) expect((await call(handler, busy.token)).status).toBe(200);
  const refused = await call(handler, busy.token);
  expect(refused.status).toBe(429);
  expect((await refused.json()).error.code).toBe("too_many_requests");
  expect(Number(refused.headers.get("retry-after"))).toBeGreaterThan(0);
  expect(runs).toBe(60);
  expect((await call(handler, busy.token, "GET")).status).toBe(200);
  expect((await call(handler, parent.token)).status).toBe(200);
});

// ---- Asking for a ride and approving it ----

/** Made up, and unlike anything else seeded, so finding any of it in an answer means it was echoed. */
const ADDRESS = `7731 Quillfeather Hollow ${runId}`;
const NOTE = `Knock at the teal gate ${runId}`;

const NOT_FOUND = { error: { code: "not_found", message: "We Couldn't Find That. It May Have Changed." } };

async function send(person: Person, path: string, data: unknown, organizationId = org) {
  const res = await api.post(path, { headers: inCommunity(person.token, organizationId), data });
  const text = await res.text();
  expect(text).not.toContain(ADDRESS);
  expect(text).not.toContain(NOTE);
  return { status: res.status(), text, body: JSON.parse(text) };
}

const ask = (person: Person, data: Record<string, unknown>, organizationId = org) => send(person, "/api/v1/ride-requests", { direction: "to_event", ...data }, organizationId);
const approve = (person: Person, requestId: string, yes: boolean, organizationId = org) =>
  send(person, `/api/v1/ride-requests/${requestId}/approval`, { approve: yes }, organizationId);

/** A child of this parent who has consent to ride, needs approval to ask, and can sign in. */
async function seedStudent(who: string, guardian: Person): Promise<Person> {
  const id = await seedChild(who, guardian.id, org);
  await pool.query("update people set student_approval_required=true where id=$1", [id]);
  await pool.query("insert into guardian_consents(guardian_person_id,minor_person_id,consent_type) values($1,$2,'platform_minor_use')", [guardian.id, id]);
  const account = (await pool.query("insert into user_accounts(person_id,status,onboarding_completed_at) values($1,'active',now()) returning id", [id])).rows[0].id as string;
  return { account, id, token: (await seedAppSession(account)).token };
}

const requestsFor = async (passengerId: string) =>
  (await pool.query("select * from ride_requests where passenger_person_id=$1 order by created_at", [passengerId])).rows;
/** Everything an approval writes, so "nothing changed" can be checked. */
const approvalState = async (requestId: string) => (await pool.query(
  `select rr.status,rr.guardian_approval_status,rr.approved_by_person_id,rr.updated_at,
          (select count(*)::int from ride_status_events e where e.ride_request_id=rr.id) as events
     from ride_requests rr where rr.id=$1`,
  [requestId],
)).rows[0];

test("a parent asks for their child's ride and it's in the answer and the overview", async () => {
  const student = await seedStudent("Asked For", parent);
  const answer = await ask(parent, { passengerPersonId: student.id.toUpperCase(), eventId: event, seatsNeeded: 2, requestedPickupAt: "2027-01-02T17:30:00.000Z", pickupNote: NOTE, dropoffNote: NOTE });
  expect(answer.status).toBe(200);
  expect(dashboardResponse.parse(answer.body)).toEqual(answer.body);
  const [row] = await requestsFor(student.id);
  expect(row).toMatchObject({ organization_id: org, event_id: event, requester_person_id: parent.id, pickup_note: NOTE, created_via: "user" });
  const expected = { id: row.id, passengerPersonId: student.id, eventId: event, seatsNeeded: 2, status: "open", needsApproval: false, requestedPickupAt: "2027-01-02T17:30:00.000Z" };
  expect(answer.body.dashboard.requests.find((r: { id: string }) => r.id === row.id)).toMatchObject(expected);
  expect((await overview(parent)).requests.find((r: { id: string }) => r.id === row.id)).toMatchObject(expected);
});

test("a stranger asking for a child gets the same answer as for a made-up person", async () => {
  const student = await seedStudent("Not Theirs", parent);
  const real = await ask(neighbor, { passengerPersonId: student.id, eventId: event, pickupNote: NOTE });
  const madeUp = await ask(neighbor, { passengerPersonId: crypto.randomUUID(), eventId: event, pickupNote: NOTE });
  expect([real.status, real.body]).toEqual([404, NOT_FOUND]);
  expect(madeUp.status).toBe(404);
  expect(real.text).toBe(madeUp.text);
  expect(await requestsFor(student.id)).toHaveLength(0);
});

test("an event from another community, or one the family can't see, is refused like a made-up one", async () => {
  const student = await seedStudent("Events", parent);
  const elsewhere = await seedEvent(otherOrg, `Elsewhere ${runId}`);
  const madeUp = await ask(parent, { passengerPersonId: student.id, eventId: crypto.randomUUID() });
  for (const eventId of [elsewhere, groupEvent, privateEvent]) {
    const refused = await ask(parent, { passengerPersonId: student.id, eventId });
    expect([refused.status, refused.text]).toEqual([404, madeUp.text]);
  }
  expect(await requestsFor(student.id)).toHaveLength(0);
});

test("a ride request with anything unexpected in it is refused without repeating it", async () => {
  const student = await seedStudent("Bad Input", parent);
  const answer = await ask(parent, { passengerPersonId: student.id, pickupAddress: ADDRESS, pickupNote: NOTE, organizationId: org });
  expect([answer.status, answer.body.error.code]).toEqual([400, "bad_request"]);
  expect(await requestsFor(student.id)).toHaveLength(0);
});

test("a student's request waits for a parent, and approving it once or twice is fine", async () => {
  const student = await seedStudent("Waits", parent);
  const asked = await ask(student, { passengerPersonId: student.id, eventId: event });
  expect(asked.status).toBe(200);
  const [row] = await requestsFor(student.id);
  // The student sees it waiting and may not approve it.
  expect(asked.body.dashboard.requests.find((r: { id: string }) => r.id === row.id)).toMatchObject({ status: "pending_approval", needsApproval: false });
  const madeUp = await approve(student, crypto.randomUUID(), true);
  const self = await approve(student, row.id, true);
  const stranger = await approve(neighbor, row.id, true);
  expect([self.status, self.text]).toEqual([404, madeUp.text]);
  expect([stranger.status, stranger.text]).toEqual([404, madeUp.text]);
  expect((await overview(parent)).requests.find((r: { id: string }) => r.id === row.id)).toMatchObject({ status: "pending_approval", needsApproval: true });

  const yes = await approve(parent, row.id, true);
  expect(yes.status).toBe(200);
  expect(dashboardResponse.parse(yes.body)).toEqual(yes.body);
  expect(yes.body.dashboard.requests.find((r: { id: string }) => r.id === row.id)).toMatchObject({ status: "open", needsApproval: false });
  const after = await approvalState(row.id);
  expect(after).toMatchObject({ status: "open", guardian_approval_status: "approved", approved_by_person_id: parent.id });

  const again = await approve(parent, row.id, true);
  expect(again.status).toBe(200);
  expect(again.body).toEqual(yes.body);
  expect(await approvalState(row.id)).toEqual(after);

  // Changing their mind isn't a repeat.
  const reversed = await approve(parent, row.id, false);
  expect([reversed.status, reversed.text]).toEqual([404, madeUp.text]);
  expect(await approvalState(row.id)).toEqual(after);
});

test("declining a request cancels it, and declining again changes nothing", async () => {
  const student = await seedStudent("Declined", parent);
  await ask(student, { passengerPersonId: student.id, eventId: event });
  const [row] = await requestsFor(student.id);
  const no = await approve(parent, row.id, false);
  expect(no.status).toBe(200);
  expect(no.body.dashboard.requests.find((r: { id: string }) => r.id === row.id)).toMatchObject({ status: "cancelled", needsApproval: false });
  const after = await approvalState(row.id);
  expect((await approve(parent, row.id, false)).status).toBe(200);
  expect((await approve(parent, row.id, true)).status).toBe(404);
  expect(await approvalState(row.id)).toEqual(after);
});

test("a person in two communities can't use one's IDs under the other's header", async () => {
  const both = await seedPerson("Both");
  await pool.query("insert into memberships(organization_id,person_id,role,status,membership_source) values($1,$2,'member','active','e2e')", [otherOrg, both.id]);
  const student = await seedStudent("Two Communities", both);
  const asked = await ask(both, { passengerPersonId: student.id }, otherOrg);
  expect([asked.status, asked.body]).toEqual([404, NOT_FOUND]);
  expect(await requestsFor(student.id)).toHaveLength(0);

  await ask(student, { passengerPersonId: student.id, eventId: event });
  const [row] = await requestsFor(student.id);
  const before = await approvalState(row.id);
  const wrong = await approve(both, row.id, true, otherOrg);
  const madeUp = await approve(both, crypto.randomUUID(), true, otherOrg);
  expect([wrong.status, wrong.text]).toEqual([404, madeUp.text]);
  expect(await approvalState(row.id)).toEqual(before);
});

// The test server has no geocoding key, so these run the route in this process with a stand-in for Google.
test("an address is looked up and kept, and never sent back", async () => {
  const student = await seedStudent("Address", parent);
  const realFetch = globalThis.fetch;
  const realKey = process.env.GOOGLE_MAPS_SERVER_API_KEY;
  let lookup: unknown = { status: "OK", results: [{ formatted_address: `${ADDRESS}, Flower Mound, TX 75028, USA`, geometry: { location: { lat: 33.0146, lng: -97.0969 } } }] };
  globalThis.fetch = (async (input: Parameters<typeof fetch>[0], init?: RequestInit) =>
    String(input).startsWith("https://maps.googleapis.com/") ? Response.json(lookup) : realFetch(input, init)) as typeof fetch;
  process.env.GOOGLE_MAPS_SERVER_API_KEY = "not-a-real-key";
  const post = async () => {
    const data = { passengerPersonId: student.id, direction: "to_event", pickupAddress: ADDRESS, dropoffAddress: ADDRESS, pickupNote: NOTE, dropoffNote: NOTE };
    const res = await askForRide(new Request(`${baseURL}/api/v1/ride-requests`, { method: "POST", headers: inCommunity(parent.token), body: JSON.stringify(data) }), { params: Promise.resolve({}) });
    const text = await res.text();
    for (const secret of [ADDRESS, NOTE, "Quillfeather", "teal gate", "33.0146", "-97.0969"]) expect(text).not.toContain(secret);
    return { status: res.status, body: JSON.parse(text) };
  };
  try {
    const answer = await post();
    expect(answer.status).toBe(200);
    const [row] = await requestsFor(student.id);
    expect(row.pickup_location_id).not.toBeNull();
    expect(row.dropoff_location_id).not.toBeNull();
    expect(answer.body.dashboard.requests.find((r: { id: string }) => r.id === row.id)).toMatchObject({ pickupArea: "Flower Mound, TX", dropoffArea: "Flower Mound, TX" });

    lookup = { status: "ZERO_RESULTS", results: [] };
    expect(await post()).toEqual({ status: 400, body: { error: { code: "bad_request", message: "We Couldn't Find That Address" } } });
    expect(await requestsFor(student.id)).toHaveLength(1);
  } finally {
    globalThis.fetch = realFetch;
    if (realKey === undefined) delete process.env.GOOGLE_MAPS_SERVER_API_KEY;
    else process.env.GOOGLE_MAPS_SERVER_API_KEY = realKey;
  }
});

test("the 61st ride write in a minute is refused", async () => {
  test.skip(!process.env.REDIS_URL, "needs Redis");
  test.setTimeout(120_000);
  const secondsLeft = 60 - (Date.now() / 1000) % 60;
  if (secondsLeft < 40) await new Promise((resolve) => setTimeout(resolve, (secondsLeft + 0.5) * 1000));
  const busy = await seedPerson("Busy Asker");
  // Refused writes count too, and both routes share the count.
  for (let i = 0; i < 60; i++) expect((i % 2 ? await ask(busy, { passengerPersonId: crypto.randomUUID() }) : await approve(busy, crypto.randomUUID(), true)).status).toBe(404);
  const refused = await ask(busy, { passengerPersonId: busy.id });
  expect([refused.status, refused.body.error.code]).toEqual([429, "too_many_requests"]);
  expect(await requestsFor(busy.id)).toHaveLength(0);
});

// ---- Offering seats and accepting an offer ----

const SETUP_FIRST = { error: { code: "not_allowed", message: "Finish Your Driver Setup on the Website First" } };

const offer = (person: Person, requestId: string, data: Record<string, unknown> = {}, organizationId = org) =>
  send(person, `/api/v1/ride-requests/${requestId}/offers`, data, organizationId);
const accept = (person: Person, requestId: string, offerId: string, organizationId = org) =>
  send(person, `/api/v1/ride-requests/${requestId}/offers/${offerId}/accept`, undefined, organizationId);

async function clearToDrive(personId: string, organizationId = org) {
  await pool.query("insert into driver_profiles(person_id,default_capacity,status) values($1,4,'active') on conflict do nothing", [personId]);
  await pool.query("insert into driver_organization_settings(organization_id,driver_person_id,status) values($1,$2,'active')", [organizationId, personId]);
}

async function seedDriver(who: string) {
  const person = await seedPerson(who);
  await clearToDrive(person.id);
  return person;
}

/** An open request from this parent for a child of theirs that nothing else uses. */
async function seedOpenRequest(who: string, guardian: Person, seatsNeeded = 1) {
  const passengerId = await seedChild(who, guardian.id, org);
  const id = await seedRequestFor({ requesterId: guardian.id, passengerId, eventId: event });
  await pool.query("update ride_requests set seats_needed=$2 where id=$1", [id, seatsNeeded]);
  return id;
}

const offersFor = async (requestId: string) =>
  (await pool.query("select * from ride_offers where ride_request_id=$1 order by created_at", [requestId])).rows;
/** Everything an accept writes. The library sends its notifications once for each ride_matched event. */
const matchState = async (requestId: string) => (await pool.query(
  `select rr.status,
          (select count(*)::int from rides r where r.ride_request_id=rr.id) as rides,
          (select count(*)::int from ride_status_events e where e.ride_request_id=rr.id and e.event_type='ride_matched') as matched,
          (select json_agg(o.status order by o.created_at) from ride_offers o where o.ride_request_id=rr.id) as offers
     from ride_requests rr where rr.id=$1`,
  [requestId],
)).rows[0];

test("a cleared driver offers seats, the family sees it, and offering again changes the one offer", async () => {
  const helper = await seedDriver("Offers Seats");
  const asked = await seedOpenRequest("Gets Offer", parent);
  const answer = await offer(helper, asked.toUpperCase(), { seatsOffered: 3, note: `  ${NOTE}  `, proposedPickupAt: "2027-01-02T17:15:00.000Z" });
  expect(answer.status).toBe(200);
  expect(dashboardResponse.parse(answer.body)).toEqual(answer.body);
  const rows = await offersFor(asked);
  expect(rows).toHaveLength(1);
  expect(rows[0]).toMatchObject({ driver_person_id: helper.id, seats_offered: 3, note: NOTE, status: "offered", proposed_pickup_at: new Date("2027-01-02T17:15:00.000Z") });
  const seen = (await overview(parent)).requests.find((r: { id: string }) => r.id === asked);
  expect(seen.offers).toEqual([{ id: rows[0].id, driverName: name("Offers Seats"), status: "offered", seatsOffered: 3, proposedPickupAt: "2027-01-02T17:15:00.000Z" }]);

  // As on the website, another offer from the same driver updates the first one.
  expect((await offer(helper, asked)).status).toBe(200);
  expect(await offersFor(asked)).toEqual([expect.objectContaining({ id: rows[0].id, seats_offered: 1, status: "offered" })]);
});

test("a driver sees their own open offer on a request, and never another driver's", async () => {
  const first = await seedDriver("Offers First");
  const second = await seedDriver("Offers Second");
  const asked = await seedOpenRequest("Has Offers", parent);
  const seenBy = async (person: Person) => (await overview(person)).openRequests.find((r: { id: string }) => r.id === asked);
  const answer = await offer(first, asked, { seatsOffered: 3, note: NOTE });
  const [mine] = await offersFor(asked);
  expect(answer.body.dashboard.openRequests.find((r: { id: string }) => r.id === asked).myOffer).toEqual({ id: mine.id, seatsOffered: 3 });
  expect((await seenBy(second)).myOffer).toBeNull();
  await offer(second, asked, { seatsOffered: 2 });
  expect((await seenBy(first)).myOffer).toEqual({ id: mine.id, seatsOffered: 3 });
  expect((await seenBy(second)).myOffer).toMatchObject({ seatsOffered: 2 });
  // One that's over isn't theirs to show any more.
  await pool.query("update ride_offers set status='withdrawn' where id=$1", [mine.id]);
  expect((await seenBy(first)).myOffer).toBeNull();
});

test("a ride home, and one that isn't for an event, say when the pickup is", async () => {
  const wheel = await seedDriver("Drives Home");
  const student = await seedStudent("Rides Home", parent);
  for (const [eventId, direction, requestedPickupAt] of [[event, "from_event", "2027-01-02T21:30:00.000Z"], [undefined, "other", "2027-01-03T15:00:00.000Z"]] as const) {
    await ask(parent, { passengerPersonId: student.id, direction, requestedPickupAt, ...(eventId ? { eventId } : {}) });
    const asked = (await requestsFor(student.id)).at(-1).id;
    await offer(wheel, asked);
    const [{ id }] = await offersFor(asked);
    expect((await accept(parent, asked, id)).status).toBe(200);
    const made = (await pool.query("select id from rides where ride_request_id=$1", [asked])).rows[0].id;
    for (const person of [parent, wheel]) {
      const seen = (await overview(person)).rides.find((r: { id: string }) => r.id === made);
      expect(seen.scheduledPickupAt).toBe(requestedPickupAt);
      expect(seen.eventStartsAt).not.toBe(requestedPickupAt);
      expect(seen.eventStartsAt === null).toBe(eventId === undefined);
    }
  }
});

test("a driver who isn't cleared is told to finish setup, whatever ID they send", async () => {
  const asked = await seedOpenRequest("Not Cleared", parent);
  const none = await seedPerson("No Profile");
  const lapsed = await seedDriver("No Insurance");
  const refusals = [await offer(none, asked), await offer(none, crypto.randomUUID())];
  await pool.query("insert into organization_driver_requirements(organization_id,minimum_driver_age,insurance_mode) values($1,16,'required')", [org]);
  try {
    refusals.push(await offer(lapsed, asked));
  } finally {
    await pool.query("delete from organization_driver_requirements where organization_id=$1", [org]);
  }
  for (const refused of refusals) expect([refused.status, refused.body]).toEqual([403, SETUP_FIRST]);
  expect(await offersFor(asked)).toHaveLength(0);
});

test("a cleared driver can't offer on their own family's request, or with too few seats", async () => {
  const own = await seedDriver("Drives Own");
  const theirs = await seedOpenRequest("Own Child", own);
  const madeUp = await offer(own, crypto.randomUUID());
  expect([madeUp.status, madeUp.body]).toEqual([404, NOT_FOUND]);
  const refused = await offer(own, theirs);
  expect([refused.status, refused.text]).toEqual([404, madeUp.text]);
  expect(await offersFor(theirs)).toHaveLength(0);

  const big = await seedOpenRequest("Needs Three", parent, 3);
  const short = await offer(own, big, { seatsOffered: 2 });
  expect([short.status, short.body]).toEqual([400, { error: { code: "bad_request", message: "That's Not Enough Seats for This Request" } }]);
  expect(await offersFor(big)).toHaveLength(0);
});

test("an offer with anything unexpected in it is refused without repeating it", async () => {
  const helper = await seedDriver("Bad Offer");
  const asked = await seedOpenRequest("Bad Offer Child", parent);
  const bodies = [
    { seatsOffered: 0 }, { seatsOffered: 9 }, { seatsOffered: 1.5 }, { seatsOffered: "2" },
    { note: `${NOTE}${"x".repeat(501)}` }, { note: `${NOTE}\nsecond line` },
    { proposedPickupAt: "tomorrow" },
    { note: NOTE, routeAssistRecommendationId: crypto.randomUUID() },
  ];
  for (const body of bodies) {
    const answer = await offer(helper, asked, body);
    expect([answer.status, answer.body.error.code]).toEqual([400, "bad_request"]);
  }
  expect(await offersFor(asked)).toHaveLength(0);
});

test("a family accepts an offer, both sides get the ride, and accepting again changes nothing", async () => {
  const first = await seedDriver("Accepted Driver");
  const second = await seedDriver("Passed Over Driver");
  const asked = await seedOpenRequest("Accepts", parent);
  await offer(first, asked);
  await offer(second, asked);
  const [chosen, other] = await offersFor(asked);

  const yes = await accept(parent, asked, chosen.id.toUpperCase());
  expect(yes.status).toBe(200);
  expect(dashboardResponse.parse(yes.body)).toEqual(yes.body);
  expect(yes.body.dashboard.requests.find((r: { id: string }) => r.id === asked)).toMatchObject({ status: "matched", offers: [{ id: chosen.id, status: "accepted" }] });
  const after = await matchState(asked);
  expect(after).toEqual({ status: "matched", rides: 1, matched: 1, offers: ["accepted", "declined"] });
  const made = (await pool.query("select id from rides where ride_request_id=$1", [asked])).rows[0].id;
  expect(yes.body.dashboard.rides.find((r: { id: string }) => r.id === made)).toMatchObject({ role: "rider", driverName: name("Accepted Driver") });
  expect((await overview(first)).rides.find((r: { id: string }) => r.id === made)).toMatchObject({ role: "driver" });

  const again = await accept(parent, asked, chosen.id);
  expect(again.status).toBe(200);
  expect(again.body).toEqual(yes.body);
  // The offer that was passed over isn't one of the request's offers any more.
  const late = await accept(parent, asked, other.id);
  expect([late.status, late.body]).toEqual([404, NOT_FOUND]);
  expect(await matchState(asked)).toEqual(after);
});

test("two accepts at once make one ride, and both are answered", async () => {
  const helper = await seedDriver("Raced Driver");
  const asked = await seedOpenRequest("Raced", parent);
  await offer(helper, asked);
  const [row] = await offersFor(asked);
  // Hold the request's row so both calls get past the route's checks and wait in the library together.
  const lock = await pool.connect();
  let both;
  try {
    await lock.query("begin");
    await lock.query("select 1 from ride_requests where id=$1 for update", [asked]);
    both = Promise.all([accept(parent, asked, row.id), accept(parent, asked, row.id)]);
    await expect.poll(async () => (await pool.query(
      "select count(*)::int as count from pg_stat_activity where datname=current_database() and wait_event_type='Lock' and query like 'select * from ride_requests where id=$1 for update%'",
    )).rows[0].count, { timeout: 30_000 }).toBe(2);
  } finally {
    await lock.query("rollback");
    lock.release();
  }
  const answers = await both;
  expect(answers.map((answer) => answer.status)).toEqual([200, 200]);
  expect(answers[1].body).toEqual(answers[0].body);
  expect(await matchState(asked)).toEqual({ status: "matched", rides: 1, matched: 1, offers: ["accepted"] });
});

test("accepting a driver who has since stopped being cleared tells the family to choose another", async () => {
  const helper = await seedDriver("Lapsed Since");
  const asked = await seedOpenRequest("Lapsed Child", parent);
  await offer(helper, asked);
  const [row] = await offersFor(asked);
  const before = await matchState(asked);
  const refusal = { error: { code: "bad_request", message: "That Driver Can't Drive Right Now. Choose Another Offer." } };
  await pool.query("insert into organization_driver_requirements(organization_id,minimum_driver_age,insurance_mode) values($1,16,'required')", [org]);
  try {
    const lapsed = await accept(parent, asked, row.id);
    expect([lapsed.status, lapsed.body]).toEqual([400, refusal]);
  } finally {
    await pool.query("delete from organization_driver_requirements where organization_id=$1", [org]);
  }
  await pool.query("update driver_organization_settings set status='paused' where organization_id=$1 and driver_person_id=$2", [org, helper.id]);
  const off = await accept(parent, asked, row.id);
  expect([off.status, off.body]).toEqual([400, refusal]);
  expect(await matchState(asked)).toEqual(before);
});

test("only the family can accept, and only an offer on that request", async () => {
  const helper = await seedDriver("Offer Owner");
  const asked = await seedOpenRequest("Guarded", parent);
  const another = await seedOpenRequest("Guarded Sibling", parent);
  await offer(helper, asked);
  await offer(helper, another);
  const [row] = await offersFor(asked);
  const [sibling] = await offersFor(another);
  const before = await matchState(asked);

  const madeUp = await accept(parent, crypto.randomUUID(), crypto.randomUUID());
  expect([madeUp.status, madeUp.body]).toEqual([404, NOT_FOUND]);
  const refusals = [
    await accept(neighbor, asked, row.id),
    await accept(helper, asked, row.id),
    await accept(parent, asked, sibling.id),
    await accept(parent, asked, crypto.randomUUID()),
  ];
  for (const refused of refusals) expect([refused.status, refused.text]).toEqual([404, madeUp.text]);
  expect(await matchState(asked)).toEqual(before);
});

test("one community's request and offer IDs do nothing under the other's header", async () => {
  const driverInBoth = await seedDriver("Drives Both");
  const parentInBoth = await seedPerson("Accepts Both");
  for (const person of [driverInBoth, parentInBoth]) {
    await pool.query("insert into memberships(organization_id,person_id,role,status,membership_source) values($1,$2,'member','active','e2e')", [otherOrg, person.id]);
  }
  await clearToDrive(driverInBoth.id, otherOrg);
  const asked = await seedOpenRequest("Both Child", parentInBoth);

  const madeUp = await offer(driverInBoth, crypto.randomUUID(), {}, otherOrg);
  const wrongOffer = await offer(driverInBoth, asked, {}, otherOrg);
  expect([wrongOffer.status, wrongOffer.text]).toEqual([404, madeUp.text]);
  expect(await offersFor(asked)).toHaveLength(0);

  await offer(driverInBoth, asked);
  const [row] = await offersFor(asked);
  const before = await matchState(asked);
  const wrongAccept = await accept(parentInBoth, asked, row.id, otherOrg);
  expect([wrongAccept.status, wrongAccept.text]).toEqual([404, madeUp.text]);
  expect(await matchState(asked)).toEqual(before);
});

// ---- Ride day ----

const DRIVER_ONLY = { error: { code: "not_allowed", message: "Only the Driver Can Do That" } };
const WRONG_STEP = { error: { code: "bad_request", message: "This Ride Can't Change That Way Right Now" } };

const move = (person: Person, rideId: string, toStatus: string, more: Record<string, unknown> = {}, organizationId = org) =>
  send(person, `/api/v1/rides/${rideId}/status`, { toStatus, ...more }, organizationId);

async function setSeats(person: Person, rideId: string, data: Record<string, unknown>, organizationId = org) {
  const res = await api.put(`/api/v1/rides/${rideId}/seats`, { headers: inCommunity(person.token, organizationId), data });
  const text = await res.text();
  return { status: res.status(), text, body: JSON.parse(text) };
}

/** A confirmed ride for one new child of this parent, with a driver of its own and three seats. */
async function seedRideDay(who: string, guardian = parent) {
  const wheel = await seedPerson(`${who} Driver`);
  const request = await seedOpenRequest(`${who} Child`, guardian);
  const id = await seedRide(org, event, request, wheel.account);
  await pool.query("update rides set capacity_snapshot=3 where id=$1", [id]);
  return { id, request, driver: wheel };
}

/** Everything a status or seat change writes to the ride. */
const rideState = async (rideId: string) => (await pool.query(
  `select r.status,r.capacity_snapshot as seats,r.updated_at,
          (select count(*)::int from ride_status_events e where e.ride_id=r.id and e.event_type='ride_status_changed') as changes,
          (select count(*)::int from ride_status_events e where e.ride_id=r.id and e.event_type='ride_capacity_changed') as seat_changes
     from rides r where r.id=$1`,
  [rideId],
)).rows[0];

const rideIn = (dashboard: { rides: { id: string }[] }, rideId: string) => dashboard.rides.find((r) => r.id === rideId);

test("a driver takes a ride from On My Way to Complete, and the rider sees each step", async () => {
  const day = await seedRideDay("Whole Day");
  const steps = [["driver_en_route", ["arrived", "cancelled"]], ["arrived", ["picked_up", "cancelled", "no_show"]], ["picked_up", ["completed", "cancelled"]], ["completed", []]] as const;
  for (const [index, [toStatus, next]] of steps.entries()) {
    const answer = await move(day.driver, day.id.toUpperCase(), toStatus);
    expect(answer.status).toBe(200);
    expect(dashboardResponse.parse(answer.body)).toEqual(answer.body);
    expect(rideIn(answer.body.dashboard, day.id)).toMatchObject({ status: toStatus, role: "driver", nextStatuses: next });
    expect(rideIn(await overview(parent), day.id)).toMatchObject({ status: toStatus, role: "rider" });
    const after = await rideState(day.id);
    expect(after).toMatchObject({ status: toStatus, changes: index + 1 });

    const again = await move(day.driver, day.id, toStatus);
    expect([again.status, again.body]).toEqual([200, answer.body]);
    expect(await rideState(day.id)).toEqual(after);
  }
});

test("a rider can't press the driver's buttons, and no one can skip a step", async () => {
  const day = await seedRideDay("Buttons");
  const before = await rideState(day.id);
  for (const toStatus of ["driver_en_route", "arrived", "picked_up", "completed", "no_show"]) {
    const refused = await move(parent, day.id, toStatus, { reason: NOTE });
    expect([refused.status, refused.body]).toEqual([403, DRIVER_ONLY]);
  }
  for (const toStatus of ["arrived", "picked_up", "completed"]) {
    const refused = await move(day.driver, day.id, toStatus);
    expect([refused.status, refused.body]).toEqual([400, WRONG_STEP]);
  }
  for (const body of [{ toStatus: "confirmed" }, { toStatus: "driver_en_route", reason: `${NOTE}${"x".repeat(300)}` }, { toStatus: "driver_en_route", actorPersonId: day.driver.id }]) {
    const refused = await send(day.driver, `/api/v1/rides/${day.id}/status`, body);
    expect([refused.status, refused.body.error.message]).toEqual([400, "Check what you entered and try again."]);
  }
  expect(await rideState(day.id)).toEqual(before);
});

test("a family sharing a carpool can't cancel it for everyone", async () => {
  const day = await seedRideDay("Shared");
  await seatInRide(day.id, await seedOpenRequest("Shares A Seat", neighbor));
  const before = await rideState(day.id);
  const refused = await move(neighbor, day.id, "cancelled");
  expect([refused.status, refused.body]).toEqual([404, NOT_FOUND]);
  // And the driver can't end it as a no show for everyone.
  const noShow = await move(day.driver, day.id, "no_show");
  expect([noShow.status, noShow.body.error.message]).toEqual([400, "This Carpool Has More Than One Rider, So It Can't End as a No Show"]);
  expect(await rideState(day.id)).toEqual(before);
});

test("a pickup that needs checking can't be marked picked up before it is", async () => {
  const day = await seedRideDay("Checked");
  await pool.query("update guardian_relationships set require_verified_pickup=true where minor_person_id=(select passenger_person_id from ride_requests where id=$1)", [day.request]);
  await move(day.driver, day.id, "driver_en_route");
  const here = await move(day.driver, day.id, "arrived");
  expect(rideIn(here.body.dashboard, day.id)).toMatchObject({ pickupVerificationRequired: true });
  const before = await rideState(day.id);
  const refused = await move(day.driver, day.id, "picked_up");
  expect([refused.status, refused.body]).toEqual([403, { error: { code: "not_allowed", message: "This Pickup Needs to Be Checked First" } }]);
  expect(await rideState(day.id)).toEqual(before);

  await pool.query(
    `insert into ride_pickup_handshakes(ride_id,organization_id,driver_person_id,passenger_person_id,initiated_by_person_id,token_hash,fallback_code_hash,phrase_color,phrase_word,phrase_icon,status,verified_at,expires_at)
     select $1,organization_id,$2,passenger_person_id,$2,$3,'x','teal','kite','star','verified',now(),now()+interval '1 hour' from ride_requests where id=$4`,
    [day.id, day.driver.id, `e2e-${crypto.randomUUID()}`, day.request],
  );
  expect((await move(day.driver, day.id, "picked_up")).status).toBe(200);
});

/**
 * Fires the same status twice in this process, with the ride's row held until both
 * calls have passed the route's checks and wait in the library. Notifications go to
 * the job table here, so they can be counted and none is sent.
 */
async function raceStatus(person: Person, rideId: string, toStatus: string) {
  const realDelivery = process.env.NOTIFICATION_DELIVERY;
  process.env.NOTIFICATION_DELIVERY = "queue";
  const tap = async () => {
    const res = await setStatus(new Request(`${baseURL}/api/v1/rides/${rideId}/status`, { method: "POST", headers: inCommunity(person.token), body: JSON.stringify({ toStatus }) }), { params: Promise.resolve({ id: rideId }) });
    return { status: res.status, body: await res.json() };
  };
  const lock = await pool.connect();
  try {
    let both;
    try {
      await lock.query("begin");
      await lock.query("select 1 from rides where id=$1 for update", [rideId]);
      both = Promise.all([tap(), tap()]);
      await expect.poll(async () => (await pool.query(
        "select count(*)::int as count from pg_stat_activity where datname=current_database() and wait_event_type='Lock' and query like 'select r.*,rr.requester_person_id%for update'",
      )).rows[0].count, { timeout: 30_000 }).toBe(2);
    } finally {
      await lock.query("rollback");
      lock.release();
    }
    return await both;
  } finally {
    if (realDelivery === undefined) delete process.env.NOTIFICATION_DELIVERY;
    else process.env.NOTIFICATION_DELIVERY = realDelivery;
  }
}

/** Takes the notifications waiting for these people out of the job table. */
const takeAlerts = async (personIds: string[]) =>
  (await pool.query("delete from background_jobs where kind='notification.deliver' and payload->>'personId'=any($1::text[]) returning payload->>'personId' as person,payload->>'body' as body", [personIds])).rows;

test("two taps on On My Way change the ride once, alert once, and are both answered", async () => {
  const family = await seedPerson("Raced Family");
  const day = await seedRideDay("Raced Day", family);
  const answers = await raceStatus(day.driver, day.id, "driver_en_route");
  expect(answers.map((answer) => answer.status)).toEqual([200, 200]);
  for (const answer of answers) expect(rideIn(answer.body.dashboard, day.id)).toMatchObject({ status: "driver_en_route" });
  expect(await rideState(day.id)).toMatchObject({ status: "driver_en_route", changes: 1 });
  expect(await takeAlerts([family.id, day.driver.id])).toEqual([{ person: family.id, body: "Your driver is on the way." }]);
});

test("offering a ride and accepting it put each alert in the job table once", async () => {
  const family = await seedPerson("Alerted Family");
  const helper = await seedDriver("Alerted Driver");
  const asked = await seedOpenRequest("Alerted Request", family);
  const realDelivery = process.env.NOTIFICATION_DELIVERY;
  process.env.NOTIFICATION_DELIVERY = "queue";
  try {
    const made = await createRideOffer({ rideRequestId: asked, driverPersonId: helper.id });
    expect(await takeAlerts([family.id, helper.id])).toEqual([{ person: family.id, body: "A driver has offered to help with your BandWagon ride request." }]);
    await acceptRideOffer({ rideRequestId: asked, offerId: made.id, actorPersonId: family.id });
    const alerts = await takeAlerts([family.id, helper.id]);
    expect(Object.fromEntries(alerts.map((alert) => [alert.person, alert.body]))).toEqual({ [family.id]: "Your BandWagon ride is confirmed.", [helper.id]: "Your BandWagon ride offer was accepted." });
    expect(alerts).toHaveLength(2);
    await expect(acceptRideOffer({ rideRequestId: asked, offerId: made.id, actorPersonId: family.id })).rejects.toThrow("Ride request is no longer open");
    expect(await takeAlerts([family.id, helper.id])).toEqual([]);
  } finally {
    if (realDelivery === undefined) delete process.env.NOTIFICATION_DELIVERY;
    else process.env.NOTIFICATION_DELIVERY = realDelivery;
  }
});

test("a family cancels a ride once, however often they tap", async () => {
  const family = await seedPerson("Cancelling Family");
  const day = await seedRideDay("Cancelled Once", family);
  const yes = await move(family, day.id, "cancelled", { reason: NOTE });
  expect(yes.status).toBe(200);
  expect((await pool.query("select cancellation_reason from rides where id=$1", [day.id])).rows[0].cancellation_reason).toBe(NOTE);
  const after = await rideState(day.id);
  expect(after).toMatchObject({ status: "cancelled", changes: 1 });
  // A cancelled ride leaves the family's overview, and the same tap again is still not an error.
  expect(rideIn(yes.body.dashboard, day.id)).toBeUndefined();
  const again = await move(family, day.id, "cancelled", { reason: NOTE });
  expect([again.status, again.body]).toEqual([200, yes.body]);
  expect((await move(neighbor, day.id, "cancelled")).body).toEqual(NOT_FOUND);
  expect((await move(family, day.id, "driver_en_route")).body).toEqual(NOT_FOUND);
  expect(await rideState(day.id)).toEqual(after);

  const raced = await seedRideDay("Cancelled Together", family);
  expect((await raceStatus(family, raced.id, "cancelled")).map((answer) => answer.status)).toEqual([200, 200]);
  expect(await rideState(raced.id)).toMatchObject({ status: "cancelled", changes: 1 });
  expect((await takeAlerts([family.id, raced.driver.id])).map((alert) => alert.person).sort()).toEqual([family.id, raced.driver.id].sort());
});

test("a driver changes the seats, and the same number again changes nothing", async () => {
  const day = await seedRideDay("Seats");
  const answer = await setSeats(day.driver, day.id.toUpperCase(), { seats: 5 });
  expect(answer.status).toBe(200);
  expect(dashboardResponse.parse(answer.body)).toEqual(answer.body);
  expect(rideIn(answer.body.dashboard, day.id)).toMatchObject({ remainingSeats: 4 });
  const after = await rideState(day.id);
  expect(after).toMatchObject({ seats: 5, seat_changes: 1 });
  const again = await setSeats(day.driver, day.id, { seats: 5 });
  expect([again.status, again.body]).toEqual([200, answer.body]);
  // What the overview says the total is, sent back, is the number the ride already has.
  const driven = (await overview(day.driver)).rides.find((r: { id: string }) => r.id === day.id);
  expect(driven.seatsTotal).toBe(5);
  const unchanged = await setSeats(day.driver, day.id, { seats: driven.seatsTotal });
  expect([unchanged.status, unchanged.body]).toEqual([200, answer.body]);
  expect(await rideState(day.id)).toEqual(after);
  expect((await overview(parent)).rides.find((r: { id: string }) => r.id === day.id)).toMatchObject({ role: "rider", seatsTotal: null });

  const rider = await setSeats(parent, day.id, { seats: 2 });
  expect([rider.status, rider.body]).toEqual([403, DRIVER_ONLY]);
  for (const seats of [0, 13]) {
    const refused = await setSeats(day.driver, day.id, { seats });
    expect([refused.status, refused.body.error.message]).toEqual([400, "Choose Between 1 and 12 Seats"]);
  }
  for (const body of [{ seats: "2" }, { seats: 2.5 }, { seats: 13, rideId: day.id }, { seats: 2, rideId: day.id }]) {
    const refused = await setSeats(day.driver, day.id, body);
    expect([refused.status, refused.body.error.message]).toEqual([400, "Check what you entered and try again."]);
  }
  expect(await rideState(day.id)).toEqual(after);

  await seatInRide(day.id, await seedOpenRequest("Second Seat", neighbor));
  await pool.query("update rides set seats_reserved=2 where id=$1", [day.id]);
  const taken = await setSeats(day.driver, day.id, { seats: 1 });
  expect([taken.status, taken.body.error.message]).toEqual([400, "Those Seats Are Already Taken or Offered"]);
  await move(day.driver, day.id, "driver_en_route");
  const late = await setSeats(day.driver, day.id, { seats: 4 });
  expect([late.status, late.body.error.message]).toEqual([400, "Seats Can Only Change Before the Driver Leaves"]);
  expect(await rideState(day.id)).toMatchObject({ seats: 5, seat_changes: 1 });
});

/**
 * Runs a route in this process and lets `change` finish just before the route asks
 * the database whether the change was already made, which is after it read the overview.
 */
async function withChangeBeforeCheck<T>(check: string, change: () => Promise<unknown>, run: () => Promise<T>): Promise<T> {
  const db = getDb()!;
  const realQuery = db.query;
  let changes = 0;
  db.query = (async (...args: unknown[]) => {
    if (changes === 0 && typeof args[0] === "string" && args[0].startsWith(check)) {
      changes++;
      await change();
    }
    return (realQuery as (...all: unknown[]) => unknown).apply(db, args);
  }) as typeof db.query;
  try {
    const result = await run();
    expect(changes).toBe(1);
    return result;
  } finally {
    db.query = realQuery;
  }
}

test("a ride with more seats than an offer takes keeps them when its total is sent back", async () => {
  const day = await seedRideDay("Ten Seats");
  // As the website's own seat control can.
  await pool.query("update rides set capacity_snapshot=10 where id=$1", [day.id]);
  const before = await rideState(day.id);
  const seen = await overview(day.driver);
  const { seatsTotal } = seen.rides.find((r: { id: string }) => r.id === day.id);
  expect(seatsTotal).toBe(10);
  expect((await setSeats(day.driver, day.id, { seats: seatsTotal })).status).toBe(200);
  expect(await rideState(day.id)).toEqual(before);
  const most = await setSeats(day.driver, day.id, { seats: 12 });
  expect(most.status).toBe(200);
  expect(rideIn(most.body.dashboard, day.id)).toMatchObject({ seatsTotal: 12 });
  expect(await rideState(day.id)).toMatchObject({ seats: 12, seat_changes: 1 });
});

test("a second cancel that overlaps the first answers with the ride gone, not as it was", async () => {
  const family = await seedPerson("Overlapping Family");
  const day = await seedRideDay("Overlapping Cancel", family);
  let first: Awaited<ReturnType<typeof move>> | undefined;
  const second = await withChangeBeforeCheck("select r.driver_person_id,rr.passenger_person_id from rides r", async () => { first = await move(family, day.id, "cancelled"); }, async () => {
    const res = await setStatus(new Request(`${baseURL}/api/v1/rides/${day.id}/status`, { method: "POST", headers: inCommunity(family.token), body: JSON.stringify({ toStatus: "cancelled" }) }), { params: Promise.resolve({ id: day.id }) });
    return { status: res.status, body: await res.json() };
  });
  expect(first!.status).toBe(200);
  expect(second.status).toBe(200);
  expect(rideIn(second.body.dashboard, day.id)).toBeUndefined();
  expect(second.body).toEqual(first!.body);
  expect(await rideState(day.id)).toMatchObject({ status: "cancelled", changes: 1 });
});

test("a second seat change that overlaps the first answers with the new number", async () => {
  const day = await seedRideDay("Overlapping Seats");
  const second = await withChangeBeforeCheck("select 1 from rides where id=$1 and capacity_snapshot", async () => { expect((await setSeats(day.driver, day.id, { seats: 6 })).status).toBe(200); }, async () => {
    const res = await putSeats(new Request(`${baseURL}/api/v1/rides/${day.id}/seats`, { method: "PUT", headers: inCommunity(day.driver.token), body: JSON.stringify({ seats: 6 }) }), { params: Promise.resolve({ id: day.id }) });
    return { status: res.status, body: await res.json() };
  });
  expect(second.status).toBe(200);
  expect(rideIn(second.body.dashboard, day.id)).toMatchObject({ remainingSeats: 5 });
  expect(await rideState(day.id)).toMatchObject({ seats: 6, seat_changes: 1 });
});

test("a driver ends a ride with one rider as a no show, and doing it again changes nothing", async () => {
  const day = await seedRideDay("No Show");
  const answer = await move(day.driver, day.id, "no_show", { reason: NOTE });
  expect(answer.status).toBe(200);
  expect(dashboardResponse.parse(answer.body)).toEqual(answer.body);
  expect(rideIn(answer.body.dashboard, day.id)).toMatchObject({ status: "no_show", nextStatuses: [] });
  expect((await pool.query("select no_show_reason,no_show_reported_by_person_id from rides where id=$1", [day.id])).rows[0]).toEqual({ no_show_reason: NOTE, no_show_reported_by_person_id: day.driver.id });
  const after = await rideState(day.id);
  expect(after).toMatchObject({ status: "no_show", changes: 1 });

  const again = await move(day.driver, day.id, "no_show", { reason: NOTE });
  expect([again.status, again.body]).toEqual([200, answer.body]);
  expect(await rideState(day.id)).toEqual(after);
});

// ---- The one answer that holds an exact address ----

async function view(person: Person, locationId: string, data: Record<string, unknown> = {}, organizationId = org) {
  const res = await api.post(`/api/v1/locations/${locationId}/view`, { headers: inCommunity(person.token, organizationId), data });
  expect(res.headers()["cache-control"]).toBe("no-store, private");
  expect(res.headers()["x-robots-tag"]).toBe("noindex, nofollow");
  const text = await res.text();
  if (res.status() !== 200) for (const secret of [ADDRESS, SECRET, "33.0146", "-97.0969"]) expect(text).not.toContain(secret);
  return { status: res.status(), text, body: JSON.parse(text), retryAfter: Number(res.headers()["retry-after"]) };
}

const viewsOf = async (locationId: string) =>
  (await pool.query("select ride_id,actor_person_id,access_type,granted,metadata from location_access_events where private_location_id=$1 order by id", [locationId])).rows;

/** A ride with a pickup place that has coordinates, and a drop-off place that has none. */
async function seedPlaces(who: string) {
  const day = await seedRideDay(who);
  const place = async (label: string, latitude: string | null, longitude: string | null) => (await pool.query(
    `insert into private_locations(organization_id,owner_person_id,label,address_ciphertext,latitude_ciphertext,longitude_ciphertext,generalized_area) values($1,$2,$3,$4,$5,$6,'Flower Mound, TX') returning id`,
    [org, parent.id, label, encryptSensitive(`${label} ${ADDRESS}`), latitude && encryptSensitive(latitude), longitude && encryptSensitive(longitude)],
  )).rows[0].id as string;
  const pickup = await place("Pickup", "33.0146", "-97.0969");
  const dropoff = await place("Drop-off", null, null);
  await pool.query("update ride_requests set pickup_location_id=$2,dropoff_location_id=$3 where id=$1", [day.request, pickup, dropoff]);
  return { ...day, pickup, dropoff };
}

test("the driver sees the exact address, with only the listed fields, and each view is recorded", async () => {
  const day = await seedPlaces("Viewed");
  const seen = await view(day.driver, day.pickup.toUpperCase(), { rideId: day.id.toUpperCase() });
  expect(seen.status).toBe(200);
  expect(locationViewResponse.parse(seen.body)).toEqual(seen.body);
  expect(seen.body).toEqual({ location: { label: "Pickup", address: `Pickup ${ADDRESS}` } });
  // The place has coordinates stored. The website's page doesn't show them, so they aren't sent.
  const stored = (await pool.query("select latitude_ciphertext,longitude_ciphertext from private_locations where id=$1", [day.pickup])).rows[0];
  expect([decryptSensitive(stored.latitude_ciphertext), decryptSensitive(stored.longitude_ciphertext)]).toEqual(["33.0146", "-97.0969"]);
  for (const number of ["33.0146", "97.0969"]) expect(seen.text).not.toContain(number);
  expect(await viewsOf(day.pickup)).toEqual([{ ride_id: day.id, actor_person_id: day.driver.id, access_type: "exact_address", granted: true, metadata: { reason: "matched_driver" } }]);

  const other = await view(day.driver, day.dropoff, { rideId: day.id });
  expect([other.status, other.body]).toEqual([200, { location: { label: "Drop-off", address: `Drop-off ${ADDRESS}` } }]);
  // It's the family's own place, so they don't have to say which ride it's for.
  expect((await view(parent, day.pickup)).status).toBe(200);
  expect(await viewsOf(day.pickup)).toHaveLength(2);
  // The overview still has only the general area and the IDs.
  for (const person of [parent, day.driver]) expect((await overview(person)).text).not.toContain(ADDRESS);
});

test("someone with no tie to the ride gets the answer for a made-up place, and nothing is recorded", async () => {
  const day = await seedPlaces("Not Viewed");
  const another = await seedPlaces("Another Ride");
  await seatInRide(day.id, await seedOpenRequest("Rides Along", neighbor));
  const madeUp = await view(neighbor, crypto.randomUUID(), { rideId: day.id });
  expect([madeUp.status, madeUp.body]).toEqual([404, NOT_FOUND]);
  const refusals = [
    await view(groupMember, day.pickup, { rideId: day.id }),
    await view(groupMember, day.pickup),
    // In the same carpool, but it's another family's place.
    await view(neighbor, day.pickup, { rideId: day.id }),
    await view(another.driver, day.pickup, { rideId: another.id }),
    await view(day.driver, day.pickup, { rideId: another.id }),
    await view(day.driver, day.pickup, { rideId: crypto.randomUUID() }),
  ];
  for (const refused of refusals) expect([refused.status, refused.text]).toEqual([404, madeUp.text]);
  for (const body of [{ rideId: "x" }, { rideId: day.id, actorPersonId: day.driver.id }]) expect((await view(day.driver, day.pickup, body)).status).toBe(400);
  expect(await viewsOf(day.pickup)).toEqual([]);
});

/** How many views this account has used up in this clock hour. */
async function viewsCounted(person: Person) {
  const redis = getRedis()!;
  if (redis.status === "wait") await redis.connect();
  const [key] = await redis.keys(`v1:rl:location-view:${person.account}:*`);
  return key ? Number(await redis.get(key)) : 0;
}

for (const [how, steps] of [["is complete", ["driver_en_route", "arrived", "picked_up", "completed"]], ["is cancelled", ["cancelled"]], ["ends as a no show", ["no_show"]]] as const) {
  test(`a driver can see the addresses until the ride ${how}, and not after`, async () => {
    const day = await seedPlaces(`Ride ${how}`);
    const places = async () => {
      const seen = rideIn(await overview(day.driver), day.id) as { pickupLocationId?: string | null; dropoffLocationId?: string | null } | undefined;
      return [seen?.pickupLocationId ?? null, seen?.dropoffLocationId ?? null];
    };
    for (const toStatus of steps) {
      expect(await places()).toEqual([day.pickup, day.dropoff]);
      expect((await view(day.driver, day.pickup, { rideId: day.id })).status).toBe(200);
      expect((await move(day.driver, day.id, toStatus)).status).toBe(200);
    }
    const recorded = await viewsOf(day.pickup);
    expect(recorded).toHaveLength(steps.length);
    const counted = await viewsCounted(day.driver);
    expect(await places()).toEqual([null, null]);
    const madeUp = await view(day.driver, crypto.randomUUID(), { rideId: day.id });
    for (const [place, data] of [[day.pickup, { rideId: day.id }], [day.pickup, {}], [day.dropoff, { rideId: day.id }]] as const) {
      const late = await view(day.driver, place, data);
      expect([late.status, late.text]).toEqual([404, madeUp.text]);
    }
    expect(await viewsOf(day.pickup)).toEqual(recorded);
    expect(await viewsOf(day.dropoff)).toEqual([]);
    expect(await viewsCounted(day.driver)).toBe(counted);
  });
}

test("a person on the ride whom the library doesn't let see the address is told so, and the try is recorded", async () => {
  const day = await seedPlaces("Kept Private");
  const words = { error: { code: "not_allowed", message: "The Exact Address Isn't Available to You Yet" } };
  // As on the website, the driver has to say which ride it's for.
  const noRide = await view(day.driver, day.pickup);
  expect([noRide.status, noRide.body]).toEqual([403, words]);
  await pool.query("update private_locations set reveal_policy='never' where id=$1", [day.pickup]);
  const never = await view(day.driver, day.pickup, { rideId: day.id });
  expect([never.status, never.body]).toEqual([403, words]);
  expect((await viewsOf(day.pickup)).map((row) => [row.granted, row.metadata.reason])).toEqual([[false, "ride_required"], [false, "policy_never"]]);
});

test("a stored address that can't be opened is reported without anything from it", async () => {
  // Seeded with plain text where the encrypted address belongs.
  const answer = await view(driver, rideLocation, { rideId: ride });
  expect([answer.status, answer.body]).toEqual([500, { error: { code: "server_problem", message: "Something went wrong. Try again." } }]);
  const reports = (await pool.query("delete from application_errors where route_path='/api/v1/locations/[id]/view' returning *")).rows;
  expect(reports).toHaveLength(1);
  for (const secret of [SECRET, rideLocation, ride, driver.id]) expect(JSON.stringify(reports)).not.toContain(secret);
});

test("the 31st location view in an hour is refused, and other people's go on", async () => {
  test.skip(!process.env.REDIS_URL, "needs Redis");
  test.setTimeout(150_000);
  // The limit counts by clock hour. Don't start in the last minute of one.
  const secondsLeft = 3600 - (Date.now() / 1000) % 3600;
  if (secondsLeft < 60) await new Promise((resolve) => setTimeout(resolve, (secondsLeft + 0.5) * 1000));
  const day = await seedPlaces("Viewed Often");
  for (let i = 0; i < 30; i++) expect((await view(day.driver, day.pickup, { rideId: day.id })).status).toBe(200);
  const refused = await view(day.driver, day.pickup, { rideId: day.id });
  expect([refused.status, refused.body.error.code]).toEqual([429, "too_many_requests"]);
  expect(refused.retryAfter).toBeGreaterThan(0);
  expect(await viewsOf(day.pickup)).toHaveLength(30);
  // Its own count: the driver's other buttons still work.
  expect((await move(day.driver, day.id, "driver_en_route")).status).toBe(200);
  expect((await view(parent, day.pickup)).status).toBe(200);
});

test("a stranger, and the other community's header, get the same answer for a real ride as for a made-up one", async () => {
  const both = await seedPerson("Rides Both");
  await pool.query("insert into memberships(organization_id,person_id,role,status,membership_source) values($1,$2,'member','active','e2e')", [otherOrg, both.id]);
  const theirs = await seedOpenRequest("Rides Both Child", parent);
  const mine = await seedRide(org, event, theirs, both.account);
  await pool.query("update ride_requests set pickup_location_id=$2 where id=$1", [theirs, rideLocation]);
  const before = await rideState(mine);
  const viewsBefore = await viewsOf(rideLocation);
  for (const [person, organizationId] of [[neighbor, org], [both, otherOrg]] as const) {
    const madeUp = await move(person, crypto.randomUUID(), "driver_en_route", {}, organizationId);
    expect([madeUp.status, madeUp.body]).toEqual([404, NOT_FOUND]);
    const refusals = [
      // A step the ride could take, one it couldn't, and one a rider could.
      ...await Promise.all(["driver_en_route", "completed", "cancelled"].map((toStatus) => move(person, mine, toStatus, {}, organizationId))),
      await move(person, "not-an-id", "cancelled", {}, organizationId),
      await setSeats(person, mine, { seats: 2 }, organizationId),
      await setSeats(person, crypto.randomUUID(), { seats: 2 }, organizationId),
      await view(person, rideLocation, { rideId: mine }, organizationId),
    ];
    for (const refused of refusals) expect([refused.status, refused.text]).toEqual([404, madeUp.text]);
  }
  expect(await rideState(mine)).toEqual(before);
  expect(await viewsOf(rideLocation)).toEqual(viewsBefore);
  // Under the right header the same person is the driver.
  expect((await move(both, mine, "driver_en_route")).status).toBe(200);
});

test("a ride, a carpool, a place in line and an open request say whether their event is all day, or that there is none", async () => {
  // An all-day event is stored as midnight UTC, so the app must not read it as a time.
  const allDay = await seedEvent(org, `Tournament ${runId}`);
  await pool.query("update events set all_day=true,starts_at=date_trunc('day',now(),'UTC')+interval '2 days' where id=$1", [allDay]);
  const wheel = await seedDriver("Drives All Day");
  // Ahead of now, or the carpool leaves the list once the time has passed.
  const setTime = new Date(Date.now() + 3 * 24 * 60 * 60 * 1000).toISOString();
  for (const [who, eventId, expected] of [["All Day", allDay, true], ["Timed", event, false], ["No Event", null, false]] as const) {
    const start: string | null = eventId === null ? null : (await pool.query("select starts_at from events where id=$1", [eventId])).rows[0].starts_at.toISOString();
    const made = await seedRide(org, eventId, await seedRequestFor({ requesterId: neighbor.id, passengerId: await seedChild(`${who} Rider`, neighbor.id, org), eventId }), wheel.account);
    const asked = await seedRequestFor({ requesterId: neighbor.id, passengerId: await seedChild(`${who} Asker`, neighbor.id, org), eventId });
    await pool.query("update rides set capacity_snapshot=1 where id=$1", [made]);
    const waiter = await seedStudent(`${who} Waiter`, parent);
    expect((await send(parent, `/api/v1/rides/${made}/waitlist`, { passengerPersonId: waiter.id })).status).toBe(200);

    const driving = await overview(wheel);
    expect(driving.rides.find((r: { id: string }) => r.id === made)).toMatchObject({ eventStartsAt: start, eventAllDay: expected });
    expect(driving.openRequests.find((r: { id: string }) => r.id === asked)).toMatchObject({ eventStartsAt: start, eventAllDay: expected });

    const lists = async () => {
      const seen = await overview(parent);
      return [seen.carpools.find((c: { rideId: string }) => c.rideId === made), seen.waitlists.find((w: { rideId: string }) => w.rideId === made)];
    };
    // Nobody set a time: only a timed event's start stands in.
    for (const row of await lists()) expect(row).toMatchObject({ eventStartsAt: start, eventAllDay: expected, departureAt: expected ? null : start });
    await pool.query("update rides set scheduled_pickup_at=$2 where id=$1", [made, setTime]);
    for (const row of await lists()) expect(row).toMatchObject({ eventStartsAt: start, eventAllDay: expected, departureAt: setTime });
  }
});

test("a request says when its event is, if the person may see the event", async () => {
  const soon = (days: number) => new Date(Math.ceil(Date.now() / 86_400_000 + days) * 86_400_000);
  // Read once, so a run that crosses midnight asserts what it seeded. The timed one is at 17:30.
  const timedStart = new Date(soon(2).getTime() + 17.5 * 3_600_000);
  const allDayStart = soon(3);
  const timed = await seedEvent(org, `Scrimmage ${runId}`);
  const allDay = await seedEvent(org, `Field Day ${runId}`);
  await pool.query("update events set starts_at=$2 where id=$1", [timed, timedStart]);
  await pool.query("update events set starts_at=$2,all_day=true where id=$1", [allDay, allDayStart]);
  const family = await seedPerson("Asking Family");
  const cases = [
    ["Timed", timed, timedStart.toISOString(), false],
    ["All Day", allDay, allDayStart.toISOString(), true],
    ["No Event", null, null, false],
    ["Private Event", privateEvent, null, false],
  ] as const;
  for (const [who, eventId, eventStartsAt, eventAllDay] of cases) {
    const id = await seedRequestFor({ requesterId: family.id, passengerId: await seedChild(`${who} Asked`, family.id, org), eventId });
    expect((await overview(family)).requests.find((r: { id: string }) => r.id === id)).toMatchObject({ eventStartsAt, eventAllDay });
  }
});
