import crypto from "node:crypto";
import { test, expect, request, type APIRequestContext } from "@playwright/test";
import { POST as askForRide } from "../src/app/api/v1/ride-requests/route";
import { V1Problem } from "../src/lib/api-v1/policy";
import { rideRoute } from "../src/lib/api-v1/ride-route";
import { dashboardResponse } from "../src/lib/api-v1/schemas";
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
  expect(mine.people).toEqual([{ id: parent.id, displayName: name("Parent"), isSelf: true }, { id: child, displayName: name("Child"), isSelf: false }]);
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
  for (const person of [parent, groupMember]) {
    const { text, events } = await overview(person);
    expect(ids(events)).toEqual([event]);
    for (const hidden of [groupEvent, privateEvent, "Group Practice", "Private Meeting", ...requests, shared]) expect(text).not.toContain(hidden);
  }
  // The website still has them, which is what makes the check above mean something.
  await pool.query("update events set visibility='organization' where id=any($1::uuid[])", [[groupEvent, privateEvent]]);
  const open = await overview(parent);
  expect(ids(open.events).sort()).toEqual([event, groupEvent, privateEvent].sort());
  expect(ids(open.openRequests).sort()).toEqual(requests.sort());
  expect(open.carpools.map((c: { rideId: string }) => c.rideId)).toContain(shared);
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

test("driver readiness follows the check an offer has to pass", async () => {
  expect((await overview(driver)).driver).toEqual({ ready: true });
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
