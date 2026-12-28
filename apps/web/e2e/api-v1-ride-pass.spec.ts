import crypto from "node:crypto";
import { test, expect, request, type APIRequestContext } from "@playwright/test";
import QRCode from "qrcode";
import { POST as scanRoute } from "../src/app/api/v1/ride-passes/scan/route";
import { GET as passesRoute } from "../src/app/api/v1/rides/[id]/passes/route";
import { GET as passesStatusRoute } from "../src/app/api/v1/rides/[id]/passes/status/route";
import { POST as walletLinkRoute } from "../src/app/api/v1/rides/[id]/passes/[personId]/wallet-link/route";
import { pickupCheckConfirmResponse, pickupCheckResponse, rideCheckInResponse, ridePassesResponse, ridePassesStatusResponse, ridePassRidersResponse, walletLinkResponse } from "../src/lib/api-v1/schemas";
import type { SessionIdentity } from "../src/lib/auth";
import { getDb } from "../src/lib/db";
import { getRidePassFor } from "../src/lib/ride-passes";
import { connectedRedis } from "../src/lib/api-v1/rate-limit";
import { makeWalletChain, noWalletTools, unzipWithPython } from "../tests/fixtures/wallet-chain";
import { confirmPickupHandshake, startPickupHandshake } from "../src/lib/pickup-handshake";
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

async function getPassesStatus(person: Person, rideId: string, organizationId = org) {
  const res = await api.get(`/api/v1/rides/${rideId}/passes/status`, { headers: inCommunity(person, organizationId) });
  return { status: res.status(), text: await res.text(), headers: res.headers() };
}

/** Which of this person's passes have been used, checked against the pinned answer. */
async function passesStatus(person: Person, rideId: string) {
  const res = await getPassesStatus(person, rideId);
  expect(res.status, res.text).toBe(200);
  const body = JSON.parse(res.text);
  expect(ridePassesStatusResponse.parse(body)).toEqual(body);
  return body as { ride: { id: string; status: string }; passes: { personId: string; checkedInAt: string | null }[] };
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
  for (const [what, get] of [["passes", getPasses], ["status", getPassesStatus]] as const) {
    const madeUp = await get(parent, crypto.randomUUID());
    expect([madeUp.status, madeUp.text], what).toEqual([404, NOT_FOUND]);
    const tries = {
      driver: await get(driver, id),
      "another driver": await get(otherDriver, id),
      "another family": await get(neighbor, id),
      "a trusted adult without ride details": await get(noDetails, id),
      "a member of another community": await get(outsider, id, otherOrg),
      "the wrong community header": await get(parent, id, otherOrg),
      "an ID that isn't one": await get(parent, "nope"),
    };
    for (const [who, answer] of Object.entries(tries)) expect([answer.status, answer.text], `${what}, ${who}`).toEqual([404, NOT_FOUND]);
    // Someone who isn't in the community never reaches the ride.
    expect((await get(outsider, id)).status, what).toBe(403);
  }
  expect((await pool.query("select 1 from ride_passes where ride_id=$1", [id])).rowCount).toBe(0);
});

test("a trusted adult who may see rides shows the pass until they're removed", async () => {
  const aunt = await seedTrustedAdult("Aunt", parent, true);
  const id = await seedRide([{ person: kid, requester: parent }]);
  expect((await passes(aunt, id)).passes.map((p) => p.personId)).toEqual([kid]);
  expect((await passesStatus(aunt, id)).passes.map((p) => p.personId)).toEqual([kid]);
  await pool.query("update household_delegates set status='revoked',revoked_at=now() where id=$1", [aunt.grant]);
  for (const after of [await getPasses(aunt, id), await getPassesStatus(aunt, id)]) expect([after.status, after.text]).toEqual([404, NOT_FOUND]);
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

test("the status answer says who is in, for the riders the passes answer lists, and flips after the scan", async () => {
  const second = await seedChild("Sibling", parent);
  const id = await seedRide([{ person: kid, requester: parent }, { person: second, requester: parent }, { person: neighborKid, requester: neighbor }]);
  const shown = await passes(parent, id);
  const waiting = await passesStatus(parent, id.toUpperCase());
  expect(waiting).toEqual({ ride: { id, status: "driver_en_route" }, passes: shown.passes.map(({ personId }) => ({ personId, checkedInAt: null })) });
  expect(waiting.passes).toHaveLength(2);

  const first = shown.passes[0];
  const scanned = await scan(driver, first.code);
  expect(scanned.body.result).toBe("checked_in");
  const res = await getPassesStatus(parent, id);
  expect(JSON.parse(res.text)).toEqual({ ride: { id, status: "arrived" }, passes: [{ personId: first.personId, checkedInAt: scanned.body.checkedInAt }, { personId: shown.passes[1].personId, checkedInAt: null }] });
  expect(res.headers["cache-control"]).toBe("no-store, private");
});

test("reading the status makes no pass, changes none and draws no picture", async () => {
  const id = await seedRide([{ person: kid, requester: parent }]);
  const rows = async () => (await pool.query("select *,xmin::text as version from ride_passes where ride_id=$1", [id])).rows;
  await passesStatus(parent, id);
  expect(await rows()).toEqual([]);
  await passes(parent, id);
  // Showing the pass would write this hash again.
  await pool.query("update ride_passes set code_hash=$2 where ride_id=$1", [id, `old-${id}`]);
  const before = await rows();
  expect(before).toHaveLength(1);

  // In this process, so the drawing can be counted.
  const draw = QRCode.toDataURL;
  let drawn = 0;
  (QRCode as { toDataURL: unknown }).toDataURL = (...args: unknown[]) => { drawn++; return (draw as (...args: unknown[]) => unknown).apply(QRCode, args); };
  const ask = async (route: typeof passesRoute, path: string) =>
    (await route(new Request(`${baseURL}/api/v1/rides/${id}/${path}`, { headers: inCommunity(parent) }), { params: Promise.resolve({ id }) })).status;
  try {
    expect([await ask(passesStatusRoute, "passes/status"), drawn]).toEqual([200, 0]);
    expect(await rows()).toEqual(before);
    expect([await ask(passesRoute, "passes"), drawn]).toEqual([200, 1]);
  } finally {
    (QRCode as { toDataURL: unknown }).toDataURL = draw;
  }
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

test("the wrong driver learns nothing", async () => {
  const id = await seedRide([{ person: kid, requester: parent }]);
  const code = await codeOf(parent, id);
  expect((await scan(otherDriver, code)).body).toEqual(refused("wrong_ride"));
  expect((await scan(parent, code)).body).toEqual(refused("wrong_ride"));
  expect((await events(id)).map((event) => event.event_type)).toEqual(["check_in_refused", "check_in_refused"]);
  expect(await statusOf(id)).toBe("driver_en_route");
});

test("a pass scans for its ride's driver whichever of their communities the header names", async () => {
  await pool.query("insert into memberships(organization_id,person_id,role,status,membership_source) values($1,$2,'member','active','e2e') on conflict do nothing", [otherOrg, driver.id]);
  const id = await seedRide([{ person: kid, requester: parent }]);
  const code = await codeOf(parent, id);
  expect((await scan(otherDriver, code)).body).toEqual(refused("wrong_ride"));
  expect((await scan(driver, code, otherOrg)).body).toMatchObject({ result: "checked_in", riderName: name("Kid"), rideId: id });
  expect(await statusOf(id)).toBe("picked_up");
});

test("a driver who has left the ride's community can't scan for it under another one", async () => {
  await pool.query("insert into memberships(organization_id,person_id,role,status,membership_source) values($1,$2,'member','active','e2e') on conflict do nothing", [otherOrg, driver.id]);
  const id = await seedRide([{ person: kid, requester: parent }]);
  const code = await codeOf(parent, id);
  await pool.query("update memberships set status='removed' where organization_id=$1 and person_id=$2", [org, driver.id]);
  try {
    expect((await scan(driver, code, otherOrg)).body).toEqual(refused("wrong_ride"));
  } finally {
    await pool.query("update memberships set status='active' where organization_id=$1 and person_id=$2", [org, driver.id]);
  }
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

test("a badge checks a child in on whichever of the driver's rides comes first, in any of their communities", async () => {
  for (const personId of [driver.id, parent.id, kid]) {
    await pool.query("insert into memberships(organization_id,person_id,role,status,membership_source) values($1,$2,'member','active','e2e') on conflict do nothing", [otherOrg, personId]);
  }
  await clearToDrive(driver, otherOrg);
  const cookie = `bw_session=${(await seedWebSession(parent.account)).token}`;
  const made = await (await api.post("/api/rider-badge", { headers: { cookie }, data: { action: "create", personId: kid } })).json();
  const badge = `#b=${made.result.badge.token}`;
  const elsewhere = await seedRide([{ person: kid, requester: parent }], { pickup: "now()-interval '1 hour'", organizationId: otherOrg });
  const here = await seedRide([{ person: kid, requester: parent }]);
  expect((await scan(driver, badge)).body).toMatchObject({ result: "checked_in", rideId: elsewhere });
  expect([await statusOf(here), await events(here)]).toEqual(["driver_en_route", []]);
  expect((await scan(driver, badge)).body).toMatchObject({ result: "checked_in", rideId: here });
});

test("a badge checks a child in on the ride in a community the driver is in, and leaves the one they left alone", async () => {
  for (const personId of [driver.id, parent.id, kid]) {
    await pool.query("insert into memberships(organization_id,person_id,role,status,membership_source) values($1,$2,'member','active','e2e') on conflict do nothing", [otherOrg, personId]);
  }
  await clearToDrive(driver, otherOrg);
  const cookie = `bw_session=${(await seedWebSession(parent.account)).token}`;
  const made = await (await api.post("/api/rider-badge", { headers: { cookie }, data: { action: "create", personId: kid } })).json();
  const badge = `#b=${made.result.badge.token}`;
  // The ride in the community they left comes first.
  const left = await seedRide([{ person: kid, requester: parent }], { pickup: "now()-interval '1 hour'", organizationId: otherOrg });
  const here = await seedRide([{ person: kid, requester: parent }]);
  await pool.query("update memberships set status='removed' where organization_id=$1 and person_id=$2", [otherOrg, driver.id]);
  try {
    expect((await scan(driver, badge)).body).toMatchObject({ result: "checked_in", riderName: name("Kid"), rideId: here });
    expect([await statusOf(left), await events(left)]).toEqual(["driver_en_route", []]);
  } finally {
    await pool.query("update memberships set status='active' where organization_id=$1 and person_id=$2", [otherOrg, driver.id]);
  }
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

test("check-in by name for a ride the caller doesn't drive gets the refusal's exact bytes and writes nothing", async () => {
  await pool.query("insert into memberships(organization_id,person_id,role,status,membership_source) values($1,$2,'member','active','e2e') on conflict do nothing", [otherOrg, driver.id]);
  const id = await seedRide([{ person: kid, requester: parent }]);
  const send = async (person: Person, personId: string, organizationId = org) => {
    const res = await api.post(`/api/v1/rides/${id}/riders/${personId}/check-in`, { headers: inCommunity(person, organizationId) });
    return [res.status(), await res.text()];
  };
  const expected = [200, JSON.stringify(refused("wrong_ride"))];
  for (const person of [neighbor, parent, otherDriver]) expect(await send(person, kid)).toEqual(expected);
  expect(await send(driver, kid, otherOrg)).toEqual(expected);
  expect(await events(id)).toEqual([]);
  // The driver's own ride goes to the library, which saves its refusals.
  expect(await send(driver, neighborKid)).toEqual(expected);
  expect((await events(id)).map((event) => event.event_type)).toEqual(["check_in_refused"]);
  expect((await checkOff(driver, id, kid)).body).toMatchObject({ result: "checked_in", rideId: id });
});

test("check-in by name on the driver's own ride says when it's over or on another day", async () => {
  const later = await seedRide([{ person: kid, requester: parent }], { pickup: "now()+interval '2 days'" });
  expect((await checkOff(driver, later, kid)).body).toEqual(refused("wrong_day"));
  const over = await seedRide([{ person: kid, requester: parent }], { status: "completed" });
  expect((await checkOff(driver, over, kid)).body).toEqual(refused("ride_over"));
});

// ---- Who may call, and how often ----

test("the five routes need an app session and a community", async () => {
  const id = await seedRide([{ person: kid, requester: parent }]);
  const cookie = `bw_session=${(await seedWebSession(parent.account)).token}`;
  const web = (await seedWebSession(parent.account)).token;
  for (const [method, path] of [["GET", `/api/v1/rides/${id}/passes`], ["GET", `/api/v1/rides/${id}/passes/status`], ["GET", "/api/v1/ride-passes/riders"], ["POST", "/api/v1/ride-passes/scan"], ["POST", `/api/v1/rides/${id}/riders/${kid}/check-in`]]) {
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

// ---- The two-sided pickup check ----

type Check = { id: string; color: string; word: string; icon: string; status: string; expiresAt: string; myRole: string; iConfirmed: boolean; theyConfirmed: boolean };
type PickupCheck = { required: boolean; mode: string; riderPersonId: string; check: Check | null };

const NO_CHECK = { error: { code: "not_allowed", message: "There Is No Pickup Check to Confirm. Start One First." } };
const CHANGED = JSON.stringify({ error: { code: "bad_request", message: "This Pickup Check Has Changed. Look at the new color, word and icon, then confirm again." } });
const notYet = { error: { code: "not_allowed", message: "A Pickup Check Only Works While the Driver Is On My Way or Has Arrived" } };

const checkPath = (rideId: string) => `/api/v1/rides/${rideId}/pickup-check`;

/** One call to a pickup check route. A 200 is checked against the pinned answer and for anything secret. */
async function pickup(method: "GET" | "POST", person: Person, rideId: string, { confirm = false, organizationId = org, key = "", data }: { confirm?: boolean; organizationId?: string; key?: string; data?: unknown } = {}) {
  const res = await api.fetch(checkPath(rideId) + (confirm ? "/confirm" : ""), {
    method,
    headers: { ...inCommunity(person, organizationId), ...(key ? { "idempotency-key": key } : {}) },
    ...(data === undefined ? {} : { data }),
  });
  const text = await res.text();
  const body = JSON.parse(text);
  if (res.status() === 200) {
    expect((confirm ? pickupCheckConfirmResponse : pickupCheckResponse).parse(body)).toEqual(body);
    expect(text).not.toMatch(/token|fallback|hash|"code"/i);
  }
  return { status: res.status(), text, body, check: body.pickupCheck as PickupCheck };
}
const readCheck = (person: Person, rideId: string) => pickup("GET", person, rideId);
const startCheck = (person: Person, rideId: string, key = "") => pickup("POST", person, rideId, { key });
/** Confirms the check with this ID, as an app does with the one on its screen. */
const confirmId = (person: Person, rideId: string, checkId: string, key = "") => pickup("POST", person, rideId, { confirm: true, key, data: { checkId } });
/** Confirms the ride's newest check, or a made up one when none was started. */
const confirmCheck = async (person: Person, rideId: string, key = "") => confirmId(person, rideId, (await checksOn(rideId)).at(-1)?.id ?? crypto.randomUUID(), key);

const checksOn = async (rideId: string) =>
  (await pool.query("select id,status,driver_confirmed_at,passenger_confirmed_at from ride_pickup_handshakes where ride_id=$1 order by created_at", [rideId])).rows;
const checkEvents = async (rideId: string) =>
  (await pool.query("select event_type from ride_pickup_handshake_events where ride_id=$1 order by id", [rideId])).rows.map((row) => row.event_type as string);
const pickedUp = async (rideId: string) => (await events(rideId)).filter((event) => event.event_type === "pickup_verified");
const expireChecks = (rideId: string) => pool.query("update ride_pickup_handshakes set expires_at=now()-interval '1 minute' where ride_id=$1", [rideId]);
const setMode = (mode: string) => pool.query("update organizations set pickup_verification_mode=$2 where id=$1", [org, mode]);

test("the driver starts a check, the family sees the same color, word and icon, and both confirm", async () => {
  const id = await seedRide([{ person: kid, requester: parent }], { status: "arrived" });
  expect((await readCheck(parent, id)).check).toEqual({ required: false, mode: "recommended", riderPersonId: kid, check: null });

  const started = await startCheck(driver, id);
  expect(started.status, started.text).toBe(200);
  const check = started.check.check!;
  expect(check).toEqual({ id: expect.any(String), color: expect.any(String), word: expect.any(String), icon: expect.any(String), status: "pending", expiresAt: expect.any(String), myRole: "driver", iConfirmed: false, theyConfirmed: false });
  const row = (await pool.query("select phrase_color,phrase_word,phrase_icon,token_hash,fallback_code_hash from ride_pickup_handshakes where id=$1", [check.id])).rows[0];
  expect([check.color, check.word, check.icon]).toEqual([row.phrase_color, row.phrase_word, row.phrase_icon]);
  expect(started.text).not.toContain(row.token_hash);
  expect(started.text).not.toContain(row.fallback_code_hash);

  // The guardian reads the same one, and starting again from their side returns it.
  const theirs = { ...check, myRole: "rider" };
  expect((await readCheck(parent, id.toUpperCase())).check.check).toEqual(theirs);
  expect((await startCheck(parent, id)).check.check).toEqual(theirs);
  expect((await startCheck(driver, id)).check.check).toEqual(check);
  expect(await checksOn(id)).toHaveLength(1);
  expect(await checkEvents(id)).toEqual(["started"]);

  const first = await confirmCheck(driver, id);
  expect(first.check.check).toEqual({ ...check, status: "driver_confirmed", iConfirmed: true });
  expect(first.body.dashboard.rides.find((ride: { id: string }) => ride.id === id).status).toBe("arrived");
  expect((await readCheck(parent, id)).check.check).toEqual({ ...theirs, status: "driver_confirmed", theyConfirmed: true });

  // The same side again changes nothing.
  const before = await checksOn(id);
  expect((await confirmCheck(driver, id)).check).toEqual(first.check);
  expect(await checksOn(id)).toEqual(before);
  expect(await checkEvents(id)).toEqual(["started", "confirmed"]);

  const done = await confirmCheck(parent, id);
  expect(done.check.check).toEqual({ ...theirs, status: "verified", iConfirmed: true, theyConfirmed: true });
  expect(done.body.dashboard.rides.find((ride: { id: string }) => ride.id === id).status).toBe("picked_up");
  expect(await statusOf(id)).toBe("picked_up");
  expect(await pickedUp(id)).toHaveLength(1);

  // A second tap after it's verified answers the same and writes nothing.
  for (const person of [parent, driver]) expect((await confirmCheck(person, id)).check.check).toMatchObject({ status: "verified", iConfirmed: true, theyConfirmed: true });
  expect(await checkEvents(id)).toEqual(["started", "confirmed", "verified"]);
  expect(await pickedUp(id)).toHaveLength(1);
});

test("a check verified before the driver arrives leaves the ride's status alone", async () => {
  const id = await seedRide([{ person: kid, requester: parent }]);
  await startCheck(parent, id);
  expect((await confirmCheck(parent, id)).check.check).toMatchObject({ status: "passenger_confirmed", myRole: "rider", iConfirmed: true, theyConfirmed: false });
  expect((await confirmCheck(driver, id)).check.check).toMatchObject({ status: "verified" });
  expect(await statusOf(id)).toBe("driver_en_route");
  expect(await pickedUp(id)).toHaveLength(0);
});

/** Holds the ride's check row, so that every confirm sent has read it and is waiting in the library before any goes on. */
async function confirmTogether(rideId: string, people: Person[]) {
  const holder = await pool.connect();
  let answers: Promise<Awaited<ReturnType<typeof confirmCheck>>[]>;
  try {
    await holder.query("begin");
    await holder.query("select 1 from ride_pickup_handshakes where ride_id=$1 for update", [rideId]);
    answers = Promise.all(people.map((person) => confirmCheck(person, rideId)));
    await expect.poll(async () => (await pool.query("select count(*)::int as waiting from pg_stat_activity where wait_event_type='Lock' and query like '%ride_pickup_handshakes where id=$1 for update%'")).rows[0].waiting).toBe(people.length);
  } finally {
    await holder.query("commit");
    holder.release();
  }
  return answers!;
}

test("both sides confirming at the same moment verify once and move the ride once", async () => {
  const id = await seedRide([{ person: kid, requester: parent }], { status: "arrived" });
  await startCheck(driver, id);
  const answers = await confirmTogether(id, [driver, parent]);
  expect(answers.map((answer) => answer.status)).toEqual([200, 200]);
  expect(answers.map((answer) => answer.check.check!.status).sort()).toContain("verified");
  expect((await checksOn(id)).map((check) => check.status)).toEqual(["verified"]);
  expect(await statusOf(id)).toBe("picked_up");
  expect(await pickedUp(id)).toHaveLength(1);
});

test("one side double tapping at the same moment confirms once, and finishes once", async () => {
  const id = await seedRide([{ person: kid, requester: parent }], { status: "arrived" });
  await startCheck(driver, id);
  const first = await confirmTogether(id, [driver, driver]);
  expect(first.map((answer) => [answer.status, answer.check.check!.status])).toEqual([[200, "driver_confirmed"], [200, "driver_confirmed"]]);
  const last = await confirmTogether(id, [parent, parent]);
  expect(last.map((answer) => [answer.status, answer.check.check!.status])).toEqual([[200, "verified"], [200, "verified"]]);
  expect((await checksOn(id)).map((check) => check.status)).toEqual(["verified"]);
  expect(await statusOf(id)).toBe("picked_up");
  expect(await pickedUp(id)).toHaveLength(1);
});

test("two starts at the same moment make one check", async () => {
  const id = await seedRide([{ person: kid, requester: parent }]);
  const holder = await pool.connect();
  let answers: Promise<Awaited<ReturnType<typeof startCheck>>[]>;
  try {
    // A check that isn't saved yet: both starts see none, and both try to add one.
    await holder.query("begin");
    await holder.query(
      `insert into ride_pickup_handshakes(ride_id,organization_id,driver_person_id,passenger_person_id,initiated_by_person_id,token_hash,fallback_code_hash,phrase_color,phrase_word,phrase_icon,expires_at)
       values($1,$2,$3,$4,$4,$5,'x','Blue','Kite','K',now()+interval '10 minutes')`,
      [id, org, driver.id, kid, `held-${id}`],
    );
    answers = Promise.all([startCheck(driver, id), startCheck(parent, id)]);
    await expect.poll(async () => (await pool.query("select count(*)::int as waiting from pg_stat_activity where wait_event_type='Lock' and query like '%insert into ride_pickup_handshakes%'")).rows[0].waiting).toBe(2);
  } finally {
    await holder.query("commit");
    holder.release();
  }
  const both = await answers!;
  expect(both.map((answer) => [answer.status, answer.check.check?.word])).toEqual([[200, "Kite"], [200, "Kite"]]);
  expect(await checksOn(id)).toHaveLength(1);
});

test("a check starts only after On My Way, and only where checks are used or a guardian requires one", async () => {
  const id = await seedRide([{ person: kid, requester: parent }], { status: "confirmed" });
  for (const person of [driver, parent]) {
    const early = await startCheck(person, id);
    expect([early.status, early.body]).toEqual([403, notYet]);
  }
  await pool.query("update rides set status='driver_en_route' where id=$1", [id]);
  await setMode("off");
  try {
    const off = await startCheck(driver, id);
    expect([off.status, off.body]).toEqual([403, { error: { code: "not_allowed", message: "This Community Doesn't Use Pickup Checks" } }]);
    expect((await readCheck(driver, id)).check).toEqual({ required: false, mode: "off", riderPersonId: kid, check: null });
    expect(await checksOn(id)).toHaveLength(0);
    await requireVerified(kid, true);
    expect((await startCheck(driver, id)).check).toMatchObject({ required: true, mode: "off", check: { status: "pending" } });
  } finally {
    await requireVerified(kid, false);
    await setMode("recommended");
  }
});

test("there's nothing to confirm before a check starts, and an expired one can be started again", async () => {
  const id = await seedRide([{ person: kid, requester: parent }], { status: "arrived" });
  const none = await confirmCheck(driver, id);
  expect([none.status, none.body]).toEqual([403, NO_CHECK]);
  const old = (await startCheck(driver, id)).check.check!;
  await confirmCheck(driver, id);
  await expireChecks(id);
  expect((await readCheck(parent, id)).check.check).toMatchObject({ id: old.id, status: "expired", theyConfirmed: true });
  const late = await confirmCheck(parent, id);
  expect([late.status, late.body]).toEqual([403, NO_CHECK]);
  expect(await statusOf(id)).toBe("arrived");
  const fresh = (await startCheck(parent, id)).check.check!;
  expect(fresh).toMatchObject({ status: "pending", iConfirmed: false, theyConfirmed: false });
  expect(fresh.id).not.toBe(old.id);
  expect((await checksOn(id)).map((check) => check.status)).toEqual(["expired", "pending"]);
  // A closed check with a status the app doesn't know is never passed through.
  await pool.query("update ride_pickup_handshakes set status='cancelled' where id=$1", [fresh.id]);
  expect((await readCheck(parent, id)).check.check).toMatchObject({ id: fresh.id, status: "expired" });
  expect((await confirmCheck(parent, id)).body).toEqual(NO_CHECK);
});

test("an Idempotency-Key repeat reads the check again and writes nothing", async () => {
  test.skip(!process.env.REDIS_URL, "needs Redis");
  const id = await seedRide([{ person: kid, requester: parent }], { status: "arrived" });
  const [startKey, confirmKey] = [crypto.randomUUID(), crypto.randomUUID()];
  const started = (await startCheck(driver, id, startKey)).check.check!;
  const confirmed = await confirmCheck(driver, id, confirmKey);
  expect((await confirmCheck(driver, id, confirmKey)).body).toEqual(confirmed.body);
  await expireChecks(id);
  expect((await startCheck(driver, id, startKey)).check.check).toMatchObject({ id: started.id, status: "expired" });
  expect((await confirmCheck(driver, id, confirmKey)).check.check).toMatchObject({ id: started.id, status: "expired" });
  expect(await checksOn(id)).toHaveLength(1);
  expect(await checkEvents(id)).toEqual(["started", "confirmed"]);
});

test("a ride that isn't the caller's to check answers like one that doesn't exist", async () => {
  await pool.query("insert into memberships(organization_id,person_id,role,status,membership_source) values($1,$2,'member','active','e2e') on conflict do nothing", [otherOrg, parent.id]);
  const aunt = await seedTrustedAdult("Watching Aunt", parent, true);
  const removed = await seedTrustedAdult("Removed Aunt", parent, true);
  const id = await seedRide([{ person: kid, requester: parent }, { person: neighborKid, requester: neighbor }]);
  // Asked for by a trusted adult who has been removed since.
  const asked = await seedRide([{ person: kid, requester: removed }]);
  await pool.query("update household_delegates set status='revoked',revoked_at=now() where id=$1", [removed.grant]);
  await startCheck(driver, id);
  await startCheck(driver, asked);
  const checkId = (await checksOn(id))[0].id as string;
  const before = [await checksOn(id), await checkEvents(id), await checksOn(asked), await checkEvents(asked)];

  const madeUp = await readCheck(parent, crypto.randomUUID());
  expect([madeUp.status, madeUp.text]).toEqual([404, NOT_FOUND]);
  const tries: [string, Person, string, string?][] = [
    ["another driver", otherDriver, id],
    ["someone not on the ride", await seedPerson("Bystander"), id],
    ["a second family in the carpool", neighbor, id],
    ["a trusted adult who can only see the ride", aunt, id],
    ["a removed trusted adult who asked for it", removed, asked],
    ["another community", outsider, id, otherOrg],
    ["the wrong community header", parent, id, otherOrg],
    ["an ID that isn't one", parent, "nope"],
    ["an ID that doesn't exist", driver, crypto.randomUUID()],
  ];
  for (const [who, person, rideId, organizationId = org] of tries) {
    for (const [what, answer] of [
      ["read", await pickup("GET", person, rideId, { organizationId })],
      ["start", await pickup("POST", person, rideId, { organizationId })],
      ["confirm", await pickup("POST", person, rideId, { organizationId, confirm: true, data: { checkId } })],
    ] as const) expect([answer.status, answer.text], `${who}, ${what}`).toEqual([404, NOT_FOUND]);
  }
  expect([await checksOn(id), await checkEvents(id), await checksOn(asked), await checkEvents(asked)]).toEqual(before);
});

test("the pickup check routes need an app session, so a website or Support View cookie gets nothing", async () => {
  const id = await seedRide([{ person: kid, requester: parent }]);
  const web = (await seedWebSession(parent.account)).token;
  const cookie = `bw_session=${web}`;
  for (const [method, path] of [["GET", checkPath(id)], ["POST", checkPath(id)], ["POST", `${checkPath(id)}/confirm`]]) {
    const call = (headers: Record<string, string>) => api.fetch(path, { method, headers });
    for (const headers of [{}, { cookie }, { cookie: `${cookie}; bw_support=anything` }, bearer(web)] as Record<string, string>[]) {
      expect((await call({ ...headers, "x-bandwagon-organization": org })).status(), `${method} ${path}`).toBe(401);
    }
    expect((await call(bearer(parent.token))).status(), `${method} ${path}`).toBe(400);
  }
  expect(await checksOn(id)).toHaveLength(0);
});

/** The ride is in this person's overview, so only the pickup check's own rule can turn them away. */
async function seesRide(person: Person, rideId: string) {
  const res = await api.get("/api/v1/dashboard", { headers: inCommunity(person) });
  return ((await res.json()).dashboard.rides as { id: string }[]).some((ride) => ride.id === rideId);
}

for (const [who, mayViewRides, change] of [
  ["was removed", true, "status='revoked',revoked_at=now()"],
  ["is paused", true, "status='paused'"],
  ["can't see ride details", false, ""],
] as const) {
  test(`a trusted adult who asked for the ride and ${who} can't use its check, though their own child is on it`, async () => {
    const aunt = await seedTrustedAdult(`Asking Aunt ${who}`, parent, mayViewRides);
    const auntKid = await seedChild(`Asking Aunt ${who} Kid`, aunt);
    const id = await seedRide([{ person: kid, requester: aunt }, { person: auntKid, requester: aunt }], { status: "arrived" });
    const key = crypto.randomUUID();
    await startCheck(driver, id);
    await confirmCheck(driver, id);
    if (change) await pool.query(`update household_delegates set ${change} where id=$1`, [aunt.grant]);
    expect(await seesRide(aunt, id)).toBe(true);
    const before = [await checksOn(id), await checkEvents(id)];
    for (const [what, answer] of [["read", await readCheck(aunt, id)], ["start", await startCheck(aunt, id, key)], ["confirm", await confirmCheck(aunt, id)]] as const) {
      expect([answer.status, answer.text], what).toEqual([404, NOT_FOUND]);
    }
    expect([await checksOn(id), await checkEvents(id)]).toEqual(before);
    expect(await statusOf(id)).toBe("arrived");
  });
}

test("a repeat by someone who has lost the rider since answers like a ride that doesn't exist", async () => {
  test.skip(!process.env.REDIS_URL, "needs Redis");
  const aunt = await seedTrustedAdult("Repeating Aunt", parent, true);
  const auntKid = await seedChild("Repeating Aunt Kid", aunt);
  const id = await seedRide([{ person: kid, requester: aunt }, { person: auntKid, requester: aunt }], { status: "arrived" });
  const [startKey, confirmKey] = [crypto.randomUUID(), crypto.randomUUID()];
  // While she may see the ride, she may use its check.
  expect((await startCheck(aunt, id, startKey)).status).toBe(200);
  expect((await confirmCheck(aunt, id, confirmKey)).check.check).toMatchObject({ myRole: "rider", iConfirmed: true });
  await pool.query("update household_delegates set status='revoked',revoked_at=now() where id=$1", [aunt.grant]);
  for (const again of [await startCheck(aunt, id, startKey), await confirmCheck(aunt, id, confirmKey)]) expect([again.status, again.text]).toEqual([404, NOT_FOUND]);
});

test("the first rider, adult or student, and a guardian who didn't ask can each confirm", async () => {
  const adult = await seedPerson("Adult Rider");
  const student = await seedPerson("Student Rider");
  await pool.query("update people set person_type='minor',age_band='13_17' where id=$1", [student.id]);
  const second = await seedPerson("Second Guardian");
  await pool.query("insert into guardian_relationships(guardian_person_id,minor_person_id,can_manage_profile,can_approve_rides) values($1,$2,true,false)", [second.id, kid]);
  try {
    for (const [who, rider, requester] of [[adult, adult.id, adult], [student, student.id, student], [second, kid, parent]] as const) {
      const id = await seedRide([{ person: rider, requester }]);
      expect((await startCheck(who, id)).status).toBe(200);
      expect((await confirmCheck(who, id)).check.check).toMatchObject({ myRole: "rider", iConfirmed: true });
    }
  } finally {
    await pool.query("delete from guardian_relationships where guardian_person_id=$1", [second.id]);
  }
});

test("a start after the check is verified answers that check and writes nothing", async () => {
  const id = await seedRide([{ person: kid, requester: parent }]);
  await startCheck(driver, id);
  await confirmCheck(driver, id);
  const verified = (await confirmCheck(parent, id)).check.check!;
  const before = [await checksOn(id), await checkEvents(id)];
  for (const person of [parent, driver]) expect((await startCheck(person, id)).check.check).toMatchObject({ id: verified.id, status: "verified" });
  expect((await readCheck(parent, id)).check.check).toEqual(verified);
  expect([await checksOn(id), await checkEvents(id)]).toEqual(before);
});

test("a start after pickup says when a check works", async () => {
  for (const status of ["picked_up", "completed"]) {
    const id = await seedRide([{ person: kid, requester: parent }], { status });
    const late = await startCheck(driver, id);
    expect([late.status, late.body], status).toEqual([403, notYet]);
  }
});

test("a confirm counts only for the ride's newest check, and any other ID gets one answer", async () => {
  const id = await seedRide([{ person: kid, requester: parent }], { status: "arrived" });
  const elsewhere = await seedRide([{ person: neighborKid, requester: neighbor }], { status: "arrived" });
  const other = (await startCheck(driver, elsewhere)).check.check!;
  const old = (await startCheck(driver, id)).check.check!;
  await expireChecks(id);
  const fresh = (await startCheck(parent, id)).check.check!;
  expect(fresh.id).not.toBe(old.id);

  const state = async () => [await checksOn(id), await checkEvents(id), await checksOn(elsewhere), await checkEvents(elsewhere), await statusOf(id)];
  const nothingFrom = async (when: string) => {
    const before = await state();
    for (const person of [driver, parent]) {
      for (const [which, checkId] of [["an older check", old.id], ["another ride's check", other.id], ["a made up ID", crypto.randomUUID()]]) {
        const answer = await confirmId(person, id, checkId);
        expect([answer.status, answer.text], `${which}, ${when}`).toEqual([400, CHANGED]);
      }
    }
    expect(await state()).toEqual(before);
  };
  await nothingFrom("while the newest is open");

  // The newest one still works, in either letter case, and a double tap answers the same.
  const first = await confirmId(driver, id, fresh.id.toUpperCase());
  expect(first.check.check).toMatchObject({ id: fresh.id, status: "driver_confirmed", iConfirmed: true });
  const again = await confirmId(driver, id, fresh.id);
  expect([again.status, again.check]).toEqual([200, first.check]);
  await nothingFrom("once one side has confirmed");
  expect((await confirmId(parent, id, fresh.id)).check.check).toMatchObject({ id: fresh.id, status: "verified" });
  const done = await state();
  expect((await confirmId(driver, id, fresh.id)).check.check).toMatchObject({ id: fresh.id, status: "verified" });
  expect(await state()).toEqual(done);
  await nothingFrom("once it's verified");
});

test("a confirm without exactly one well formed check ID is bad input", async () => {
  const id = await seedRide([{ person: kid, requester: parent }], { status: "arrived" });
  const checkId = (await startCheck(driver, id)).check.check!.id;
  const before = [await checksOn(id), await checkEvents(id)];
  for (const data of [undefined, {}, { checkId: "nope" }, { checkId: null }, { checkId, rideId: id }]) {
    const answer = await pickup("POST", driver, id, { confirm: true, data });
    expect([answer.status, answer.body], JSON.stringify(data)).toEqual([400, BAD_INPUT]);
  }
  expect([await checksOn(id), await checkEvents(id)]).toEqual(before);
});

test("the answer says which rider the check vouches for, the first one in a carpool", async () => {
  const student = await seedPerson("First Rider");
  await pool.query("update people set person_type='minor',age_band='13_17' where id=$1", [student.id]);
  await pool.query("insert into guardian_relationships(guardian_person_id,minor_person_id,can_manage_profile,can_approve_rides) values($1,$2,true,true)", [parent.id, student.id]);
  try {
    const id = await seedRide([{ person: student.id, requester: parent }, { person: neighborKid, requester: neighbor }]);
    const everyone = [driver, parent, student];
    for (const person of everyone) expect((await readCheck(person, id)).check).toMatchObject({ riderPersonId: student.id, check: null });
    for (const person of everyone) expect((await startCheck(person, id)).check.riderPersonId).toBe(student.id);
    for (const person of everyone) expect((await confirmCheck(person, id)).check.riderPersonId).toBe(student.id);
    for (const person of everyone) expect((await readCheck(person, id)).check).toMatchObject({ riderPersonId: student.id, check: { status: "verified" } });
  } finally {
    await pool.query("delete from guardian_relationships where minor_person_id=$1", [student.id]);
  }
});

/** Every answer, or an error in words when 15 seconds aren't enough. */
async function allAnswer<T>(calls: Promise<T>[]): Promise<T[]> {
  let timer: NodeJS.Timeout | undefined;
  const stuck = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error("Not every confirm answered within 15 seconds")), 15_000); });
  try {
    return await Promise.race([Promise.all(calls), stuck]);
  } finally {
    clearTimeout(timer);
  }
}

// Called in this process, so the calls overlap and share one pool of connections.
for (const [checks, each] of [[1, 12], [4, 4]] as const) {
  test(`${checks * each} confirms at once on ${checks} ${checks === 1 ? "check" : "checks"} all answer, and each check is verified once`, async () => {
    const actor = (person: Person) => ({ personId: person.id }) as Parameters<typeof confirmPickupHandshake>[0];
    const rides: { id: string; check: string }[] = [];
    for (let i = 0; i < checks; i++) {
      const id = await seedRide([{ person: kid, requester: parent }], { status: "arrived" });
      rides.push({ id, check: (await startPickupHandshake(actor(driver), id)).id });
    }
    const answers = await allAnswer(rides.flatMap(({ check }) => Array.from({ length: each }, (_, i) => confirmPickupHandshake(actor(i % 2 ? parent : driver), check))));
    expect(answers).toHaveLength(checks * each);
    for (const { id, check } of rides) {
      expect(answers.filter((answer) => answer.id === check).map((answer) => answer.status)).toContain("verified");
      expect((await checksOn(id)).map((row) => row.status)).toEqual(["verified"]);
      expect(await statusOf(id)).toBe("picked_up");
      expect(await pickedUp(id)).toHaveLength(1);
    }
  });
}

// ---- Apple Wallet ----

const WALLET_OFF = { error: { code: "not_allowed", message: "Wallet Passes Are Not Turned On for This Server Yet" } };
const NO_CODE = { error: { code: "not_allowed", message: "This Pass Has Been Used or Its Ride Is Over" } };
const TICKET_URL = /\/api\/wallet-pass\/([A-Za-z0-9_-]{43})$/;

const walletPath = (rideId: string, personId: string) => `/api/v1/rides/${rideId}/passes/${personId}/wallet-link`;
const askServer = (person: Person, rideId: string, personId: string, organizationId = org) =>
  api.post(walletPath(rideId, personId), { headers: inCommunity(person, organizationId) });

let chain: ReturnType<typeof makeWalletChain> | undefined;
test.afterAll(() => chain?.remove());

/** Runs with settings of this process changed, and puts them back. */
async function withSettings<T>(settings: Record<string, string>, work: () => Promise<T>): Promise<T> {
  const saved = Object.fromEntries(Object.keys(settings).map((name) => [name, process.env[name]]));
  Object.assign(process.env, settings);
  try {
    return await work();
  } finally {
    for (const [name, value] of Object.entries(saved)) if (value === undefined) delete process.env[name]; else process.env[name] = value;
  }
}

/**
 * Asks for a link in this process, with Wallet passes turned on. The test server has them off, and its
 * download route needs no setting, so a link made here is opened there, through the site's own middleware.
 */
async function askForLink(person: Person, rideId: string, personId: string, organizationId = org) {
  chain ??= makeWalletChain();
  const res = await withSettings(chain.settings, () => walletLinkRoute(
    new Request(`${baseURL}${walletPath(rideId, personId)}`, { method: "POST", headers: inCommunity(person, organizationId) }),
    { params: Promise.resolve({ id: rideId, personId }) },
  ));
  const text = await res.text();
  return { status: res.status, text, body: JSON.parse(text) };
}
async function linkFor(person: Person, rideId: string, personId: string) {
  const { status, text, body } = await askForLink(person, rideId, personId);
  expect(status, text).toBe(200);
  expect(walletLinkResponse.parse(body)).toEqual(body);
  const ticket = (body.url as string).match(TICKET_URL)![1];
  return { url: body.url as string, expiresAt: body.expiresAt as string, ticket, path: `/api/wallet-pass/${ticket}` };
}
const keptAs = (ticket: string) => `wallet-pass:${crypto.createHash("sha256").update(ticket).digest("hex")}`;

async function expectGone(path: string, method = "GET") {
  const res = await api.fetch(path, { method, maxRedirects: 0 });
  expect([res.status(), (await res.body()).length, res.headers()["cache-control"], res.headers()["set-cookie"]], `${method} ${path}`).toEqual([404, 0, "no-store", undefined]);
}

test.describe("Wallet passes", () => {
  test.skip(!process.env.REDIS_URL || Boolean(noWalletTools), `needs Redis, openssl and python3${noWalletTools ? ` (${noWalletTools})` : ""}`);

  test("a link gives the rider's own pass once, to a browser with no sign-in, and it names no one", async () => {
    const event = await pool.query("insert into events(organization_id,title,starts_at) values($1,$2,now()) returning id", [org, `Secret Practice ${runId}`]);
    const id = await seedRide([{ person: kid, requester: parent }], { event: event.rows[0].id });
    const pickup = (await pool.query("select scheduled_pickup_at from rides where id=$1", [id])).rows[0].scheduled_pickup_at as Date;
    const written = (time: Date) => time.toISOString().replace(/\.\d+Z$/, "Z");
    const link = await linkFor(parent, id.toUpperCase(), kid.toUpperCase());
    expect(link.url).toBe(`${platformOrigin()}${link.path}`);
    expect(Math.abs(Date.parse(link.expiresAt) - Date.now() - 60_000)).toBeLessThan(5_000);

    // Looking isn't taking.
    const headers = { "content-type": "application/vnd.apple.pkpass", "content-disposition": 'attachment; filename="ride-pass.pkpass"', "cache-control": "no-store", "x-content-type-options": "nosniff" };
    for (let i = 0; i < 2; i++) {
      const looked = await api.head(link.path, { maxRedirects: 0 });
      expect([looked.status(), (await looked.body()).length]).toEqual([200, 0]);
      expect(looked.headers()).toMatchObject(headers);
    }
    const got = await api.get(link.path, { maxRedirects: 0 });
    expect(got.status()).toBe(200);
    expect(got.headers()).toMatchObject(headers);
    expect(got.headers()["set-cookie"]).toBeUndefined();
    expect(got.headers()["content-security-policy"]).toBeUndefined();
    await expectGone(link.path);
    await expectGone(link.path, "HEAD");

    const inside = unzipWithPython(await got.body());
    expect(chain!.verifies(inside.signature, inside["manifest.json"])).toBe(true);
    const pass = JSON.parse(inside["pass.json"].toString("utf8"));
    const code = await codeOf(parent, id);
    expect(pass.barcodes).toEqual([expect.objectContaining({ message: code })]);
    expect([pass.relevantDates, pass.expirationDate]).toEqual([[{ date: written(pickup) }], written(new Date(pickup.getTime() + 12 * 3_600_000))]);
    expect(pass.generic.secondaryFields).toBeUndefined();
    expect(inside["pass.json"].toString("utf8")).not.toMatch(new RegExp(`${runId}|Secret|Kid|Parent|Honda|${kid}|${id}`, "i"));
    // A number that's the same for this pass every time, and isn't the code, its hash or an ID.
    const row = (await pool.query("select id,code_hash from ride_passes where ride_id=$1", [id])).rows[0];
    expect(pass.serialNumber).toMatch(/^[0-9a-f]{32}$/);
    expect(row.code_hash).not.toContain(pass.serialNumber);
    expect(row.id.replaceAll("-", "")).not.toBe(pass.serialNumber);
    const again = unzipWithPython(await (await api.get((await linkFor(parent, id, kid)).path)).body());
    expect(JSON.parse(again["pass.json"].toString("utf8")).serialNumber).toBe(pass.serialNumber);
    expect((await scan(driver, pass.barcodes[0].message)).body.result).toBe("checked_in");
  });

  test("two browsers at the same moment get one pass between them", async () => {
    const id = await seedRide([{ person: kid, requester: parent }]);
    const { path } = await linkFor(parent, id, kid);
    const statuses = (await Promise.all(Array.from({ length: 6 }, () => api.get(path)))).map((res) => res.status());
    expect(statuses.sort()).toEqual([200, 404, 404, 404, 404, 404]);
  });

  test("a link is over after 60 seconds, and only a hash of its ticket is kept", async () => {
    const redis = (await connectedRedis())!;
    const id = await seedRide([{ person: kid, requester: parent }]);
    const { path, ticket } = await linkFor(parent, id, kid);
    const left = await redis.ttl(keptAs(ticket));
    expect(left).toBeGreaterThan(50);
    expect(left).toBeLessThanOrEqual(60);
    expect(await redis.keys(`*${ticket}*`)).toEqual([]);
    await redis.pexpire(keptAs(ticket), 1);
    await expect.poll(() => redis.exists(keptAs(ticket))).toBe(0);
    await expectGone(path);
  });

  test("a made-up or misshapen ticket is an empty 404", async () => {
    for (const ticket of [crypto.randomBytes(32).toString("base64url"), "x", "a".repeat(42), "a".repeat(44), `${"a".repeat(42)}.`, "%00".repeat(43), keptAs("x"), `${"a".repeat(42)}%2F`]) {
      await expectGone(`/api/wallet-pass/${ticket}`);
      await expectGone(`/api/wallet-pass/${ticket}`, "HEAD");
    }
  });

  test("a family's riders are numbered in the order their passes are listed", async () => {
    const second = await seedChild("Another Kid", parent);
    const id = await seedRide([{ person: kid, requester: parent }, { person: second, requester: parent }, { person: neighborKid, requester: neighbor }], { pickup: "null" });
    const listed = (await passes(parent, id)).passes.map((pass) => pass.personId);
    expect(listed).toHaveLength(2);
    for (const [index, personId] of listed.entries()) {
      const pass = JSON.parse(unzipWithPython(await (await api.get((await linkFor(parent, id, personId)).path)).body())["pass.json"].toString("utf8"));
      expect(pass.generic.secondaryFields[0].value).toBe(`Rider ${index + 1} of 2`);
      expect([pass.relevantDates, pass.expirationDate, pass.generic.auxiliaryFields]).toEqual([undefined, undefined, undefined]);
    }
  });

  test("an all-day event's start is never written as the pickup time", async () => {
    const event = await seedAllDayEvent();
    const id = await seedRide([{ person: kid, requester: parent }], { pickup: "null", event: event.id });
    const pass = JSON.parse(unzipWithPython(await (await api.get((await linkFor(parent, id, kid)).path)).body())["pass.json"].toString("utf8"));
    expect([pass.relevantDates, pass.generic.auxiliaryFields]).toEqual([undefined, undefined]);
    expect(pass.expirationDate).toBe(new Date(Date.parse(event.startsAt) + 36 * 3_600_000).toISOString().replace(".000Z", "Z"));
  });

  test("someone who may not show a pass can't make a link to it", async () => {
    await pool.query("insert into memberships(organization_id,person_id,role,status,membership_source) values($1,$2,'member','active','e2e') on conflict do nothing", [otherOrg, parent.id]);
    const noDetails = await seedTrustedAdult("Wallet No Details", parent, false);
    const removed = await seedTrustedAdult("Wallet Removed", parent, true);
    const id = await seedRide([{ person: kid, requester: parent }, { person: neighborKid, requester: neighbor }]);
    expect((await askForLink(removed, id, kid)).status).toBe(200);
    await pool.query("update household_delegates set status='revoked',revoked_at=now() where id=$1", [removed.grant]);
    const tries: [string, Person, string, string, string?][] = [
      ["the driver", driver, id, kid],
      ["another driver", otherDriver, id, kid],
      ["another family in the carpool", neighbor, id, kid],
      ["a family asking for the other rider", parent, id, neighborKid],
      ["a trusted adult without ride details", noDetails, id, kid],
      ["a removed trusted adult", removed, id, kid],
      ["a member of another community", outsider, id, kid, otherOrg],
      ["the wrong community header", parent, id, kid, otherOrg],
      ["a ride that doesn't exist", parent, crypto.randomUUID(), kid],
      ["a ride ID that isn't one", parent, "nope", kid],
      ["a person who doesn't exist", parent, id, crypto.randomUUID()],
      ["a person ID that isn't one", parent, id, "nope"],
    ];
    for (const [who, person, rideId, personId, organizationId] of tries) {
      const answer = await askForLink(person, rideId, personId, organizationId);
      expect([answer.status, answer.text], who).toEqual([404, NOT_FOUND]);
    }
    expect((await askForLink(outsider, id, kid)).status).toBe(403);
    // An app session can't be in Support View, so this asks the library itself.
    const support = { supportMode: true, personId: parent.id, organizationIds: [org] } as unknown as SessionIdentity;
    await expect(getRidePassFor(support, id, kid, org)).rejects.toThrow("Support View cannot open or use ride passes");
  });

  /** The audit rows for links made to this ride's passes. */
  const linkRecords = async (rideId: string) =>
    (await pool.query("select * from audit_events where action='wallet_pass.link_created' and target_id=$1", [rideId])).rows;

  test("a link that's made leaves one audit row with the caller, the ride and the rider, and nothing secret", async () => {
    // Their own links, because the hour's 20 are counted for each account.
    const rider = await seedPerson("Link Maker");
    const id = await seedRide([{ person: rider.id, requester: rider }]);
    expect((await askForLink(neighbor, id, rider.id)).status).toBe(404);
    expect((await askForLink(driver, id, rider.id)).status).toBe(404);
    expect(await linkRecords(id)).toEqual([]);
    const { ticket, path } = await linkFor(rider, id.toUpperCase(), rider.id.toUpperCase());
    const records = await linkRecords(id);
    expect(records).toHaveLength(1);
    expect(records[0]).toMatchObject({ organization_id: org, actor_person_id: rider.id, on_behalf_of_person_id: null, action: "wallet_pass.link_created", target_type: "ride", target_id: id, metadata: { riderPersonId: rider.id } });
    expect(Object.keys(records[0].metadata)).toEqual(["riderPersonId"]);
    const { serialNumber } = JSON.parse(unzipWithPython(await (await api.get(path)).body())["pass.json"].toString("utf8"));
    const row = (await pool.query("select code_hash from ride_passes where ride_id=$1", [id])).rows[0];
    for (const secret of [ticket, keptAs(ticket), serialNumber, row.code_hash, (await codeOf(rider, id)).split("#p=")[1], name("Link Maker")]) expect(JSON.stringify(records)).not.toContain(secret);

    // No link, no row.
    await scan(driver, await codeOf(rider, id));
    expect((await askForLink(rider, id, rider.id)).status).toBe(403);
    expect(await linkRecords(id)).toHaveLength(1);
  });

  test("a link still comes when its audit row can't be written, and the failure is reported", async () => {
    const rider = await seedPerson("Link Keeper");
    const id = await seedRide([{ person: rider.id, requester: rider }]);
    const route = "/api/v1/rides/[id]/passes/[personId]/wallet-link";
    const db = getDb()!;
    const realQuery = db.query;
    db.query = ((sql: string, values: unknown[]) =>
      String(sql).includes("wallet_pass.link_created")
        ? Promise.reject(new Error("The audit row wasn't saved"))
        : (realQuery as (sql: string, values: unknown[]) => unknown).call(db, sql, values)) as unknown as typeof db.query;
    let link: Awaited<ReturnType<typeof linkFor>>;
    try {
      link = await linkFor(rider, id, rider.id);
    } finally {
      db.query = realQuery;
    }
    expect((await api.get(link.path)).status()).toBe(200);
    expect(await linkRecords(id)).toEqual([]);
    const reports = (await pool.query("delete from application_errors where route_path=$1 returning message", [route])).rows;
    expect(reports.map((row) => row.message)).toEqual(["The audit row wasn't saved"]);
  });

  test("a used pass or one for a ride that's over has no link", async () => {
    const id = await seedRide([{ person: kid, requester: parent }, { person: neighborKid, requester: neighbor }]);
    expect((await checkOff(driver, id, kid)).body.result).toBe("checked_in");
    const used = await askForLink(parent, id, kid);
    expect([used.status, used.body]).toEqual([403, NO_CODE]);
    const over = await seedRide([{ person: kid, requester: parent }], { status: "cancelled" });
    const ended = await askForLink(parent, over, kid);
    expect([ended.status, ended.body]).toEqual([403, NO_CODE]);
  });

  test("a pass already on a phone is refused by the scan once its ride is over", async () => {
    const id = await seedRide([{ person: kid, requester: parent }]);
    const pass = JSON.parse(unzipWithPython(await (await api.get((await linkFor(parent, id, kid)).path)).body())["pass.json"].toString("utf8"));
    await pool.query("update rides set status='cancelled' where id=$1", [id]);
    expect((await scan(driver, pass.barcodes[0].message)).body).toEqual(refused("ride_over"));
  });

  test("20 links an hour for each account", async () => {
    const eager = await seedPerson("Eager");
    const id = await seedRide([{ person: eager.id, requester: eager }]);
    // The limit counts by clock hour. Don't start in the last seconds of one.
    const secondsLeft = 3600 - (Date.now() / 1000) % 3600;
    if (secondsLeft < 20) await new Promise((resolve) => setTimeout(resolve, (secondsLeft + 0.5) * 1000));
    for (let i = 0; i < 20; i++) expect((await askForLink(eager, id, eager.id)).status).toBe(200);
    const over = await askForLink(eager, id, eager.id);
    expect([over.status, over.body.error.code]).toEqual([429, "too_many_requests"]);
  });

  test("a Redis that fails is a problem to try again, and what's reported holds no ticket, bytes or code", async () => {
    const redis = (await connectedRedis())!;
    const id = await seedRide([{ person: kid, requester: parent }]);
    const realSet = redis.set;
    const tried: string[] = [];
    redis.set = ((key: string, value: Buffer) => {
      tried.push(key);
      return Promise.reject(Object.assign(new Error(`failed on ${key} ${value.toString("latin1")}`), { command: { name: "set", args: [key, value] } }));
    }) as unknown as typeof redis.set;
    let answer: Awaited<ReturnType<typeof askForLink>>;
    try {
      answer = await askForLink(parent, id, kid);
    } finally {
      redis.set = realSet;
    }
    expect([answer.status, answer.body]).toEqual([500, { error: { code: "server_problem", message: "Something went wrong. Try again." } }]);
    expect(tried).toHaveLength(1);
    expect(await linkRecords(id)).toEqual([]);
    const reports = (await pool.query("select message,last_stack,route_path from application_errors where route_path=$1", ["/api/v1/rides/[id]/passes/[personId]/wallet-link"])).rows;
    expect(reports.map((row) => row.message)).toEqual(["The Wallet pass couldn't be kept for its link"]);
    expect(JSON.stringify(reports)).not.toMatch(/wallet-pass:|#p=|PK\\u0003|pass\.json/);
    await pool.query("delete from application_errors where route_path=$1", ["/api/v1/rides/[id]/passes/[personId]/wallet-link"]);
  });

  test("the passes answer says the server can make a Wallet pass when it can", async () => {
    const id = await seedRide([{ person: kid, requester: parent }]);
    chain ??= makeWalletChain();
    const res = await withSettings(chain.settings, () => passesRoute(new Request(`${baseURL}/api/v1/rides/${id}/passes`, { headers: inCommunity(parent) }), { params: Promise.resolve({ id }) }));
    expect((await res.json()).walletReady).toBe(true);
    expect((await passes(parent, id)).walletReady).toBe(false);
  });
});

test("a server without the settings makes no link, whoever asks", async () => {
  const id = await seedRide([{ person: kid, requester: parent }]);
  for (const person of [parent, driver]) {
    const res = await askServer(person, id, kid);
    expect([res.status(), await res.json()]).toEqual([403, WALLET_OFF]);
  }
});

test("the Wallet link route needs an app session and a community", async () => {
  const id = await seedRide([{ person: kid, requester: parent }]);
  const web = (await seedWebSession(parent.account)).token;
  const cookie = `bw_session=${web}`;
  const call = (headers: Record<string, string>) => api.post(walletPath(id, kid), { headers });
  for (const headers of [{}, { cookie }, { cookie: `${cookie}; bw_support=anything` }, bearer(web)] as Record<string, string>[]) expect((await call({ ...headers, "x-bandwagon-organization": org })).status()).toBe(401);
  expect((await call(bearer(parent.token))).status()).toBe(400);
  const wrongMethod = await api.get(walletPath(id, kid), { headers: inCommunity(parent) });
  expect([wrongMethod.status(), (await wrongMethod.json()).error.code]).toEqual([400, "bad_request"]);
});
