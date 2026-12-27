import crypto from "node:crypto";
import { test, expect, request, type APIRequestContext } from "@playwright/test";
import QRCode from "qrcode";
import { POST as scanRoute } from "../src/app/api/v1/ride-passes/scan/route";
import { rideCheckInResponse, ridePassesResponse, ridePassRidersResponse } from "../src/lib/api-v1/schemas";
import { platformOrigin } from "../src/lib/platform-hosts";
import { REFUSAL_TEXT } from "../src/lib/ride-pass-policy";
import { bearer, createV1Seeds } from "./v1-seeds";

// Request API only: these tests never open a browser page. They need a session
// and not the app gate, so they pass with the gate open or closed.
const baseURL = process.env.E2E_BASE_URL || "http://127.0.0.1:3000";
const runId = `e2e-v1-pass-${Date.now()}-${crypto.randomBytes(4).toString("hex")}`;

test.skip(!process.env.DATABASE_URL || !(process.env.AUTH_SECRET || process.env.DATA_ENCRYPTION_KEY), "DATABASE_URL and AUTH_SECRET are required");

const seeds = createV1Seeds();
const { pool, createdPeople, personIdFor, seedOrganization, seedAccount, seedAppSession, seedWebSession } = seeds;

type Person = { account: string; id: string; token: string };
type Pass = { personId: string; name: string; code: string | null; qr: string | null; checkedInAt: string | null };
const name = (who: string) => `${who} ${runId}`;
const NOT_FOUND = JSON.stringify({ error: { code: "not_found", message: "We Couldn't Find That. It May Have Changed." } });
const BAD_INPUT = { error: { code: "bad_request", message: "Check what you entered and try again." } };
const refused = (reason: keyof typeof REFUSAL_TEXT) => ({ result: "refused", message: REFUSAL_TEXT[reason] });

let api: APIRequestContext;
let org = "", otherOrg = "";
let parent: Person, neighbor: Person, driver: Person, otherDriver: Person, outsider: Person;
let kid = "", neighborKid = "";

async function join(personId: string, organizationId: string) {
  await pool.query("insert into memberships(organization_id,person_id,role,status,membership_source) values($1,$2,'member','active','e2e')", [organizationId, personId]);
}

async function seedPerson(who: string, organizationId = org): Promise<Person> {
  const account = await seedAccount(name(who), organizationId);
  return { account, id: await personIdFor(account), token: (await seedAppSession(account)).token };
}

async function seedDriver(who: string) {
  const person = await seedPerson(who);
  await pool.query("insert into driver_profiles(person_id,default_capacity,status,vehicle_color,vehicle_make,vehicle_model) values($1,4,'active','Blue','Honda','Odyssey')", [person.id]);
  await clearToDrive(person, org);
  return person;
}

const clearToDrive = (person: Person, organizationId: string) =>
  pool.query("insert into driver_organization_settings(organization_id,driver_person_id,status,default_capacity,willing_by_default) values($1,$2,'active',4,true) on conflict do nothing", [organizationId, person.id]);

async function seedChild(who: string, guardian: Person) {
  const row = await pool.query("insert into people(household_id,display_name,person_type,age_band,status) select household_id,$1,'minor','under_13','active' from people where id=$2 returning id", [name(who), guardian.id]);
  const id = row.rows[0].id as string;
  createdPeople.push(id);
  await pool.query("insert into household_members(household_id,person_id,household_role) select household_id,id,'student' from people where id=$1", [id]);
  await pool.query("insert into guardian_relationships(guardian_person_id,minor_person_id,can_manage_profile,can_approve_rides) values($1,$2,true,true)", [guardian.id, id]);
  await pool.query("insert into guardian_consents(minor_person_id,guardian_person_id,consent_type,status) values($1,$2,'platform_minor_use','active')", [id, guardian.id]);
  await join(id, org);
  return id;
}

/** Someone the guardian's household trusts, with only the one permission when it's given. */
async function seedTrustedAdult(who: string, guardian: Person, mayViewRides: boolean) {
  const adult = await seedPerson(who);
  const grant = await pool.query(
    `insert into household_delegates(household_id,delegate_person_id,invited_by_person_id,relationship_label,can_request_rides,can_approve_rides,can_view_ride_details,can_receive_notifications,child_scope)
     select household_id,$2,$1,'Aunt',true,true,$3,true,'all' from people where id=$1 returning id`,
    [guardian.id, adult.id, mayViewRides],
  );
  return { ...adult, grant: grant.rows[0].id as string };
}

type RideOptions = { status?: string; pickup?: string; wheel?: Person; organizationId?: string; event?: string | null };
async function seedRide(riders: { person: string; requester: Person }[], { status = "driver_en_route", pickup = "now()", wheel = driver, organizationId = org, event = null }: RideOptions = {}) {
  const requests: string[] = [];
  for (const rider of riders) {
    const row = await pool.query("insert into ride_requests(organization_id,requester_person_id,passenger_person_id,direction,status) values($1,$2,$3,'to_event','matched') returning id", [organizationId, rider.requester.id, rider.person]);
    requests.push(row.rows[0].id);
  }
  const offer = await pool.query("insert into ride_offers(ride_request_id,driver_person_id,seats_offered,status) values($1,$2,4,'accepted') returning id", [requests[0], wheel.id]);
  const ride = await pool.query(
    `insert into rides(organization_id,ride_request_id,accepted_offer_id,driver_person_id,status,scheduled_pickup_at,event_id) values($1,$2,$3,$4,$5,${pickup},$6) returning id`,
    [organizationId, requests[0], offer.rows[0].id, wheel.id, status, event],
  );
  const id = ride.rows[0].id as string;
  for (const [index, rider] of riders.entries()) {
    await pool.query("insert into ride_passengers(ride_id,person_id,ride_request_id) values($1,$2,$3)", [id, rider.person, requests[index]]);
    await pool.query("insert into ride_request_assignments(ride_id,ride_request_id) values($1,$2) on conflict do nothing", [id, requests[index]]);
  }
  return id;
}

const inCommunity = (person: Person, organizationId = org) => ({ ...bearer(person.token), "x-bandwagon-organization": organizationId });

async function getPasses(person: Person, rideId: string, organizationId = org) {
  const res = await api.get(`/api/v1/rides/${rideId}/passes`, { headers: inCommunity(person, organizationId) });
  return { status: res.status(), text: await res.text(), headers: res.headers() };
}

/** The passes this person may show, checked against the pinned answer. */
async function passes(person: Person, rideId: string) {
  const res = await getPasses(person, rideId);
  expect(res.status, res.text).toBe(200);
  const body = JSON.parse(res.text);
  expect(ridePassesResponse.parse(body)).toEqual(body);
  return body as { ride: Record<string, unknown>; passes: Pass[]; walletReady: boolean };
}
const codeOf = async (person: Person, rideId: string) => (await passes(person, rideId)).passes[0].code!;

async function answerOf(res: { status(): number; json(): Promise<any> }) {
  const body = await res.json();
  if (res.status() === 200) expect(rideCheckInResponse.parse(body)).toEqual(body);
  return { status: res.status(), body };
}
const scan = async (person: Person, code: unknown, organizationId = org) =>
  answerOf(await api.post("/api/v1/ride-passes/scan", { headers: inCommunity(person, organizationId), data: { code } }));
const checkOff = async (person: Person, rideId: string, personId: string, organizationId = org) =>
  answerOf(await api.post(`/api/v1/rides/${rideId}/riders/${personId}/check-in`, { headers: inCommunity(person, organizationId) }));

async function riders(person: Person, organizationId = org) {
  const res = await api.get("/api/v1/ride-passes/riders", { headers: inCommunity(person, organizationId) });
  expect(res.status()).toBe(200);
  const body = await res.json();
  expect(ridePassRidersResponse.parse(body)).toEqual(body);
  return body.rides as { rideId: string; status: string; title: string; pickupAt: string | null; eventStartsAt: string | null; eventAllDay: boolean; riders: { personId: string; name: string; checkedInAt: string | null; needsPass: boolean }[] }[];
}

const events = async (rideId: string) =>
  (await pool.query("select event_type,to_status from ride_status_events where ride_id=$1 order by event_type,to_status", [rideId])).rows as { event_type: string; to_status: string }[];
const statusOf = async (rideId: string) => (await pool.query("select status from rides where id=$1", [rideId])).rows[0].status;
const requireVerified = (childId: string, required: boolean) =>
  pool.query("update guardian_relationships set require_verified_pickup=$2 where minor_person_id=$1", [childId, required]);

test.beforeAll(async () => {
  api = await request.newContext({ baseURL });
  org = await seedOrganization(`${runId}-a`);
  otherOrg = await seedOrganization(`${runId}-b`);
  await pool.query("update organizations set pickup_verification_mode='recommended' where id=any($1::uuid[])", [[org, otherOrg]]);
  parent = await seedPerson("Parent");
  neighbor = await seedPerson("Neighbor");
  driver = await seedDriver("Driver");
  otherDriver = await seedDriver("Other Driver");
  outsider = await seedPerson("Outsider", otherOrg);
  kid = await seedChild("Kid", parent);
  neighborKid = await seedChild("Neighbor Kid", neighbor);
});

test.beforeEach(async () => {
  await pool.query("delete from rides where organization_id=any($1::uuid[])", [[org, otherOrg]]);
});

test.afterAll(async () => {
  await pool.query("delete from rides where organization_id=any($1::uuid[])", [[org, otherOrg]]);
  await seeds.remove();
  await pool.end();
  await api?.dispose();
});

// ---- Passes to show ----

test("a family gets its own rider's pass, with a code and a picture of it", async () => {
  const id = await seedRide([{ person: kid, requester: parent }, { person: neighborKid, requester: neighbor }], { status: "confirmed", pickup: "now()+interval '1 hour'" });
  const mine = await passes(parent, id);
  expect(mine.ride).toEqual({ id, status: "confirmed", title: "Your Ride", pickupAt: expect.any(String), eventStartsAt: null, eventAllDay: false, driverName: name("Driver"), vehicle: "Blue Honda Odyssey", opensAt: expect.any(String) });
  expect(Date.parse(mine.ride.pickupAt as string) - Date.parse(mine.ride.opensAt as string)).toBe(6 * 3_600_000);
  expect(mine.walletReady).toBe(false);
  expect(mine.passes).toEqual([{ personId: kid, name: name("Kid"), code: expect.any(String), qr: expect.any(String), checkedInAt: null }]);
  const [pass] = mine.passes;
  expect(pass.code!.startsWith(`${platformOrigin()}/app/rides/scan#p=`)).toBe(true);
  expect(pass.code).toMatch(/#p=[A-Za-z0-9_-]{43}$/);
  // The unit test reads the picture back. This one shows it's the picture of this code.
  expect(pass.qr).toBe(await QRCode.toDataURL(pass.code!, { type: "image/png", errorCorrectionLevel: "M", margin: 4, width: 600, color: { dark: "#000000ff", light: "#ffffffff" } }));

  const res = await getPasses(parent, id.toUpperCase());
  expect([res.status, res.headers["cache-control"]]).toEqual([200, "no-store, private"]);
  // The same code every time, and the database holds only its hash.
  expect(JSON.parse(res.text).passes[0].code).toBe(pass.code);
  const token = pass.code!.split("#p=")[1];
  expect(JSON.stringify((await pool.query("select * from ride_passes where ride_id=$1", [id])).rows)).not.toContain(token);
  expect((await passes(neighbor, id)).passes.map((p) => p.personId)).toEqual([neighborKid]);
});

test("a pass from the app is the website's own pass", async () => {
  const id = await seedRide([{ person: kid, requester: parent }]);
  const cookie = `bw_session=${(await seedWebSession(parent.account)).token}`;
  const onWebsite = await (await api.get(`/api/ride-pass?rideId=${id}`, { headers: { cookie } })).json();
  const code = await codeOf(parent, id);
  expect(code.split("#p=")[1]).toBe(onWebsite.result.passes[0].token);
  // The app's code on the website's scan.
  const wheel = `bw_session=${(await seedWebSession(driver.account)).token}`;
  const scanned = await (await api.post("/api/ride-pass", { headers: { cookie: wheel }, data: { action: "scan", code } })).json();
  expect(scanned.result.result).toBe("checked_in");
});

test("someone who may not see a pass gets the answer of a ride that doesn't exist", async () => {
  const id = await seedRide([{ person: kid, requester: parent }]);
  // In both communities, so only the header is wrong.
  await pool.query("insert into memberships(organization_id,person_id,role,status,membership_source) values($1,$2,'member','active','e2e') on conflict do nothing", [otherOrg, parent.id]);
  const noDetails = await seedTrustedAdult("No Details", parent, false);
  const madeUp = await getPasses(parent, crypto.randomUUID());
  expect([madeUp.status, madeUp.text]).toEqual([404, NOT_FOUND]);
  const tries = {
    driver: await getPasses(driver, id),
    "another driver": await getPasses(otherDriver, id),
    "another family": await getPasses(neighbor, id),
    "a trusted adult without ride details": await getPasses(noDetails, id),
    "a member of another community": await getPasses(outsider, id, otherOrg),
    "the wrong community header": await getPasses(parent, id, otherOrg),
    "an ID that isn't one": await getPasses(parent, "nope"),
  };
  for (const [who, answer] of Object.entries(tries)) expect([answer.status, answer.text], who).toEqual([404, NOT_FOUND]);
  // Someone who isn't in the community never reaches the ride.
  expect((await getPasses(outsider, id)).status).toBe(403);
  expect((await pool.query("select 1 from ride_passes where ride_id=$1", [id])).rowCount).toBe(0);
});

test("a trusted adult who may see rides shows the pass until they're removed", async () => {
  const aunt = await seedTrustedAdult("Aunt", parent, true);
  const id = await seedRide([{ person: kid, requester: parent }]);
  expect((await passes(aunt, id)).passes.map((p) => p.personId)).toEqual([kid]);
  await pool.query("update household_delegates set status='revoked',revoked_at=now() where id=$1", [aunt.grant]);
  const after = await getPasses(aunt, id);
  expect([after.status, after.text]).toEqual([404, NOT_FOUND]);
});

test("a person who left the community can't open a pass there", async () => {
  const leaver = await seedPerson("Leaver");
  const id = await seedRide([{ person: leaver.id, requester: leaver }]);
  expect((await passes(leaver, id)).passes).toHaveLength(1);
  await pool.query("update memberships set status='removed' where person_id=$1", [leaver.id]);
  expect((await getPasses(leaver, id)).status).toBe(403);
});

test("a driver gets a pass only for their own child", async () => {
  const own = await seedChild("Driver Kid", driver);
  const id = await seedRide([{ person: own, requester: driver }, { person: kid, requester: parent }]);
  const mine = await passes(driver, id);
  expect(mine.passes.map((p) => p.personId)).toEqual([own]);
  expect(JSON.stringify(mine)).not.toContain(`"${name("Kid")}"`);
});

test("a pass has no code left once it's used or the ride is over", async () => {
  const id = await seedRide([{ person: kid, requester: parent }]);
  expect((await scan(driver, await codeOf(parent, id))).body.result).toBe("checked_in");
  expect((await passes(parent, id)).passes).toEqual([{ personId: kid, name: name("Kid"), code: null, qr: null, checkedInAt: expect.any(String) }]);

  const over = await seedRide([{ person: kid, requester: parent }], { status: "cancelled" });
  expect((await passes(parent, over)).passes).toEqual([{ personId: kid, name: name("Kid"), code: null, qr: null, checkedInAt: null }]);
});

/** An all-day event on today's UTC date, stored as midnight UTC like every one of them. */
async function seedAllDayEvent() {
  const event = await pool.query("insert into events(organization_id,title,starts_at,all_day) values($1,$2,date_trunc('day',now() at time zone 'utc') at time zone 'utc',true) returning id,starts_at", [org, `Field Day ${runId}`]);
  return { id: event.rows[0].id as string, startsAt: (event.rows[0].starts_at as Date).toISOString() };
}

test("a ride to an all-day event has no pickup time until somebody sets one", async () => {
  const event = await seedAllDayEvent();
  expect(event.startsAt).toMatch(/T00:00:00\.000Z$/);
  const about = { title: `Field Day ${runId}`, eventStartsAt: event.startsAt, eventAllDay: true };
  const untimed = await seedRide([{ person: kid, requester: parent }], { pickup: "null", event: event.id });
  expect((await passes(parent, untimed)).ride).toMatchObject({ ...about, pickupAt: null, opensAt: expect.any(String) });
  expect(await riders(driver)).toEqual([expect.objectContaining({ ...about, rideId: untimed, pickupAt: null })]);

  await pool.query("update rides set scheduled_pickup_at=now() where id=$1", [untimed]);
  const setTo = (await pool.query("select scheduled_pickup_at from rides where id=$1", [untimed])).rows[0].scheduled_pickup_at.toISOString();
  expect((await passes(parent, untimed)).ride).toMatchObject({ ...about, pickupAt: setTo });
  expect(await riders(driver)).toEqual([expect.objectContaining({ ...about, rideId: untimed, pickupAt: setTo })]);
});

// ---- Scan ----

test("a pass works after On My Way, once, for the ride's own driver", async () => {
  const id = await seedRide([{ person: kid, requester: parent }, { person: neighborKid, requester: neighbor }], { status: "confirmed" });
  const code = await codeOf(parent, id);
  expect(await scan(driver, code)).toEqual({ status: 200, body: refused("not_started") });

  await pool.query("update rides set status='driver_en_route' where id=$1", [id]);
  const first = await scan(driver, code);
  expect(first).toEqual({ status: 200, body: { result: "checked_in", message: `${name("Kid")} is checked in.`, riderName: name("Kid"), rideId: id, ridersLeft: 1, checkedInAt: expect.any(String) } });
  expect(await statusOf(id)).toBe("arrived");
  const after = await events(id);

  const again = await scan(driver, code);
  expect(again.body).toEqual({ result: "already", message: `${name("Kid")} already checked in.`, riderName: name("Kid"), rideId: id, ridersLeft: 1, checkedInAt: first.body.checkedInAt });
  expect(await events(id)).toEqual(after);
  expect(after.filter((event) => event.event_type === "rider_checked_in")).toHaveLength(1);

  expect((await scan(driver, await codeOf(neighbor, id))).body).toMatchObject({ result: "checked_in", ridersLeft: 0 });
  expect(await statusOf(id)).toBe("picked_up");
});

/** Takes the check-in notices waiting for this person out of the job table. */
const takeAlerts = async (personId: string) =>
  (await pool.query("delete from background_jobs where kind='notification.deliver' and payload->>'personId'=$1 returning payload->>'notificationType' as type,payload::text as whole", [personId])).rows;

test("scans at the same moment check a rider in once and tell the family once", async () => {
  const id = await seedRide([{ person: kid, requester: parent }]);
  const code = await codeOf(parent, id);
  // In this process, with notices sent to the job table, so they can be counted and none is sent.
  const realDelivery = process.env.NOTIFICATION_DELIVERY;
  process.env.NOTIFICATION_DELIVERY = "queue";
  const tap = async () => {
    const res = await scanRoute(new Request(`${baseURL}/api/v1/ride-passes/scan`, { method: "POST", headers: inCommunity(driver), body: JSON.stringify({ code }) }), { params: Promise.resolve({}) });
    return (await res.json()).result as string;
  };
  try {
    expect((await Promise.all([tap(), tap(), tap()])).sort()).toEqual(["already", "already", "checked_in"]);
    expect(await tap()).toBe("already");
    const alerts = await takeAlerts(parent.id);
    expect(alerts.map((alert) => alert.type)).toEqual(["rider_checked_in"]);
    expect(alerts[0].whole).not.toContain(name("Kid"));
  } finally {
    if (realDelivery === undefined) delete process.env.NOTIFICATION_DELIVERY;
    else process.env.NOTIFICATION_DELIVERY = realDelivery;
  }
  expect((await events(id)).filter((event) => event.event_type === "rider_checked_in")).toHaveLength(1);
});

test("the wrong driver, or the right one under another community, learns nothing", async () => {
  await pool.query("insert into memberships(organization_id,person_id,role,status,membership_source) values($1,$2,'member','active','e2e') on conflict do nothing", [otherOrg, driver.id]);
  const id = await seedRide([{ person: kid, requester: parent }]);
  const code = await codeOf(parent, id);
  expect((await scan(otherDriver, code)).body).toEqual(refused("wrong_ride"));
  expect((await scan(parent, code)).body).toEqual(refused("wrong_ride"));
  expect((await scan(driver, code, otherOrg)).body).toEqual(refused("wrong_ride"));
  expect((await events(id)).map((event) => event.event_type)).toEqual(["check_in_refused", "check_in_refused", "check_in_refused"]);
  expect(await statusOf(id)).toBe("driver_en_route");
});

test("a pass outside its window or for a ride that's over is refused, without the ride's ID", async () => {
  const later = await seedRide([{ person: kid, requester: parent }], { pickup: "now()+interval '2 days'" });
  expect((await scan(driver, await codeOf(parent, later))).body).toEqual(refused("wrong_day"));
  const ended = await seedRide([{ person: kid, requester: parent }]);
  const code = await codeOf(parent, ended);
  await pool.query("update rides set status='cancelled' where id=$1", [ended]);
  expect((await scan(driver, code)).body).toEqual(refused("ride_over"));
});

test("something that isn't a pass is refused, and too much of it is a bad request", async () => {
  const unknown = `${platformOrigin()}/app/rides/scan#p=${crypto.randomBytes(32).toString("base64url")}`;
  for (const code of ["", "hello", "https://example.org/menu", "#p=short", "a".repeat(400), unknown, unknown.replace("#p=", "#b=")]) {
    expect(await scan(driver, code), code).toEqual({ status: 200, body: refused("invalid") });
  }
  for (const code of ["a".repeat(401), 7, null, undefined, { code: "x" }]) expect(await scan(driver, code)).toEqual({ status: 400, body: BAD_INPUT });
  const extra = await api.post("/api/v1/ride-passes/scan", { headers: inCommunity(driver), data: { code: unknown, method: "list" } });
  expect([extra.status(), await extra.json()]).toEqual([400, BAD_INPUT]);
});

test("a printed badge checks a rider in, unless their family needs Verified Pickup", async () => {
  const cookie = `bw_session=${(await seedWebSession(parent.account)).token}`;
  const made = await (await api.post("/api/rider-badge", { headers: { cookie }, data: { action: "create", personId: kid } })).json();
  const badge = `${platformOrigin()}/app/rides/scan#b=${made.result.badge.token}`;
  expect((await scan(driver, badge)).body).toEqual(refused("wrong_ride"));
  const id = await seedRide([{ person: kid, requester: parent }]);
  await requireVerified(kid, true);
  try {
    expect((await scan(driver, badge)).body).toEqual(refused("needs_pass"));
  } finally {
    await requireVerified(kid, false);
  }
  expect((await scan(otherDriver, badge)).body).toEqual(refused("wrong_ride"));
  expect((await scan(driver, badge)).body).toMatchObject({ result: "checked_in", riderName: name("Kid"), rideId: id });
});

test("a badge checks a child in on the ride in the header's community, not their ride in another", async () => {
  for (const personId of [driver.id, parent.id, kid]) {
    await pool.query("insert into memberships(organization_id,person_id,role,status,membership_source) values($1,$2,'member','active','e2e') on conflict do nothing", [otherOrg, personId]);
  }
  await clearToDrive(driver, otherOrg);
  const cookie = `bw_session=${(await seedWebSession(parent.account)).token}`;
  const made = await (await api.post("/api/rider-badge", { headers: { cookie }, data: { action: "create", personId: kid } })).json();
  const badge = `#b=${made.result.badge.token}`;
  // The earlier ride is the one the scan would try first.
  const elsewhere = await seedRide([{ person: kid, requester: parent }], { pickup: "now()-interval '1 hour'", organizationId: otherOrg });
  const here = await seedRide([{ person: kid, requester: parent }]);
  expect((await scan(driver, badge)).body).toMatchObject({ result: "checked_in", rideId: here });
  expect([await statusOf(elsewhere), await events(elsewhere)]).toEqual(["driver_en_route", []]);
  expect((await scan(driver, badge, otherOrg)).body).toMatchObject({ result: "checked_in", rideId: elsewhere });
});

// ---- The driver's riders, and checking in by name ----

test("a driver's riders are only on their own rides that are happening now, in this community", async () => {
  await pool.query("insert into memberships(organization_id,person_id,role,status,membership_source) values($1,$2,'member','active','e2e') on conflict do nothing", [otherOrg, driver.id]);
  await clearToDrive(driver, otherOrg);
  const now = await seedRide([{ person: kid, requester: parent }, { person: neighborKid, requester: neighbor }]);
  await seedRide([{ person: kid, requester: parent }], { pickup: "now()+interval '2 days'" });
  await seedRide([{ person: kid, requester: parent }], { status: "cancelled" });
  await seedRide([{ person: kid, requester: parent }], { wheel: otherDriver });
  const elsewhere = await seedRide([{ person: outsider.id, requester: outsider }], { organizationId: otherOrg });
  await requireVerified(neighborKid, true);
  try {
    const mine = await riders(driver);
    expect(mine).toEqual([{
      rideId: now, status: "driver_en_route", title: "Ride", pickupAt: expect.any(String), eventStartsAt: null, eventAllDay: false,
      riders: [{ personId: kid, name: name("Kid"), checkedInAt: null, needsPass: false }, { personId: neighborKid, name: name("Neighbor Kid"), checkedInAt: null, needsPass: true }],
    }]);
    // Who needs a pass, and never the pass.
    expect(JSON.stringify(mine)).not.toMatch(/#p=|"code"|"qr"|"token"/);
  } finally {
    await requireVerified(neighborKid, false);
  }
  expect((await riders(driver, otherOrg)).map((ride) => ride.rideId)).toEqual([elsewhere]);
  expect(await riders(parent)).toEqual([]);
});

test("check-in by name works for a rider who doesn't need a pass, and again changes nothing", async () => {
  const id = await seedRide([{ person: kid, requester: parent }, { person: neighborKid, requester: neighbor }]);
  await requireVerified(neighborKid, true);
  try {
    expect(await checkOff(driver, id, neighborKid)).toEqual({ status: 200, body: refused("needs_pass") });
  } finally {
    await requireVerified(neighborKid, false);
  }
  const first = await checkOff(driver, id.toUpperCase(), kid.toUpperCase());
  expect(first.body).toEqual({ result: "checked_in", message: `${name("Kid")} is checked in.`, riderName: name("Kid"), rideId: id, ridersLeft: 1, checkedInAt: expect.any(String) });
  const after = await events(id);
  expect((await checkOff(driver, id, kid)).body).toMatchObject({ result: "already", checkedInAt: first.body.checkedInAt });
  expect(await events(id)).toEqual(after);
  expect((await riders(driver))[0].riders.map((rider) => [rider.personId, rider.checkedInAt])).toEqual([[kid, first.body.checkedInAt], [neighborKid, null]]);
});

test("check-in by name gives one answer for a rider, ride, driver or community that's wrong", async () => {
  await pool.query("insert into memberships(organization_id,person_id,role,status,membership_source) values($1,$2,'member','active','e2e') on conflict do nothing", [otherOrg, driver.id]);
  const id = await seedRide([{ person: kid, requester: parent }]);
  const expected = { status: 200, body: refused("wrong_ride") };
  expect(await checkOff(driver, id, neighborKid)).toEqual(expected);
  expect(await checkOff(driver, id, crypto.randomUUID())).toEqual(expected);
  expect(await checkOff(driver, crypto.randomUUID(), kid)).toEqual(expected);
  expect(await checkOff(otherDriver, id, kid)).toEqual(expected);
  expect(await checkOff(driver, id, kid, otherOrg)).toEqual(expected);
  for (const [rideId, personId] of [["nope", kid], [id, "nope"]]) {
    const res = await api.post(`/api/v1/rides/${rideId}/riders/${personId}/check-in`, { headers: inCommunity(driver) });
    expect([res.status(), await res.text()]).toEqual([404, NOT_FOUND]);
  }
});

// ---- Who may call, and how often ----

test("the four routes need an app session and a community", async () => {
  const id = await seedRide([{ person: kid, requester: parent }]);
  const cookie = `bw_session=${(await seedWebSession(parent.account)).token}`;
  const web = (await seedWebSession(parent.account)).token;
  for (const [method, path] of [["GET", `/api/v1/rides/${id}/passes`], ["GET", "/api/v1/ride-passes/riders"], ["POST", "/api/v1/ride-passes/scan"], ["POST", `/api/v1/rides/${id}/riders/${kid}/check-in`]]) {
    const call = (headers: Record<string, string>) => api.fetch(path, { method, headers });
    for (const headers of [{}, { cookie }, bearer(web)] as Record<string, string>[]) expect((await call({ ...headers, "x-bandwagon-organization": org })).status(), `${method} ${path}`).toBe(401);
    expect((await call(bearer(parent.token))).status(), `${method} ${path}`).toBe(400);
    expect((await call(inCommunity(parent, otherOrg.replace(/^./, (c) => (c === "0" ? "1" : "0"))))).status(), `${method} ${path}`).toBe(403);
  }
});

test("scans and check-ins by name share 60 a minute, apart from the reads and the ride buttons", async () => {
  test.skip(!process.env.REDIS_URL, "needs Redis");
  test.setTimeout(120_000);
  const busy = await seedDriver("Busy Driver");
  const id = await seedRide([{ person: kid, requester: parent }], { wheel: busy, status: "confirmed" });
  // The limit counts by clock minute. Start early in one so every call lands in it.
  const secondsLeft = 60 - (Date.now() / 1000) % 60;
  if (secondsLeft < 40) await new Promise((resolve) => setTimeout(resolve, (secondsLeft + 0.5) * 1000));
  for (let i = 0; i < 30; i++) {
    expect((await scan(busy, "hello")).status).toBe(200);
    expect((await checkOff(busy, id, kid)).status).toBe(200);
  }
  for (const over of [await scan(busy, "hello"), await checkOff(busy, id, kid)]) expect([over.status, over.body.error.code]).toEqual([429, "too_many_requests"]);
  expect(await riders(busy)).toHaveLength(1);
  const onMyWay = await api.post(`/api/v1/rides/${id}/status`, { headers: inCommunity(busy), data: { toStatus: "driver_en_route" } });
  expect(onMyWay.status()).toBe(200);
  expect((await scan(driver, "hello")).status).toBe(200);
});
