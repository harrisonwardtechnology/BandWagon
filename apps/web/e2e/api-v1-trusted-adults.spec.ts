import crypto from "node:crypto";
import { test, expect, request, type APIRequestContext } from "@playwright/test";
import { dashboardResponse, trustedAdultInviteResponse, trustedAdultsResponse } from "../src/lib/api-v1/schemas";
import { bearer, createV1Seeds } from "./v1-seeds";

// Request API only, like api-v1-rides.spec.ts.
const baseURL = process.env.E2E_BASE_URL || "http://127.0.0.1:3000";
const runId = `e2e-v1-adults-${Date.now()}-${crypto.randomBytes(4).toString("hex")}`;
/** Written into private columns seeded here. No answer may hold it. */
const SECRET = `private-${runId}`;
const AREA = "Flower Mound, TX";

test.skip(!process.env.DATABASE_URL || !(process.env.AUTH_SECRET || process.env.DATA_ENCRYPTION_KEY), "DATABASE_URL and AUTH_SECRET are required");

const seeds = createV1Seeds();
const { pool, createdPeople, personIdFor, seedOrganization, seedAccount, seedAppSession, seedEvent, seedRide } = seeds;

type Person = { account: string; id: string; token: string };
type Scope = "request_rides" | "approve_rides" | "view_ride_details" | "receive_notifications";
const ALL: Scope[] = ["request_rides", "approve_rides", "view_ride_details", "receive_notifications"];
const name = (who: string) => `${who} ${runId}`;
const NOT_FOUND = { error: { code: "not_found", message: "We Couldn't Find That. It May Have Changed." } };

let api: APIRequestContext;
let org = "";
let otherOrg = "";

async function seedPerson(who: string): Promise<Person> {
  const account = await seedAccount(name(who), org);
  return { account, id: await personIdFor(account), token: (await seedAppSession(account)).token };
}

/** Makes a person the manager of the household seeded with them. */
async function seedGuardian(who: string) {
  const person = await seedPerson(who);
  await pool.query("insert into household_members(household_id,person_id,household_role,can_manage_household) select household_id,id,'manager',true from people where id=$1", [person.id]);
  return person;
}

async function seedChild(who: string, guardian: Person, options: { organizationId?: string; needsApproval?: boolean } = {}) {
  const row = await pool.query("insert into people(household_id,display_name,person_type,age_band,status,student_approval_required) select household_id,$1,'minor','13_17','active',$3 from people where id=$2 returning id", [name(who), guardian.id, options.needsApproval ?? false]);
  const id = row.rows[0].id as string;
  createdPeople.push(id);
  await pool.query("insert into household_members(household_id,person_id,household_role) select household_id,id,'student' from people where id=$1", [id]);
  await pool.query("insert into guardian_relationships(guardian_person_id,minor_person_id) values($1,$2)", [guardian.id, id]);
  await pool.query("insert into guardian_consents(guardian_person_id,minor_person_id,consent_type) values($1,$2,'platform_minor_use')", [guardian.id, id]);
  await pool.query("insert into memberships(organization_id,person_id,role,status,membership_source) values($1,$2,'member','active','e2e')", [options.organizationId ?? org, id]);
  return id;
}

/** What accepting an invitation on the website leaves behind. */
async function seedGrant(guardian: Person, adult: Person, scopes: Scope[], childIds?: string[]) {
  const can = ALL.map((scope) => scopes.includes(scope));
  const row = await pool.query(
    `insert into household_delegates(household_id,delegate_person_id,invited_by_person_id,relationship_label,can_request_rides,can_approve_rides,can_view_ride_details,can_receive_notifications,child_scope)
     select household_id,$2,$1,'Aunt',$3,$4,$5,$6,$7 from people where id=$1 returning id`,
    [guardian.id, adult.id, ...can, childIds ? "selected" : "all"],
  );
  for (const childId of childIds ?? []) await pool.query("insert into household_delegate_children(delegate_id,child_person_id) values($1,$2)", [row.rows[0].id, childId]);
  return row.rows[0].id as string;
}

type Family = { guardian: Person; child: string; adult: Person; grant: string };
async function seedFamily(who: string, scopes: Scope[] = ALL, options: { needsApproval?: boolean } = {}): Promise<Family> {
  const guardian = await seedGuardian(`${who} Parent`);
  const child = await seedChild(`${who} Child`, guardian, options);
  const adult = await seedPerson(`${who} Adult`);
  return { guardian, child, adult, grant: await seedGrant(guardian, adult, scopes) };
}

/** A parent's request for a child, with a private note and place. */
async function seedRequest(guardian: Person, child: string, eventId: string, options: { status?: string; approval?: string; organizationId?: string } = {}) {
  const organizationId = options.organizationId ?? org;
  const place = await pool.query("insert into private_locations(organization_id,owner_person_id,label,address_ciphertext,generalized_area) values($1,$2,$3,$3,$4) returning id", [organizationId, guardian.id, SECRET, AREA]);
  const row = await pool.query(
    `insert into ride_requests(organization_id,event_id,requester_person_id,passenger_person_id,direction,status,guardian_approval_status,pickup_location_id,pickup_note,dropoff_note,created_via)
     values($1,$2,$3,$4,'to_event',$5,$6,$7,$8,$8,'user') returning id`,
    [organizationId, eventId, guardian.id, child, options.status ?? "open", options.approval ?? "not_required", place.rows[0].id, SECRET],
  );
  return { id: row.rows[0].id as string, place: place.rows[0].id as string };
}

async function seedOffer(requestId: string, driver: Person) {
  await pool.query("insert into driver_profiles(person_id,default_capacity,status,willing_by_default) values($1,4,'active',true) on conflict do nothing", [driver.id]);
  await pool.query("insert into driver_organization_settings(organization_id,driver_person_id,status,default_capacity,willing_by_default) values($1,$2,'active',4,true) on conflict do nothing", [org, driver.id]);
  const row = await pool.query("insert into ride_offers(ride_request_id,driver_person_id,seats_offered,note,status) values($1,$2,3,$3,'offered') returning id", [requestId, driver.id, SECRET]);
  return row.rows[0].id as string;
}

/** Puts another request's rider into a ride, as pooling does. */
async function seatInRide(rideId: string, requestId: string) {
  await pool.query("insert into ride_request_assignments(ride_id,ride_request_id) values($1,$2)", [rideId, requestId]);
  await pool.query("insert into ride_passengers(ride_id,person_id,ride_request_id) select $1,passenger_person_id,id from ride_requests where id=$2", [rideId, requestId]);
  await pool.query("update ride_requests set status='matched' where id=$1", [requestId]);
}

const inCommunity = (person: Person, organizationId = org) => ({ ...bearer(person.token), "x-bandwagon-organization": organizationId });

async function answerOf(res: { status(): number; text(): Promise<string>; headers(): Record<string, string> }) {
  const text = await res.text();
  expect(text).not.toContain(SECRET);
  // An invitation's link, or anything as long as its token.
  expect(text).not.toMatch(/household-invite|[A-Za-z0-9_-]{43}/);
  const body = JSON.parse(text);
  if (res.status() === 200) {
    const schema = "dashboard" in body ? dashboardResponse : "emailSent" in body ? trustedAdultInviteResponse : trustedAdultsResponse;
    expect(schema.parse(body)).toEqual(body);
  }
  return { status: res.status(), text, body, headers: res.headers() };
}

const post = async (person: Person, path: string, data: unknown = {}, organizationId = org) =>
  answerOf(await api.post(`/api/v1/${path}`, { headers: inCommunity(person, organizationId), data }));
const list = async (person: Person) => answerOf(await api.get("/api/v1/trusted-adults", { headers: inCommunity(person) }));
const setStatus = (person: Person, id: string, status: string, organizationId = org) => post(person, `trusted-adults/${id}/status`, { status }, organizationId);
const leave = (person: Person, id: string) => post(person, `trusted-adults/${id}/leave`);
const cancelInvitation = async (person: Person, id: string) =>
  answerOf(await api.delete(`/api/v1/trusted-adults/invitations/${id}`, { headers: inCommunity(person) }));
const invitation = (rest: Record<string, unknown> = {}) => ({ contactType: "email", contact: `gail-${runId}@example.org`, scopes: { requestRides: true, viewRideDetails: true }, childScope: "all", ...rest });
const invite = (person: Person, rest: Record<string, unknown> = {}, organizationId = org) => post(person, "trusted-adults", invitation(rest), organizationId);
const overview = async (person: Person, organizationId = org) => {
  const answer = await answerOf(await api.get("/api/v1/dashboard", { headers: inCommunity(person, organizationId) }));
  expect(answer.status).toBe(200);
  return { ...answer.body.dashboard, text: answer.text };
};

const ask = (person: Person, child: string, rest: Record<string, unknown> = {}, organizationId = org) => post(person, "ride-requests", { passengerPersonId: child, direction: "to_event", ...rest }, organizationId);
const decide = (person: Person, requestId: string, approve: boolean) => post(person, `ride-requests/${requestId}/approval`, { approve });
const accept = (person: Person, requestId: string, offerId: string) => post(person, `ride-requests/${requestId}/offers/${offerId}/accept`);
const cancel = (person: Person, rideId: string, organizationId = org) => post(person, `rides/${rideId}/status`, { toStatus: "cancelled" }, organizationId);

const auditCount = async (action: string, actorId: string) =>
  (await pool.query("select count(*)::int as count from audit_events where action=$1 and actor_person_id=$2", [action, actorId])).rows[0].count;
const invitationsBy = async (person: Person) =>
  (await pool.query("select id,relationship_label,revoked_at from household_delegate_invitations where invited_by_person_id=$1 order by created_at", [person.id])).rows;
const statusOf = async (table: "ride_requests" | "rides" | "household_delegates", id: string) => (await pool.query(`select status from ${table} where id=$1`, [id])).rows[0].status;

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

// ---- The guardian's side ----

test("a guardian sees, pauses, resumes and removes a trusted adult, and a repeat changes nothing", async () => {
  const { guardian, adult, grant } = await seedFamily("Manage", ["request_rides", "view_ride_details"]);
  const first = await list(guardian);
  expect([first.status, first.body]).toEqual([200, {
    canManage: true,
    trustedAdults: [{ id: grant, name: name("Manage Adult"), relationshipLabel: "Aunt", status: "active", mayDo: ["request_rides", "view_ride_details"], allChildren: true, childNames: [name("Manage Child")], endsAt: null }],
    invitations: [], familiesHelped: [],
  }]);

  for (const [status, action] of [["paused", "paused"], ["active", "resumed"]]) {
    const answer = await setStatus(guardian, grant.toUpperCase(), status);
    expect([answer.status, answer.body.trustedAdults[0].status]).toEqual([200, status]);
    const again = await setStatus(guardian, grant, status);
    expect([again.status, again.body]).toEqual([200, answer.body]);
    expect(await auditCount(`household_delegate.${action}`, guardian.id)).toBe(1);
  }
  const removed = await Promise.all([setStatus(guardian, grant, "revoked"), setStatus(guardian, grant, "revoked")]);
  for (const answer of [...removed, await setStatus(guardian, grant, "revoked")]) expect([answer.status, answer.body.trustedAdults]).toEqual([200, []]);
  expect(await auditCount("household_delegate.revoked", guardian.id)).toBe(1);

  const back = await setStatus(guardian, grant, "active");
  expect([back.status, back.body.error.message]).toEqual([400, "This Trusted Adult Was Already Removed"]);
  expect((await list(adult)).body.familiesHelped).toEqual([]);
});

test("a guardian invites someone and cancels it, and no answer holds the link", async () => {
  const guardian = await seedGuardian("Invite Parent");
  const child = await seedChild("Invite Child", guardian);
  const sent = await invite(guardian, { relationshipLabel: "Grandma", childScope: "selected", childIds: [child.toUpperCase()] });
  expect([sent.status, typeof sent.body.emailSent]).toEqual([200, "boolean"]);
  const [waiting] = sent.body.invitations;
  expect(sent.body.invitationId).toBe((await invitationsBy(guardian))[0].id);
  expect(waiting.id).toBe(sent.body.invitationId);
  expect(waiting).toEqual({ id: expect.any(String), contactHint: "g***@example.org", relationshipLabel: "Grandma", sentAt: expect.any(String), expiresAt: expect.any(String) });
  const listed = await list(guardian);
  expect(listed.body.invitations).toEqual([waiting]);
  expect(listed.body).not.toHaveProperty("invitationId");

  for (const answer of await Promise.all([cancelInvitation(guardian, waiting.id), cancelInvitation(guardian, waiting.id)])) {
    expect([answer.status, answer.body.invitations.length]).toEqual([200, 0]);
    expect(answer.body).not.toHaveProperty("invitationId");
  }
  expect((await cancelInvitation(guardian, waiting.id.toUpperCase())).status).toBe(200);
  expect(await auditCount("household_delegate.invitation_canceled", guardian.id)).toBe(1);
});

test("a repeated invite names its own invitation, whatever was sent or cancelled since", async () => {
  const guardian = await seedGuardian("Named Parent");
  const child = await seedChild("Named Child", guardian);
  // A second guardian who manages the same household, so their invitations are in the same list.
  const other = await seedPerson("Named Other Parent");
  await pool.query("update people set household_id=(select household_id from people where id=$2) where id=$1", [other.id, guardian.id]);
  await pool.query("insert into household_members(household_id,person_id,household_role,can_manage_household) select household_id,id,'manager',true from people where id=$1", [other.id]);
  await pool.query("insert into guardian_relationships(guardian_person_id,minor_person_id) values($1,$2)", [other.id, child]);
  const headers = { ...inCommunity(guardian), "idempotency-key": crypto.randomUUID() };
  const send = async () => answerOf(await api.post("/api/v1/trusted-adults", { headers, data: invitation({ contact: `named-${runId}@example.org` }) }));

  const first = await send();
  const [made] = await invitationsBy(guardian);
  expect([first.status, first.body.invitationId]).toEqual([200, made.id]);
  expect(first.body.invitations.map((row: { id: string }) => row.id)).toEqual([made.id]);
  const later = await invite(other, { contact: `later-${runId}@example.org` });
  expect(later.status).toBe(200);
  expect(later.body.invitationId).not.toBe(made.id);

  const again = await send();
  expect([again.status, again.body.invitationId]).toEqual([200, made.id]);
  expect(again.body.invitations.map((row: { id: string }) => row.id).sort()).toEqual([made.id, later.body.invitationId].sort());

  expect((await cancelInvitation(guardian, made.id)).status).toBe(200);
  const gone = await send();
  expect([gone.status, gone.body.invitationId]).toEqual([200, made.id]);
  expect(gone.body.invitations.map((row: { id: string }) => row.id)).toEqual([later.body.invitationId]);
  expect(await invitationsBy(guardian)).toHaveLength(1);
});

test("another household's trusted adult and invitation are answered like made-up ones", async () => {
  const theirs = await seedFamily("Theirs");
  const [open] = (await invite(theirs.guardian)).body.invitations;
  const other = await seedGuardian("Theirs Other Parent");
  await seedChild("Theirs Other Child", other);
  const madeUp = await setStatus(other, crypto.randomUUID(), "revoked");
  expect([madeUp.status, madeUp.body]).toEqual([404, NOT_FOUND]);
  // The trusted adult can't change their own access either, only leave.
  for (const person of [other, theirs.adult]) {
    for (const refused of [await setStatus(person, theirs.grant, "revoked"), await setStatus(person, theirs.grant, "active"), await cancelInvitation(person, open.id), await setStatus(person, "not-an-id", "paused")]) {
      expect([refused.status, refused.text]).toEqual([404, madeUp.text]);
    }
  }
  expect(await statusOf("household_delegates", theirs.grant)).toBe("active");
  expect((await list(theirs.guardian)).body.invitations).toHaveLength(1);
});

test("an invitation for someone else's child, or one in another community, is answered like a made-up child", async () => {
  const guardian = await seedGuardian("Whose Parent");
  const child = await seedChild("Whose Child", guardian);
  const elsewhere = await seedChild("Whose Child Elsewhere", guardian, { organizationId: otherOrg });
  const { child: stranger, adult } = await seedFamily("Whose Stranger");
  const madeUp = await invite(guardian, { childScope: "selected", childIds: [crypto.randomUUID()] });
  expect([madeUp.status, madeUp.body]).toEqual([404, NOT_FOUND]);
  for (const childIds of [[stranger], [child, stranger], [elsewhere], [guardian.id]]) {
    const refused = await invite(guardian, { childScope: "selected", childIds });
    expect([refused.status, refused.text]).toEqual([404, madeUp.text]);
  }
  // Helping with a child doesn't make someone their guardian.
  const helper = await invite(adult, { childScope: "selected", childIds: [stranger] });
  expect([helper.status, helper.text]).toEqual([404, madeUp.text]);
  const noHousehold = await invite(adult);
  expect([noHousehold.status, noHousehold.body.error.message]).toEqual([403, "Only a Household Manager Can Do That"]);
  expect([...(await invitationsBy(guardian)), ...(await invitationsBy(adult))]).toEqual([]);
});

test("an invitation that can't be sent says why in plain words", async () => {
  const guardian = await seedGuardian("Refused Parent");
  const none = await invite(guardian);
  expect([none.status, none.body.error.message]).toEqual([400, "Add a Child to Your Household First"]);
  const child = await seedChild("Refused Child", guardian);
  await pool.query("update guardian_relationships set can_approve_rides=false where minor_person_id=$1", [child]);
  for (const [rest, status, message] of [
    [{ scopes: {} }, 400, "Choose at Least One Thing This Person Can Do"],
    [{ childScope: "selected" }, 400, "Choose at Least One Child"],
    [{ endsAt: "2020-01-01T00:00:00.000Z" }, 400, "Choose an End Date in the Future"],
    [{ contact: "nobody" }, 400, "Enter a Valid Email Address"],
    [{ scopes: { approveRides: true } }, 403, "You Can Only Give Permissions You Have Yourself"],
    [{ surprise: true }, 400, "Check what you entered and try again."],
  ] as const) {
    const refused = await invite(guardian, rest);
    expect([refused.status, refused.body.error.message]).toEqual([status, message]);
  }
  const bad = await setStatus(guardian, crypto.randomUUID(), "expired");
  expect(bad.status).toBe(400);
  expect(await invitationsBy(guardian)).toEqual([]);
});

test("an invitation by phone number is refused in the app, and none is made", async () => {
  const guardian = await seedGuardian("Phone Parent");
  await seedChild("Phone Child", guardian);
  // No text is ever sent, so nobody would hear of it. That's so whatever else was sent.
  for (const rest of [{}, { contact: "nonsense" }, { childIds: [crypto.randomUUID()] }]) {
    const refused = await invite(guardian, { contactType: "phone", contact: "(972) 555-0147", ...rest });
    expect([refused.status, refused.body]).toEqual([400, { error: { code: "bad_request", message: "Invite by Email Here, or Use the Website to Invite by Phone Number" } }]);
  }
  expect(await invitationsBy(guardian)).toEqual([]);
});

/** The limit counts by the clock hour. Waits for the next one when this one is about to end. */
async function earlyInTheHour() {
  const left = 3600 - (Math.floor(Date.now() / 1000) % 3600);
  if (left < 60) await new Promise((resolve) => setTimeout(resolve, (left + 1) * 1000));
}

test("the 11th invitation in an hour is refused before the library sees it", async () => {
  test.setTimeout(180_000);
  await earlyInTheHour();
  const guardian = await seedGuardian("Limit Parent");
  await seedChild("Limit Child", guardian);
  for (let i = 0; i < 10; i++) expect((await invite(guardian, { contact: "nobody" })).status).toBe(400);
  const refused = await invite(guardian);
  expect([refused.status, refused.body.error.code]).toEqual([429, "too_many_requests"]);
  expect(Number(refused.headers["retry-after"])).toBeGreaterThan(0);
  expect(await invitationsBy(guardian)).toEqual([]);
});

test("the library's own limit, which counts the website's invitations too, is a 429 that says when to try", async () => {
  const guardian = await seedGuardian("Shared Limit Parent");
  await seedChild("Shared Limit Child", guardian);
  await pool.query(
    `insert into household_delegate_invitations(household_id,invited_by_person_id,contact_type,normalized_email,token_hash,can_request_rides,expires_at)
     select household_id,id,'email','web'||n||'@example.org',$2||n,true,now()+interval '7 days' from people,generate_series(1,10) n where id=$1`,
    [guardian.id, `${SECRET}-shared-`],
  );
  const refused = await invite(guardian);
  expect([refused.status, refused.body.error.code]).toEqual([429, "too_many_requests"]);
  expect(Number(refused.headers["retry-after"])).toBeGreaterThan(0);
});

// ---- The trusted adult's side ----

test("a trusted adult sees the families they help and can leave one, once", async () => {
  const { guardian, adult, grant, child } = await seedFamily("Leave");
  const other = await seedFamily("Leave Other");
  const mine = await list(adult);
  expect(mine.body).toEqual({ canManage: false, trustedAdults: [], invitations: [], familiesHelped: [{ id: grant, householdName: `${name("Leave Parent")} Household`, status: "active", mayDo: ALL, endsAt: null }] });

  const madeUp = await leave(adult, crypto.randomUUID());
  expect([madeUp.status, madeUp.body]).toEqual([404, NOT_FOUND]);
  // Someone else's access, and the guardian's own list.
  for (const refused of [await leave(adult, other.grant), await leave(guardian, grant)]) expect([refused.status, refused.text]).toEqual([404, madeUp.text]);

  for (const answer of await Promise.all([leave(adult, grant), leave(adult, grant)])) expect([answer.status, answer.body.familiesHelped]).toEqual([200, []]);
  expect((await leave(adult, grant.toUpperCase())).status).toBe(200);
  expect(await auditCount("household_delegate.left", adult.id)).toBe(1);
  expect((await overview(adult)).people.map((p: { id: string }) => p.id)).toEqual([adult.id]);
  expect((await list(guardian)).body.trustedAdults).toEqual([]);

  // Being removed isn't the same as having left.
  expect((await setStatus(other.guardian, other.grant, "revoked")).status).toBe(200);
  const removed = await leave(other.adult, other.grant);
  expect([removed.status, removed.text]).toEqual([404, madeUp.text]);
  expect((await overview(guardian)).people.map((p: { id: string }) => p.id).sort()).toEqual([guardian.id, child].sort());
});

test("a trusted adult sees the child as the household page does, and nothing about the rest of the family", async () => {
  const guardian = await seedGuardian("See Parent");
  const child = await seedChild("See Child", guardian);
  const sibling = await seedChild("See Sibling", guardian);
  const adult = await seedPerson("See Adult");
  await seedGrant(guardian, adult, ["request_rides", "view_ride_details"], [child]);
  const event = await seedEvent(org, `See Practice ${runId}`);
  const driver = await seedPerson("See Driver");
  const open = await seedRequest(guardian, child, event);
  const offer = await seedOffer(open.id, driver);
  await seedRequest(guardian, sibling, event);
  const rideRequest = await seedRequest(guardian, child, event);
  const ride = await seedRide(org, event, rideRequest.id, driver.account);

  await pool.query("update rides set scheduled_pickup_at='2027-01-02T21:30:00Z' where id=$1", [ride]);

  const seen = await overview(adult);
  expect(seen.people).toEqual([
    { id: adult.id, displayName: name("See Adult"), isSelf: true, actingFor: false, mayDo: [] },
    { id: child, displayName: name("See Child"), isSelf: false, actingFor: true, mayDo: ["request_rides", "view_ride_details"] },
  ]);
  expect(seen.requests).toEqual([expect.objectContaining({ id: open.id, passengerPersonId: child, status: "open", pickupArea: null, seatsNeeded: null, needsApproval: false, offers: [expect.objectContaining({ id: offer, driverName: name("See Driver") })] })]);
  expect(seen.rides).toEqual([expect.objectContaining({ id: ride, role: "rider", passengerNames: [name("See Child")], pickupLocationId: null, dropoffLocationId: null, remainingSeats: null, scheduledPickupAt: "2027-01-02T21:30:00.000Z", nextStatuses: ["cancelled"] })]);
  for (const hidden of ["See Parent", "See Sibling"]) expect(seen.text).not.toContain(name(hidden));
  // Not the exact address either.
  const place = await post(adult, `locations/${rideRequest.place}/view`, { rideId: ride });
  expect([place.status, place.body]).toEqual([404, NOT_FOUND]);
  // The family's own view is as it was.
  expect((await overview(guardian)).people.every((p: { actingFor: boolean; mayDo: string[] }) => !p.actingFor && !p.mayDo.length)).toBe(true);
});

test("a trusted adult asks for a ride, as far as the household page's form goes", async () => {
  const { child, adult, guardian } = await seedFamily("Ask", ["request_rides"], { needsApproval: true });
  const event = await seedEvent(org, `Ask Practice ${runId}`);
  const asked = await ask(adult, child.toUpperCase(), { eventId: event, pickupNote: SECRET });
  expect(asked.status).toBe(200);
  // Without "See ride details", the short view of what they asked for themself.
  expect(asked.body.dashboard.requests).toEqual([expect.objectContaining({ passengerPersonId: child, status: "pending_approval", needsApproval: false, pickupArea: null, offers: [] })]);
  expect(await auditCount("household_delegate.ride_requested", adult.id)).toBe(1);
  expect((await overview(guardian)).requests).toEqual([expect.objectContaining({ needsApproval: true })]);
  const early = await decide(adult, asked.body.dashboard.requests[0].id, true);
  expect([early.status, early.body]).toEqual([404, NOT_FOUND]);
  // The page always asks for one seat, and has no drop-off fields.
  for (const extra of [{ seatsNeeded: 2 }, { dropoffNote: "Side door" }, { dropoffAddress: "1 Main St" }]) expect((await ask(adult, child, extra)).status).toBe(400);
  expect(await auditCount("household_delegate.ride_requested", adult.id)).toBe(1);
});

test("a trusted adult approves or declines, and the same answer again is fine", async () => {
  // Only this permission: the request is theirs to see while it waits, and not after.
  const { guardian, child, adult } = await seedFamily("Approve", ["approve_rides"]);
  const event = await seedEvent(org, `Approve Practice ${runId}`);
  const waiting = { status: "pending_approval", approval: "pending" };
  for (const [approve, after, action] of [[true, "open", "ride_approved"], [false, "cancelled", "ride_denied"]] as const) {
    const { id } = await seedRequest(guardian, child, event, waiting);
    expect((await overview(adult)).requests).toEqual([expect.objectContaining({ id, needsApproval: true, offers: [] })]);
    const answer = await decide(adult, id, approve);
    expect([answer.status, answer.body.dashboard.requests]).toEqual([200, []]);
    expect(await statusOf("ride_requests", id)).toBe(after);
    const again = await decide(adult, id, approve);
    expect([again.status, again.body]).toEqual([200, answer.body]);
    const opposite = await decide(adult, id, !approve);
    expect([opposite.status, opposite.body]).toEqual([404, NOT_FOUND]);
    expect(await auditCount(`household_delegate.${action}`, adult.id)).toBe(1);
  }
  const refused = await ask(adult, child);
  expect([refused.status, refused.body]).toEqual([404, NOT_FOUND]);
});

test("a trusted adult accepts an offer, even twice at once, and cancels the ride, even twice", async () => {
  const { guardian, child, adult } = await seedFamily("Accept", ["request_rides", "view_ride_details"]);
  const event = await seedEvent(org, `Accept Practice ${runId}`);
  const driver = await seedPerson("Accept Driver");
  const { id } = await seedRequest(guardian, child, event);
  const offer = await seedOffer(id, driver);
  const answers = await Promise.all([accept(adult, id, offer), accept(adult, id, offer)]);
  expect(answers.map((a) => a.status)).toEqual([200, 200]);
  const again = await accept(adult, id.toUpperCase(), offer.toUpperCase());
  expect(again.status).toBe(200);
  // The page leaves a matched request to its ride.
  expect(again.body.dashboard.requests).toEqual([]);
  const [ride] = again.body.dashboard.rides;
  expect([again.body.dashboard.rides.length, ride.nextStatuses]).toEqual([1, ["cancelled"]]);
  expect(await auditCount("household_delegate.offer_accepted", adult.id)).toBe(1);

  const driving = await post(adult, `rides/${ride.id}/status`, { toStatus: "driver_en_route" });
  expect([driving.status, driving.body.error.message]).toEqual([403, "Only the Driver Can Do That"]);
  const cancelled = await cancel(adult, ride.id);
  expect([cancelled.status, cancelled.body.dashboard.rides]).toEqual([200, []]);
  const twice = await cancel(adult, ride.id);
  expect([twice.status, twice.body]).toEqual([200, cancelled.body]);
  expect(await auditCount("household_delegate.ride_cancelled", adult.id)).toBe(1);
});

test("what the parent didn't allow isn't offered, and is answered like a made-up ID", async () => {
  const { guardian, child, adult } = await seedFamily("Look", ["view_ride_details"]);
  const event = await seedEvent(org, `Look Practice ${runId}`);
  const driver = await seedPerson("Look Driver");
  const waiting = await seedRequest(guardian, child, event, { status: "pending_approval", approval: "pending" });
  const open = await seedRequest(guardian, child, event);
  const offer = await seedOffer(open.id, driver);
  const ride = await seedRide(org, event, (await seedRequest(guardian, child, event)).id, driver.account);
  const seen = await overview(adult);
  expect(seen.requests.map((r: { needsApproval: boolean; offers: unknown[] }) => [r.needsApproval, r.offers])).toEqual([[false, []], [false, []]]);
  expect(seen.rides[0].nextStatuses).toEqual([]);
  for (const refused of [await ask(adult, child), await decide(adult, waiting.id, true), await accept(adult, open.id, offer), await cancel(adult, ride)]) {
    expect([refused.status, refused.body]).toEqual([404, NOT_FOUND]);
  }
  expect([await statusOf("ride_requests", waiting.id), await statusOf("ride_requests", open.id), await statusOf("rides", ride)]).toEqual(["pending_approval", "open", "confirmed"]);

  // Only hearing about rides shows the child and none of the rides.
  const listener = await seedPerson("Look Listener");
  await seedGrant(guardian, listener, ["receive_notifications"]);
  const heard = await overview(listener);
  expect([heard.people[1].mayDo, heard.requests, heard.rides]).toEqual([["receive_notifications"], [], []]);
});

test("a ride another family's request started, or one under way, can't be cancelled by a trusted adult", async () => {
  const { guardian, child, adult } = await seedFamily("Pooled");
  const event = await seedEvent(org, `Pooled Practice ${runId}`);
  const driver = await seedPerson("Pooled Driver");
  const other = await seedFamily("Pooled Other");
  const ride = await seedRide(org, event, (await seedRequest(other.guardian, other.child, event)).id, driver.account);
  const second = await seedRequest(guardian, child, event);
  await seatInRide(ride, second.id);
  const seen = await overview(adult);
  expect(seen.rides).toEqual([expect.objectContaining({ id: ride, passengerNames: [name("Pooled Child")], nextStatuses: [] })]);
  expect(seen.text).not.toContain(name("Pooled Other"));
  await pool.query("update rides set status='driver_en_route' where id=$1", [ride]);
  expect((await overview(other.adult)).rides[0].nextStatuses).toEqual([]);
  for (const person of [adult, other.adult]) {
    const refused = await cancel(person, ride);
    expect([refused.status, refused.body]).toEqual([404, NOT_FOUND]);
  }
  expect(await statusOf("rides", ride)).toBe("driver_en_route");
});

test("a paused or removed trusted adult loses the child at once", async () => {
  const { guardian, child, adult, grant } = await seedFamily("Paused");
  const event = await seedEvent(org, `Paused Practice ${runId}`);
  const driver = await seedPerson("Paused Driver");
  const done = await seedRequest(guardian, child, event);
  const doneOffer = await seedOffer(done.id, driver);
  expect((await accept(adult, done.id, doneOffer)).status).toBe(200);
  const doneRide = (await overview(adult)).rides[0].id;
  expect((await cancel(adult, doneRide)).status).toBe(200);
  const declined = await seedRequest(guardian, child, event, { status: "pending_approval", approval: "pending" });
  expect((await decide(adult, declined.id, false)).status).toBe(200);
  const accepted = await seedRequest(guardian, child, event);
  const acceptedOffer = await seedOffer(accepted.id, driver);
  expect((await accept(adult, accepted.id, acceptedOffer)).status).toBe(200);

  const waiting = await seedRequest(guardian, child, event, { status: "pending_approval", approval: "pending" });
  const open = await seedRequest(guardian, child, event);
  const offer = await seedOffer(open.id, driver);
  const ride = await seedRide(org, event, (await seedRequest(guardian, child, event)).id, driver.account);
  // The one they asked for themself goes too.
  expect((await ask(adult, child, { eventId: event })).status).toBe(200);

  for (const status of ["paused", "revoked"]) {
    expect((await setStatus(guardian, grant, status)).status).toBe(200);
    const seen = await overview(adult);
    expect([seen.people.map((p: { id: string }) => p.id), seen.requests, seen.rides]).toEqual([[adult.id], [], []]);
    expect(seen.text).not.toContain(name("Paused Child"));
    for (const refused of [
      await ask(adult, child), await decide(adult, waiting.id, true), await accept(adult, open.id, offer), await cancel(adult, ride),
      // Not even a repeat of what they did before.
      await cancel(adult, doneRide), await decide(adult, declined.id, false), await accept(adult, accepted.id, acceptedOffer),
    ]) expect([refused.status, refused.body]).toEqual([404, NOT_FOUND]);
  }
  expect([await statusOf("ride_requests", waiting.id), await statusOf("ride_requests", open.id), await statusOf("rides", ride)]).toEqual(["pending_approval", "open", "confirmed"]);
});

/** A carpool the helped child's request started, with the trusted adult's own child in it too. */
async function seedSharedCarpool(who: string, family: Family, requester: Person) {
  const event = await seedEvent(org, `${who} Practice ${runId}`);
  const driver = await seedPerson(`${who} Driver`);
  const own = await seedChild(`${who} Own Child`, family.adult);
  const ride = await seedRide(org, event, (await seedRequest(requester, family.child, event)).id, driver.account);
  await seatInRide(ride, (await seedRequest(family.adult, own, event)).id);
  return ride;
}

for (const status of ["paused", "revoked"]) {
  test(`a ${status} trusted adult who asked for a carpool their own child shares can't cancel it or see the other child`, async () => {
    const who = `Shared ${status}`;
    const family = await seedFamily(who);
    const ride = await seedSharedCarpool(who, family, family.adult);
    const names = [name(`${who} Child`), name(`${who} Own Child`)];
    const before = (await overview(family.adult)).rides;
    expect(before).toEqual([expect.objectContaining({ id: ride, nextStatuses: ["cancelled"] })]);
    expect([...before[0].passengerNames].sort()).toEqual([...names].sort());

    expect((await setStatus(family.guardian, family.grant, status)).status).toBe(200);
    const after = await overview(family.adult);
    expect(after.rides).toEqual([expect.objectContaining({ id: ride, passengerNames: [names[1]], nextStatuses: [] })]);
    expect(after.text).not.toContain(names[0]);
    const refused = await cancel(family.adult, ride);
    expect([refused.status, refused.body]).toEqual([404, NOT_FOUND]);
    expect(await statusOf("rides", ride)).toBe("confirmed");
  });
}

test("a trusted adult needs to see ride details to be told whose carpool their own child shares", async () => {
  const family = await seedFamily("Shared Unseen", ["request_rides"]);
  await seedSharedCarpool("Shared Unseen", family, family.adult);
  const seen = await overview(family.adult);
  expect(seen.rides[0].passengerNames).toEqual([name("Shared Unseen Own Child")]);
});

test("a trusted adult can't cancel a carpool their own child shares once the driver has left", async () => {
  const family = await seedFamily("Shared Late");
  for (const [i, requester] of [family.adult, family.guardian].entries()) {
    const ride = await seedSharedCarpool(`Shared Late ${i}`, family, requester);
    const next = async () => (await overview(family.adult)).rides.find((r: { id: string }) => r.id === ride).nextStatuses;
    expect(await next()).toEqual(["cancelled"]);
    for (const status of ["driver_en_route", "arrived", "picked_up"]) {
      await pool.query("update rides set status=$2 where id=$1", [ride, status]);
      expect(await next()).toEqual([]);
      const refused = await cancel(family.adult, ride);
      expect([refused.status, refused.body]).toEqual([404, NOT_FOUND]);
      expect(await statusOf("rides", ride)).toBe(status);
    }
    await pool.query("update rides set status='confirmed' where id=$1", [ride]);
    expect((await cancel(family.adult, ride)).status).toBe(200);
    expect(await statusOf("rides", ride)).toBe("cancelled");
  }
});

test("a person's own rights to cancel a carpool don't stop when the driver leaves", async () => {
  const family = await seedFamily("Own Rights");
  const event = await seedEvent(org, `Own Rights Practice ${runId}`);
  const driver = await seedPerson("Own Rights Driver");
  const own = await seedChild("Own Rights Own Child", family.adult);
  // Their own child came first, and the one they help shares the ride.
  const first = await seedRide(org, event, (await seedRequest(family.adult, own, event)).id, driver.account);
  await seatInRide(first, (await seedRequest(family.guardian, family.child, event)).id);
  // A guardian who can't manage the profile, so the child isn't in their overview's people as family.
  const second = await seedSharedCarpool("Own Rights Second", family, family.guardian);
  await pool.query("insert into guardian_relationships(guardian_person_id,minor_person_id,can_manage_profile) values($1,$2,false)", [family.adult.id, family.child]);
  await pool.query("update rides set status='driver_en_route' where id=any($1::uuid[])", [[first, second]]);
  const seen = await overview(family.adult);
  for (const ride of [first, second]) expect(seen.rides.find((r: { id: string }) => r.id === ride).nextStatuses).toEqual(["cancelled"]);
  expect((await cancel(family.adult, first)).status).toBe(200);
});

test("a community that turned trusted adults off, and one the child isn't in, show no child", async () => {
  const { guardian, child, adult } = await seedFamily("Communities");
  await pool.query("insert into memberships(organization_id,person_id,role,status,membership_source) values($1,$2,'member','active','e2e')", [otherOrg, adult.id]);
  const event = await seedEvent(org, `Communities Practice ${runId}`);
  const driver = await seedPerson("Communities Driver");
  const ride = await seedRide(org, event, (await seedRequest(guardian, child, event)).id, driver.account);
  const waiting = await seedRequest(guardian, child, event, { status: "pending_approval", approval: "pending" });
  const elsewhere = await overview(adult, otherOrg);
  expect([elsewhere.people.length, elsewhere.requests, elsewhere.rides]).toEqual([1, [], []]);
  for (const refused of [await cancel(adult, ride, otherOrg), await ask(adult, child, {}, otherOrg), await post(adult, `ride-requests/${waiting.id}/approval`, { approve: true }, otherOrg)]) {
    expect([refused.status, refused.body]).toEqual([404, NOT_FOUND]);
  }
  expect((await overview(adult)).rides).toHaveLength(1);

  // In both, the child's rides still show only under their own community.
  await pool.query("insert into memberships(organization_id,person_id,role,status,membership_source) values($1,$2,'member','active','e2e')", [otherOrg, child]);
  const joined = await overview(adult, otherOrg);
  expect([joined.people.length, joined.requests, joined.rides]).toEqual([2, [], []]);
  await pool.query("update organizations set household_delegates_enabled=false where id=$1", [otherOrg]);
  try {
    expect((await overview(adult, otherOrg)).people).toHaveLength(1);
  } finally {
    await pool.query("update organizations set household_delegates_enabled=true where id=$1", [otherOrg]);
  }
});

test("a trusted adult can't put the child in a waitlist, which the household page doesn't offer", async () => {
  const { child, adult } = await seedFamily("Line");
  const event = await seedEvent(org, `Line Practice ${runId}`);
  const driver = await seedPerson("Line Driver");
  const other = await seedFamily("Line Other");
  const ride = await seedRide(org, event, (await seedRequest(other.guardian, other.child, event)).id, driver.account);
  await pool.query("update rides set capacity_snapshot=1 where id=$1", [ride]);
  expect((await overview(adult)).carpools.map((c: { rideId: string }) => c.rideId)).toContain(ride);
  const refused = await post(adult, `rides/${ride}/waitlist`, { passengerPersonId: child });
  expect([refused.status, refused.body]).toEqual([404, NOT_FOUND]);
});

test("a helped child's ride says when its event is all day, and their request doesn't say when it is", async () => {
  const family = await seedFamily("All Day");
  const event = await seedEvent(org, `All Day Tournament ${runId}`);
  await pool.query("update events set all_day=true,starts_at=date_trunc('day',now(),'UTC')+interval '2 days' where id=$1", [event]);
  const driver = await seedPerson("All Day Driver");
  const ride = await seedRide(org, event, (await seedRequest(family.guardian, family.child, event)).id, driver.account);
  const asked = (await seedRequest(family.guardian, family.child, event)).id;
  const helping = await overview(family.adult);
  expect(helping.rides).toEqual([expect.objectContaining({ id: ride, eventAllDay: true, seatsTotal: null })]);
  expect(helping.requests).toEqual([expect.objectContaining({ id: asked, eventId: null, eventStartsAt: null, eventAllDay: false })]);
  // The child's own family is told.
  expect((await overview(family.guardian)).requests.find((r: { id: string }) => r.id === asked)).toMatchObject({ eventAllDay: true });
});
