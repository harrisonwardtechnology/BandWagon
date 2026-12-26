import crypto from "node:crypto";
import { test, expect, request, type APIRequestContext } from "@playwright/test";
import { dashboardResponse } from "../src/lib/api-v1/schemas";
import { bearer, createV1Seeds } from "./v1-seeds";

// One ride from asking to Complete, through public routes only. Accounts, communities, events and cleared drivers are
// seeded in the database, and nothing about a ride is. Request API only: these tests never open a browser page, and
// they pass with the app gate open or closed.
const baseURL = process.env.E2E_BASE_URL || "http://127.0.0.1:3000";
const runId = `e2e-v1-whole-${Date.now()}-${crypto.randomBytes(4).toString("hex")}`;
const name = (who: string) => `${who} ${runId}`;

test.skip(!process.env.DATABASE_URL || !(process.env.AUTH_SECRET || process.env.DATA_ENCRYPTION_KEY), "DATABASE_URL and AUTH_SECRET are required");

const seeds = createV1Seeds();
const { pool, createdPeople, personIdFor, seedOrganization, seedAccount, seedAppSession, seedWebSession, seedEvent } = seeds;

type Person = { account: string; id: string; name: string };
type Community = { id: string; event: string };

let api: APIRequestContext;
let community: Community, checkedCommunity: Community, elsewhere: Community;

async function seedCommunity(slug: string): Promise<Community> {
  const id = await seedOrganization(`${runId}-${slug}`);
  return { id, event: await seedEvent(id, name(`Practice ${slug}`)) };
}

async function seedPerson(who: string, organizationId: string): Promise<Person> {
  const account = await seedAccount(name(who), organizationId);
  return { account, id: await personIdFor(account), name: name(who) };
}

async function seedDriver(who: string, organizationId: string) {
  const driver = await seedPerson(who, organizationId);
  await pool.query("insert into driver_profiles(person_id,default_capacity,status) values($1,4,'active')", [driver.id]);
  await pool.query("insert into driver_organization_settings(organization_id,driver_person_id,status) values($1,$2,'active')", [organizationId, driver.id]);
  return driver;
}

async function seedChild(guardian: Person, organizationId: string): Promise<Pick<Person, "id" | "name">> {
  const child = `${guardian.name} Child`;
  const id = (await pool.query("insert into people(household_id,display_name,person_type,age_band,status) select household_id,$1,'minor','13_17','active' from people where id=$2 returning id", [child, guardian.id])).rows[0].id as string;
  createdPeople.push(id);
  await pool.query("insert into guardian_relationships(guardian_person_id,minor_person_id) values($1,$2)", [guardian.id, id]);
  await pool.query("insert into guardian_consents(guardian_person_id,minor_person_id,consent_type) values($1,$2,'platform_minor_use')", [guardian.id, id]);
  await pool.query("insert into memberships(organization_id,person_id,role,status,membership_source) values($1,$2,'member','active','e2e')", [organizationId, id]);
  return { id, name: child };
}

test.beforeAll(async () => {
  api = await request.newContext({ baseURL });
  // Pickups aren't checked in a seeded community unless it says so.
  community = await seedCommunity("a");
  elsewhere = await seedCommunity("b");
  checkedCommunity = await seedCommunity("c");
  await pool.query("update organizations set pickup_verification_mode='required' where id=$1", [checkedCommunity.id]);
});

test.afterAll(async () => {
  await seeds.remove();
  await pool.end();
  await api?.dispose();
  // The server's own database and Redis clients stay open: another spec can run in this process next.
});

// ---- The same person on the phone or on the website ----

/** What both the app's overview and the website's dashboard say about the one ride a person has. */
type Seen = {
  request: { id: string; status: string; offers: { id: string; driverName: string; status: string }[] } | null;
  ride: { id: string; status: string; driverName: string } | null;
  /** Other families' requests waiting for a driver. */
  open: string[];
};
type RideCard = { role: string; passengerNames: string[]; nextStatuses: string[]; pickupVerificationRequired: boolean | null };

/** One person's way in. Each action answers with what that person sees next, and fails the test when it's refused. */
type Client = {
  ask(passengerId: string, eventId: string): Promise<Seen>;
  offer(requestId: string): Promise<Seen>;
  accept(requestId: string, offerId: string): Promise<Seen>;
  move(rideId: string, toStatus: string): Promise<Seen>;
  look(): Promise<Seen>;
};

const only = <T>(rows: T[]): T | null => {
  expect(rows.length).toBeLessThan(2);
  return rows[0] ?? null;
};

const inCommunity = (token: string, organizationId: string) => ({ ...bearer(token), "x-bandwagon-organization": organizationId });

async function onThePhone(person: Person, organizationId: string) {
  const headers = inCommunity((await seedAppSession(person.account)).token, organizationId);
  const post = (path: string, data?: unknown) => api.post(path, { headers, data });
  const overview = async () => {
    const res = await api.get("/api/v1/dashboard", { headers });
    expect(res.status(), await res.text()).toBe(200);
    const body = await res.json();
    expect(dashboardResponse.parse(body)).toEqual(body);
    return body.dashboard;
  };
  const seen = async (): Promise<Seen> => {
    const { requests, rides, openRequests } = await overview();
    const asked = only<NonNullable<Seen["request"]>>(requests);
    const ride = only<NonNullable<Seen["ride"]>>(rides);
    return {
      request: asked && { id: asked.id, status: asked.status, offers: asked.offers.map(({ id, driverName, status }) => ({ id, driverName, status })) },
      ride: ride && { id: ride.id, status: ride.status, driverName: ride.driverName },
      open: openRequests.map((row: { id: string }) => row.id),
    };
  };
  const act = async (path: string, data?: unknown) => {
    const res = await post(path, data);
    expect(res.status(), await res.text()).toBe(200);
    // Every ride action answers with the overview as it is now.
    expect(await res.json()).toEqual({ dashboard: await overview() });
    return seen();
  };
  return {
    ask: (passengerPersonId: string, eventId: string) => act("/api/v1/ride-requests", { passengerPersonId, eventId, direction: "to_event" }),
    offer: (requestId: string) => act(`/api/v1/ride-requests/${requestId}/offers`, { seatsOffered: 3 }),
    accept: (requestId: string, offerId: string) => act(`/api/v1/ride-requests/${requestId}/offers/${offerId}/accept`),
    move: (rideId: string, toStatus: string) => act(`/api/v1/rides/${rideId}/status`, { toStatus }),
    look: seen,
    post,
    overview,
    /** The person's one ride, with the buttons the app would draw. */
    card: async () => only<RideCard>((await overview()).rides),
  };
}

async function onTheWebsite(person: Person, organizationId: string): Promise<Client> {
  const headers = { cookie: `bw_session=${(await seedWebSession(person.account)).token}` };
  const look = async (): Promise<Seen> => {
    const res = await api.get("/api/product", { headers });
    expect(res.status(), await res.text()).toBe(200);
    const { requests, rides, openRequests } = (await res.json()).dashboard;
    const asked = only<NonNullable<Seen["request"]>>(requests);
    const ride = only<{ id: string; status: string; driver_name: string }>(rides);
    return {
      request: asked && { id: asked.id, status: asked.status, offers: asked.offers.map(({ id, driverName, status }) => ({ id, driverName, status })) },
      ride: ride && { id: ride.id, status: ride.status, driverName: ride.driver_name },
      open: openRequests.map((row: { id: string }) => row.id),
    };
  };
  const act = async (data: Record<string, unknown>) => {
    const res = await api.post("/api/product", { headers, data });
    expect(res.status(), await res.text()).toBe(200);
    return look();
  };
  return {
    ask: (passengerPersonId, eventId) => act({ action: "create_request", organizationId, eventId, passengerPersonId, direction: "to_event", seatsNeeded: 1 }),
    offer: (rideRequestId) => act({ action: "offer_ride", rideRequestId, seatsOffered: 3 }),
    accept: (rideRequestId, offerId) => act({ action: "accept_offer", rideRequestId, offerId }),
    move: (rideId, toStatus) => act({ action: "transition_ride", rideId, toStatus }),
    look,
  };
}

// ---- The ride ----

const RIDE_DAY = ["driver_en_route", "arrived", "picked_up", "completed"] as const;
type Step = "ask" | "offer" | "accept" | (typeof RIDE_DAY)[number];
type Ids = { requestId?: string; offerId?: string; rideId?: string };

/**
 * Takes one ride through these steps. After each one, both people have to see the same ride where they are.
 * `before` runs just before a step that would work, and `after` just after it.
 */
async function wholeRide(
  { family, driver, driverName, childId, eventId, before, after }:
  { family: Client; driver: Client; driverName: string; childId: string; eventId: string; before?: (step: Step, ids: Ids) => Promise<void>; after?: (step: Step) => Promise<void> },
  days: readonly (typeof RIDE_DAY)[number][] = RIDE_DAY,
) {
  const nothing: Seen = { request: null, ride: null, open: [] };
  expect([await family.look(), await driver.look()]).toEqual([nothing, nothing]);
  const ids: Ids = {};

  await before?.("ask", ids);
  const asked = await family.ask(childId, eventId);
  const requestId = ids.requestId = asked.request!.id;
  expect(asked).toEqual({ ...nothing, request: { id: requestId, status: "open", offers: [] } });
  expect(await driver.look()).toEqual({ ...nothing, open: [requestId] });
  await after?.("ask");

  await before?.("offer", ids);
  const afterOffer = await driver.offer(requestId);
  const offered = await family.look();
  const offerId = ids.offerId = offered.request!.offers[0].id;
  expect(offered).toEqual({ ...nothing, request: { id: requestId, status: "open", offers: [{ id: offerId, driverName, status: "offered" }] } });
  // The request waits for the family's answer, so other drivers can still see it, and so can this one.
  expect(afterOffer).toEqual({ ...nothing, open: [requestId] });
  await after?.("offer");

  await before?.("accept", ids);
  const accepted = await family.accept(requestId, offerId);
  const rideId = ids.rideId = accepted.ride!.id;
  const rideAt = (status: string) => ({ id: rideId, status, driverName });
  const requestAt = (status: string) => ({ id: requestId, status, offers: [{ id: offerId, driverName, status: "accepted" }] });
  expect(accepted).toEqual({ request: requestAt("matched"), ride: rideAt("confirmed"), open: [] });
  expect(await driver.look()).toEqual({ ...nothing, ride: rideAt("confirmed") });
  await after?.("accept");

  for (const status of days) {
    await before?.(status, ids);
    expect(await driver.move(rideId, status)).toEqual({ ...nothing, ride: rideAt(status) });
    expect(await family.look()).toEqual({ request: requestAt(status === "completed" ? "completed" : "matched"), ride: rideAt(status), open: [] });
    await after?.(status);
  }
  return { requestId, offerId, rideId };
}

/** Every row the ride routes write for these communities. */
const rideRows = async () => (await pool.query(
  `with requests as (select * from ride_requests where organization_id=any($1::uuid[])),
        made as (select * from rides where organization_id=any($1::uuid[]))
   select (select json_agg(r order by r.id) from requests r) as requests,
          (select json_agg(o order by o.id) from ride_offers o join requests r on r.id=o.ride_request_id) as offers,
          (select json_agg(m order by m.id) from made m) as rides,
          (select json_agg(a order by a.ride_request_id) from ride_request_assignments a join made m on m.id=a.ride_id) as assignments,
          (select json_agg(p order by p.person_id) from ride_passengers p join made m on m.id=p.ride_id) as passengers,
          (select json_agg(e order by e.id) from ride_status_events e where e.ride_id in (select id from made) or e.ride_request_id in (select id from requests)) as events`,
  [[community.id, elsewhere.id]],
)).rows[0];

const NOT_FOUND = { error: { code: "not_found", message: "We Couldn't Find That. It May Have Changed." } };
const NOT_YOUR_COMMUNITY = { error: { code: "not_allowed", message: "You don't have access to that community." } };

test("a family and a driver finish a ride through the app, and someone from another community is refused at every step", async () => {
  test.setTimeout(120_000);
  const parent = await seedPerson("App Parent", community.id);
  const child = await seedChild(parent, community.id);
  const wheel = await seedDriver("App Driver", community.id);
  const family = await onThePhone(parent, community.id);
  const driver = await onThePhone(wheel, community.id);

  // Cleared to drive where they belong, so being cleared isn't what stops them.
  const stranger = await seedDriver("Stranger", elsewhere.id);
  const atHome = await onThePhone(stranger, elsewhere.id);
  const inTheirs = await onThePhone(stranger, community.id);
  expect((await atHome.overview()).driver.ready).toBe(true);

  const refusedSteps: Step[] = [];
  const strangerTries = async (step: Step, { requestId, offerId, rideId }: Ids) => {
    const [path, data] = {
      ask: ["/api/v1/ride-requests", { passengerPersonId: child.id, eventId: community.event, direction: "to_event" }],
      offer: [`/api/v1/ride-requests/${requestId}/offers`, { seatsOffered: 3 }],
      accept: [`/api/v1/ride-requests/${requestId}/offers/${offerId}/accept`, undefined],
    }[step as string] ?? [`/api/v1/rides/${rideId}/status`, { toStatus: step }];
    const rows = await rideRows();
    const fromHome = await atHome.post(path as string, data);
    expect([fromHome.status(), await fromHome.json()], step).toEqual([404, NOT_FOUND]);
    const fromTheirs = await inTheirs.post(path as string, data);
    expect([fromTheirs.status(), await fromTheirs.json()], step).toEqual([403, NOT_YOUR_COMMUNITY]);
    expect(await rideRows(), step).toEqual(rows);
    refusedSteps.push(step);
  };

  /** What only the app's overview says: who is who, and the buttons each person gets. */
  const buttons: Partial<Record<Step, { driver: string[]; family: string[] }>> = {
    accept: { driver: ["driver_en_route", "cancelled", "no_show"], family: ["cancelled"] },
    driver_en_route: { driver: ["arrived", "cancelled"], family: ["cancelled"] },
    arrived: { driver: ["picked_up", "cancelled", "no_show"], family: ["cancelled"] },
    picked_up: { driver: ["completed", "cancelled"], family: ["cancelled"] },
    completed: { driver: [], family: [] },
  };
  const ids = await wholeRide({
    family, driver, driverName: wheel.name, childId: child.id, eventId: community.event,
    before: strangerTries,
    after: async (step) => {
      const next = buttons[step];
      if (next) {
        expect(await driver.card(), step).toMatchObject({ role: "driver", nextStatuses: next.driver, pickupVerificationRequired: false });
        expect(await family.card(), step).toMatchObject({ role: "rider", passengerNames: [child.name], nextStatuses: next.family });
      }
      const others = JSON.stringify(await atHome.overview());
      for (const theirs of [child.id, child.name, wheel.name, community.event]) expect(others, step).not.toContain(theirs);
    },
  });
  expect(refusedSteps).toEqual(["ask", "offer", "accept", ...RIDE_DAY]);
  const { rides, requests, events } = await rideRows();
  expect([rides.length, requests.length]).toEqual([1, 1]);
  expect(events.filter((row: { event_type: string }) => row.event_type === "ride_status_changed").map((row: { ride_id: string; to_status: string }) => [row.ride_id, row.to_status])).toEqual(RIDE_DAY.map((status) => [ids.rideId, status]));
});

test("a pickup that has to be checked stops the ride at Arrived until it is", async () => {
  const parent = await seedPerson("Checked Parent", checkedCommunity.id);
  const child = await seedChild(parent, checkedCommunity.id);
  const wheel = await seedDriver("Checked Driver", checkedCommunity.id);
  const family = await onThePhone(parent, checkedCommunity.id);
  const driver = await onThePhone(wheel, checkedCommunity.id);
  const { rideId } = await wholeRide({ family, driver, driverName: wheel.name, childId: child.id, eventId: checkedCommunity.event }, ["driver_en_route", "arrived"]);

  expect(await driver.card()).toMatchObject({ pickupVerificationRequired: true });
  const before = [await driver.overview(), await family.overview()];
  const refused = await driver.post(`/api/v1/rides/${rideId}/status`, { toStatus: "picked_up" });
  expect([refused.status(), await refused.json()]).toEqual([403, { error: { code: "not_allowed", message: "This Pickup Needs to Be Checked First" } }]);
  expect([await driver.overview(), await family.overview()]).toEqual(before);
  expect((await family.look()).ride).toMatchObject({ id: rideId, status: "arrived" });
});

for (const [title, familyUses, driverUses] of [
  ["a family in the app and a driver on the website finish one ride together", onThePhone, onTheWebsite],
  ["a family on the website and a driver in the app finish one ride together", onTheWebsite, onThePhone],
] as const) {
  test(title, async () => {
    // A community of its own, so nobody's lists hold another test's ride.
    const shared = await seedCommunity(crypto.randomBytes(3).toString("hex"));
    const parent = await seedPerson("Mixed Parent", shared.id);
    const child = await seedChild(parent, shared.id);
    const wheel = await seedDriver("Mixed Driver", shared.id);
    await wholeRide({ family: await familyUses(parent, shared.id), driver: await driverUses(wheel, shared.id), driverName: wheel.name, childId: child.id, eventId: shared.event });
  });
}
