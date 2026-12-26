import assert from "node:assert/strict";
import test from "node:test";
import { mapRideOverview, nextStatusesFor, type RideOverviewFacts } from "../src/lib/api-v1/ride-overview-map.ts";
import { dashboardResponse } from "../src/lib/api-v1/schemas.ts";
import { RIDE_STATUSES } from "../src/lib/ride-policy.ts";

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const ME = uuid(1), CHILD = uuid(2), ELSEWHERE = uuid(3), DRIVER = uuid(4), STRANGER = uuid(5);
const EVENT = uuid(10), HIDDEN_EVENT = uuid(11), REQUEST = uuid(20), RIDE = uuid(30), DRIVEN = uuid(31);
const at = new Date("2027-01-05T18:00:00Z");
const AT = "2027-01-05T18:00:00.000Z";

/** Everything a website row can hold that must never reach a phone. */
const SECRET = "must-not-leave";
const extras = {
  pickup_address: SECRET, dropoff_address: SECRET, location_address: SECRET, address_ciphertext: SECRET, notes: SECRET, note: SECRET, pickup_note: SECRET, dropoff_note: SECRET,
  created_by_person_id: SECRET, requester_person_id: SECRET, approved_by_person_id: SECRET, driver_person_id: SECRET, driverPersonId: SECRET, organization_id: SECRET,
  cancellation_reason: SECRET, no_show_reason: SECRET, guardian_approval_status: SECRET, vehicle_label: SECRET, license_plate_hint: SECRET, student_approval_required: SECRET,
  person_type: SECRET, primary_pickup_location_id: SECRET, end_reason: SECRET, latitude: SECRET, surprise: SECRET,
};

function rows() {
  return {
    identity: { personId: ME, sessionId: SECRET },
    organizations: [{ id: SECRET, name: SECRET }],
    driverProfiles: [extras], driverProfile: extras,
    people: [
      { ...extras, id: ME, display_name: "Pat Parent", preferred_name: null },
      { ...extras, id: CHILD, display_name: "Casey Child", preferred_name: "Case" },
      { ...extras, id: ELSEWHERE, display_name: "Other Community Child", preferred_name: null },
    ],
    events: [
      { ...extras, id: EVENT, title: "Practice", location_name: "Field 2", starts_at: at, ends_at: null, all_day: false },
      { ...extras, id: HIDDEN_EVENT, title: "Hidden", location_name: null, starts_at: at, ends_at: at, all_day: false },
    ],
    requests: [{
      ...extras, id: REQUEST, public_ref: "abc123", event_id: EVENT, event_title: "Practice", passenger_person_id: CHILD, passenger_name: "Casey Child", direction: "to_event",
      seats_needed: 1, status: "pending_approval", requested_pickup_at: at, pickup_area: "Flower Mound, TX", dropoff_area: null,
      offers: [{ ...extras, id: uuid(40), driverName: "Dana Driver", status: "offered", seatsOffered: 3, proposedPickupAt: "2027-01-05T12:00:00-06:00" }],
    }],
    rides: [
      {
        ...extras, id: RIDE, event_title: "Practice", event_starts_at: at, status: "confirmed", driver_person_id: DRIVER, driver_name: "Dana Driver", remaining_seats: 2,
        pickup_verification_required: true, viewer_pickup_location_id: uuid(50), viewer_dropoff_location_id: uuid(51), primary_pickup_location_id: uuid(50), primary_dropoff_location_id: uuid(51),
      },
      {
        ...extras, id: DRIVEN, event_title: null, event_starts_at: null, status: "confirmed", driver_person_id: ME, driver_name: "Pat Parent", remaining_seats: 0,
        pickup_verification_required: false, viewer_pickup_location_id: uuid(52), viewer_dropoff_location_id: null, primary_pickup_location_id: uuid(52), primary_dropoff_location_id: null,
        waitlist: [{ ...extras, id: uuid(60), ride_id: DRIVEN, passenger_name: "Riley Rider", seats_needed: 1, position: 1, status: "waiting", pickup_area: "Lewisville, TX" }],
      },
    ],
    waitlists: [{
      ...extras, id: uuid(70), ride_id: RIDE, event_title: "Practice", passenger_person_id: CHILD, passenger_name: "Casey Child", direction: "to_event", departure_at: at,
      position: 2, waitlist_count: 3, status: "waiting", request_status: "open", offer_expires_at: null,
    }],
    carpools: [
      { ...extras, id: uuid(80), event_id: EVENT, event_title: "Practice", direction: "to_event", departure_at: at, pickup_area: "Argyle, TX", open_seats: 1, waitlist_count: 0, waitlists_enabled: true, driver_name: SECRET },
      { ...extras, id: uuid(81), event_id: HIDDEN_EVENT, event_title: "Hidden", direction: "to_event", departure_at: at, pickup_area: null, open_seats: 1, waitlist_count: 0, waitlists_enabled: true },
      { ...extras, id: uuid(82), event_id: null, event_title: null, direction: "other", departure_at: null, pickup_area: null, open_seats: 0, waitlist_count: 4, waitlists_enabled: false },
    ],
    openRequests: [
      { ...extras, id: uuid(90), public_ref: "def456", event_id: EVENT, event_title: "Practice", event_starts_at: at, direction: "to_event", seats_needed: 1, requested_pickup_at: null, passenger_name: "Someone Elses Child", pickup_area: "Argyle, TX" },
      { ...extras, id: uuid(91), public_ref: "ghi789", event_id: HIDDEN_EVENT, event_title: "Hidden", event_starts_at: at, direction: "to_event", seats_needed: 1, requested_pickup_at: null, passenger_name: "x", pickup_area: null },
      { ...extras, id: uuid(92), public_ref: "jkl012", event_id: null, event_title: null, event_starts_at: null, direction: "other", seats_needed: 2, requested_pickup_at: at, passenger_name: "x", pickup_area: null },
    ],
  };
}

function facts(overrides: Partial<RideOverviewFacts> = {}): RideOverviewFacts {
  return {
    personId: ME,
    memberIds: new Set([ME, CHILD]),
    visibleEvents: new Map([[EVENT, at]]),
    approvablePassengerIds: new Set([CHILD]),
    rides: new Map([
      [RIDE, { managesPrimary: true, primaryInFamily: true, passengerNames: ["Casey Child"] }],
      [DRIVEN, { managesPrimary: false, primaryInFamily: false, passengerNames: ["Riley Rider"] }],
    ]),
    driver: { ready: true },
    ...overrides,
  };
}

test("only the fields on the list are left, and they match the schema", () => {
  const overview = mapRideOverview(rows(), facts());
  const sent = JSON.parse(JSON.stringify({ dashboard: overview }));
  assert.deepEqual(dashboardResponse.parse(sent), sent);
  assert.doesNotMatch(JSON.stringify(sent), new RegExp(SECRET));
  assert.deepEqual(Object.keys(sent.dashboard).sort(), ["carpools", "driver", "events", "openRequests", "people", "requests", "rides", "waitlists"]);
  assert.deepEqual(sent.dashboard.requests, [{
    id: REQUEST, publicRef: "abc123", eventId: EVENT, eventTitle: "Practice", passengerPersonId: CHILD, passengerName: "Casey Child", direction: "to_event", seatsNeeded: 1, status: "pending_approval",
    requestedPickupAt: AT, pickupArea: "Flower Mound, TX", dropoffArea: null, needsApproval: true,
    offers: [{ id: uuid(40), driverName: "Dana Driver", status: "offered", seatsOffered: 3, proposedPickupAt: AT }],
  }]);
  assert.deepEqual(sent.dashboard.rides[0], {
    id: RIDE, eventTitle: "Practice", eventStartsAt: AT, status: "confirmed", role: "rider", driverName: "Dana Driver", passengerNames: ["Casey Child"], remainingSeats: 2,
    pickupVerificationRequired: true, pickupLocationId: uuid(50), dropoffLocationId: uuid(51), nextStatuses: ["cancelled"],
  });
  assert.deepEqual(sent.dashboard.rides[1].waitlist, [{ id: uuid(60), passengerName: "Riley Rider", seatsNeeded: 1, position: 1, status: "waiting", pickupArea: "Lewisville, TX" }]);
  assert.equal(sent.dashboard.rides[1].role, "driver");
  assert.deepEqual(sent.dashboard.waitlists, [{
    id: uuid(70), rideId: RIDE, eventTitle: "Practice", passengerPersonId: CHILD, passengerName: "Casey Child", direction: "to_event", departureAt: AT,
    position: 2, waitlistLength: 3, status: "waiting", awaitingApproval: false, endReason: null, standbyOfferExpiresAt: null,
  }]);
  assert.deepEqual(sent.dashboard.carpools, [
    { rideId: uuid(80), eventTitle: "Practice", eventStartsAt: AT, direction: "to_event", departureAt: AT, pickupArea: "Argyle, TX", remainingSeats: 1, waitlistLength: 0, waitlistsEnabled: true },
    { rideId: uuid(82), eventTitle: null, eventStartsAt: null, direction: "other", departureAt: null, pickupArea: null, remainingSeats: 0, waitlistLength: 4, waitlistsEnabled: false },
  ]);
});

test("a place in line says why it waits or why it ended, as the website does", () => {
  const entry = (row: Record<string, unknown>) => {
    const input = rows();
    Object.assign(input.waitlists[0], row);
    return mapRideOverview(input, facts()).waitlists[0];
  };
  assert.equal(entry({ request_status: "pending_approval" }).awaitingApproval, true);
  assert.equal(entry({ guardian_approval_status: "pending" }).awaitingApproval, true);
  assert.equal(entry({ status: "offered", request_status: "pending_approval" }).awaitingApproval, false);
  assert.equal(entry({ status: "cancelled", end_reason: "ride_cancelled" }).endReason, "ride_cancelled");
  // A reason the app doesn't know isn't passed on.
  assert.equal(entry({ status: "cancelled", end_reason: "something_new" }).endReason, null);
});

test("people are the ones in this community, and only one is the person asking", () => {
  assert.deepEqual(mapRideOverview(rows(), facts()).people, [
    { id: ME, displayName: "Pat Parent", isSelf: true },
    { id: CHILD, displayName: "Case", isSelf: false },
  ]);
});

test("an event the person may not see is nowhere in the overview", () => {
  const overview = mapRideOverview(rows(), facts());
  assert.deepEqual(overview.events.map((event) => event.id), [EVENT]);
  assert.deepEqual(overview.carpools.map((carpool) => carpool.rideId), [uuid(80), uuid(82)]);
  assert.deepEqual(overview.openRequests.map((request) => request.id), [uuid(90), uuid(92)]);
  assert.doesNotMatch(JSON.stringify(overview), /Hidden/);
});

test("another family's name isn't sent before a match, as on the website's driver page", () => {
  const overview = mapRideOverview(rows(), facts());
  assert.deepEqual(overview.openRequests.map((request) => request.passengerName), [null, null]);
  assert.doesNotMatch(JSON.stringify(overview), /Someone Elses Child/);
});

test("a request needs approval only while it waits, and only for someone who may approve it", () => {
  const needs = (status: string, approvable: string[]) => {
    const input = rows();
    input.requests[0].status = status;
    return mapRideOverview(input, facts({ approvablePassengerIds: new Set(approvable) })).requests[0].needsApproval;
  };
  assert.equal(needs("pending_approval", [CHILD]), true);
  assert.equal(needs("pending_approval", []), false);
  assert.equal(needs("pending_approval", [STRANGER]), false);
  for (const status of ["open", "matched", "cancelled", "completed"]) assert.equal(needs(status, [CHILD]), false, status);
});

test("a driver is named by an offer only while it's open or accepted", () => {
  const input = rows();
  const statuses = ["offered", "accepted", "declined", "withdrawn", "expired"];
  input.requests[0].offers = statuses.map((status, i) => ({ ...extras, id: uuid(40 + i), driverName: `Driver ${status}`, status, seatsOffered: 3, proposedPickupAt: "2027-01-05T12:00:00-06:00" }));
  const overview = mapRideOverview(input, facts());
  assert.deepEqual(overview.requests[0].offers.map((offer) => offer.driverName), ["Driver offered", "Driver accepted"]);
  assert.doesNotMatch(JSON.stringify(overview), /declined|withdrawn|expired/);
});

test("a rider in someone else's carpool gets no ID for the other family's pickup or drop-off", () => {
  const withFacts = (primaryInFamily: boolean) => mapRideOverview(rows(), facts({ rides: new Map([[RIDE, { managesPrimary: false, primaryInFamily, passengerNames: [] }]]) })).rides;
  const [rider, driven] = withFacts(false);
  assert.deepEqual([rider.pickupLocationId, rider.dropoffLocationId, rider.nextStatuses], [null, null, []]);
  assert.equal(driven.pickupLocationId, uuid(52), "the driver keeps theirs");
  assert.equal(withFacts(true)[0].pickupLocationId, uuid(50));
});

test("a ride nothing is known about offers no buttons and no names", () => {
  const [ride] = mapRideOverview(rows(), facts({ rides: new Map() })).rides;
  assert.deepEqual([ride.nextStatuses, ride.passengerNames, ride.pickupLocationId], [[], [], null]);
});

test("the next statuses for each status, for the driver, the family and anyone else", () => {
  const all = (actor: { isDriver: boolean; managesPrimary: boolean }) => Object.fromEntries(RIDE_STATUSES.map((status) => [status, nextStatusesFor(status, actor)]));
  const ended = { completed: [], cancelled: [], no_show: [] };
  assert.deepEqual(all({ isDriver: true, managesPrimary: false }), {
    confirmed: ["driver_en_route", "cancelled", "no_show"],
    driver_en_route: ["arrived", "cancelled"],
    arrived: ["picked_up", "cancelled", "no_show"],
    picked_up: ["completed", "cancelled"],
    ...ended,
  });
  // The person who asked, a guardian and an allowed trusted adult are all "manages the primary rider".
  assert.deepEqual(all({ isDriver: false, managesPrimary: true }), { confirmed: ["cancelled"], driver_en_route: ["cancelled"], arrived: ["cancelled"], picked_up: ["cancelled"], ...ended });
  assert.deepEqual(all({ isDriver: false, managesPrimary: false }), { confirmed: [], driver_en_route: [], arrived: [], picked_up: [], ...ended });
});

test("a driver who isn't ready gets the address to finish setup", () => {
  const driver = { ready: false, setupUrl: "https://bandwagon.club/app/driver" };
  assert.deepEqual(mapRideOverview(rows(), facts({ driver })).driver, driver);
  assert.deepEqual(mapRideOverview(rows(), facts()).driver, { ready: true });
});
