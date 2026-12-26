import assert from "node:assert/strict";
import test from "node:test";
import { mapRideOverview, nextStatusesFor, type RideOverviewFacts } from "../src/lib/api-v1/ride-overview-map.ts";
import { dashboardResponse, rideSeatsRequest } from "../src/lib/api-v1/schemas.ts";
import { RIDE_STATUSES } from "../src/lib/ride-policy.ts";

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const ME = uuid(1), CHILD = uuid(2), ELSEWHERE = uuid(3), DRIVER = uuid(4), STRANGER = uuid(5);
const EVENT = uuid(10), HIDDEN_EVENT = uuid(11), REQUEST = uuid(20), RIDE = uuid(30), DRIVEN = uuid(31);
const at = new Date("2027-01-05T18:00:00Z");
const AT = "2027-01-05T18:00:00.000Z";
const later = new Date("2027-01-05T20:30:00Z");
const LATER = "2027-01-05T20:30:00.000Z";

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
        ...extras, id: RIDE, event_title: "Practice", event_starts_at: at, scheduled_pickup_at: later, status: "confirmed", driver_person_id: DRIVER, driver_name: "Dana Driver", remaining_seats: 2, capacity_snapshot: 3,
        pickup_verification_required: true, viewer_pickup_location_id: uuid(50), viewer_dropoff_location_id: uuid(51), primary_pickup_location_id: uuid(50), primary_dropoff_location_id: uuid(51),
      },
      {
        ...extras, id: DRIVEN, event_title: null, event_starts_at: null, scheduled_pickup_at: later, status: "confirmed", driver_person_id: ME, driver_name: "Pat Parent", remaining_seats: 0, capacity_snapshot: 4,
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
    driver: { ready: true, seatCapacity: 4 },
    myOffers: new Map([[uuid(92), { id: uuid(42), seatsOffered: 3 }]]),
    children: [],
    allDayIds: new Set<string>(),
    untimedIds: new Set<string>(),
    waitlistEventIds: new Map([[uuid(70), EVENT]]),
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
    id: REQUEST, publicRef: "abc123", eventId: EVENT, eventTitle: "Practice", eventStartsAt: AT, eventAllDay: false, passengerPersonId: CHILD, passengerName: "Casey Child", direction: "to_event", seatsNeeded: 1, status: "pending_approval",
    requestedPickupAt: AT, pickupArea: "Flower Mound, TX", dropoffArea: null, needsApproval: true,
    offers: [{ id: uuid(40), driverName: "Dana Driver", status: "offered", seatsOffered: 3, proposedPickupAt: AT }],
  }]);
  assert.deepEqual(sent.dashboard.rides[0], {
    id: RIDE, eventTitle: "Practice", eventStartsAt: AT, eventAllDay: false, scheduledPickupAt: LATER, status: "confirmed", role: "rider", driverName: "Dana Driver", passengerNames: ["Casey Child"], remainingSeats: 2, seatsTotal: null,
    pickupVerificationRequired: true, pickupLocationId: uuid(50), dropoffLocationId: uuid(51), nextStatuses: ["cancelled"],
  });
  assert.deepEqual(sent.dashboard.rides[1].waitlist, [{ id: uuid(60), passengerName: "Riley Rider", seatsNeeded: 1, position: 1, status: "waiting", pickupArea: "Lewisville, TX" }]);
  assert.equal(sent.dashboard.rides[1].role, "driver");
  assert.deepEqual(sent.dashboard.waitlists, [{
    id: uuid(70), rideId: RIDE, eventTitle: "Practice", passengerPersonId: CHILD, passengerName: "Casey Child", direction: "to_event", departureAt: AT, eventStartsAt: AT, eventAllDay: false,
    position: 2, waitlistLength: 3, status: "waiting", awaitingApproval: false, endReason: null, standbyOfferExpiresAt: null,
  }]);
  assert.deepEqual(sent.dashboard.carpools, [
    { rideId: uuid(80), eventTitle: "Practice", eventStartsAt: AT, eventAllDay: false, direction: "to_event", departureAt: AT, pickupArea: "Argyle, TX", remainingSeats: 1, waitlistLength: 0, waitlistsEnabled: true },
    { rideId: uuid(82), eventTitle: null, eventStartsAt: null, eventAllDay: false, direction: "other", departureAt: null, pickupArea: null, remainingSeats: 0, waitlistLength: 4, waitlistsEnabled: false },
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
    { id: ME, displayName: "Pat Parent", isSelf: true, actingFor: false, mayDo: [] },
    { id: CHILD, displayName: "Case", isSelf: false, actingFor: false, mayDo: [] },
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

test("a ride says when its pickup is, apart from when its event starts", () => {
  const input = rows();
  const times = () => mapRideOverview(input, facts()).rides.map((ride) => [ride.eventStartsAt, ride.scheduledPickupAt]);
  // The way home from the event, and a ride that isn't for one.
  assert.deepEqual(times(), [[AT, LATER], [null, LATER]]);
  input.rides[0].scheduled_pickup_at = null as never;
  assert.deepEqual(times()[0], [AT, null]);
});

test("a driver who isn't ready gets the address to finish setup", () => {
  const driver = { ready: false, seatCapacity: null, setupUrl: "https://bandwagon.club/app/driver" };
  assert.deepEqual(mapRideOverview(rows(), facts({ driver })).driver, driver);
  assert.deepEqual(mapRideOverview(rows(), facts()).driver, { ready: true, seatCapacity: 4 });
});

test("open requests are only for a driver who is ready", () => {
  assert.deepEqual(mapRideOverview(rows(), facts({ driver: { ready: false, seatCapacity: 4 } })).openRequests, []);
  assert.equal(mapRideOverview(rows(), facts()).openRequests.length, 2);
});

test("an open request holds the person's own offer and nobody else's", () => {
  assert.deepEqual(mapRideOverview(rows(), facts()).openRequests.map((request) => request.myOffer), [null, { id: uuid(42), seatsOffered: 3 }]);
});

test("a driver's ride has the IDs of its places only until it's over", () => {
  const places = (index: number, status: string) => {
    const input = rows();
    input.rides[index].status = status;
    input.rides[1].viewer_dropoff_location_id = uuid(53) as never;
    const ride = mapRideOverview(input, facts()).rides[index];
    return [ride.pickupLocationId, ride.dropoffLocationId];
  };
  const live = ["confirmed", "driver_en_route", "arrived", "picked_up"];
  for (const status of RIDE_STATUSES) {
    assert.deepEqual(places(1, status), live.includes(status) ? [uuid(52), uuid(53)] : [null, null], status);
    // The family's own places stay with their ride.
    assert.deepEqual(places(0, status), [uuid(50), uuid(51)], status);
  }
});

const HELPED = uuid(6), HELPED_SIBLING = uuid(7);
const HELPED_REQUEST = uuid(21), HELPED_RIDE = uuid(32);

/** A request as getDelegateOverview gives it to someone who may see ride details. */
const helpedRequest = (row: Record<string, unknown> = {}) => ({
  ...extras, id: HELPED_REQUEST, public_ref: "mno345", event_title: "Recital", event_starts_at: at, passenger_person_id: SECRET, direction: "to_event", status: "open",
  requested_pickup_at: at, pickup_area: "Argyle, TX", canManage: true, seats_needed: SECRET, dropoff_area: SECRET, event_id: SECRET, passenger_name: SECRET,
  offers: [{ ...extras, id: uuid(41), driverName: "Dee Driver", seatsOffered: 2, proposedPickupAt: "2027-01-05T12:00:00-06:00" }], ...row,
});
const helpedRide = (row: Record<string, unknown> = {}) => ({
  ...extras, id: HELPED_RIDE, public_ref: SECRET, status: "confirmed", scheduled_pickup_at: later, driver_name: "Dee Driver", event_title: "Recital", event_starts_at: at, pickup_area: SECRET,
  vehicle_color: SECRET, canManage: true, remaining_seats: SECRET, pickup_verification_required: SECRET, viewer_pickup_location_id: SECRET, ...row,
});
type Child = RideOverviewFacts["children"][number];
const helped = (rows: Partial<Child> = {}): Child => ({ ...extras, id: HELPED, name: "Harper", mayDo: ["request_rides", "view_ride_details"], startedRideIds: new Set([HELPED_RIDE]), requests: [], pendingApprovals: [], rides: [], ...rows });
const withChildren = (...children: Child[]) => {
  const sent = JSON.parse(JSON.stringify({ dashboard: mapRideOverview(rows(), facts({ children })) }));
  assert.deepEqual(dashboardResponse.parse(sent), sent);
  assert.doesNotMatch(JSON.stringify(sent), new RegExp(SECRET));
  return sent.dashboard;
};

test("a trusted adult's child, requests and rides hold only what the household page shows", () => {
  const overview = withChildren(helped({ requests: [helpedRequest()], rides: [helpedRide()] }));
  assert.deepEqual(overview.people.at(-1), { id: HELPED, displayName: "Harper", isSelf: false, actingFor: true, mayDo: ["request_rides", "view_ride_details"] });
  assert.deepEqual(overview.requests.slice(1), [{
    id: HELPED_REQUEST, publicRef: null, eventId: null, eventTitle: "Recital", eventStartsAt: null, eventAllDay: false, passengerPersonId: HELPED, passengerName: "Harper", direction: null, seatsNeeded: null, status: "open",
    requestedPickupAt: null, pickupArea: null, dropoffArea: null, needsApproval: false,
    offers: [{ id: uuid(41), driverName: "Dee Driver", status: "offered", seatsOffered: null, proposedPickupAt: null }],
  }]);
  assert.deepEqual(overview.rides.slice(2), [{
    id: HELPED_RIDE, eventTitle: "Recital", eventStartsAt: AT, eventAllDay: false, scheduledPickupAt: LATER, status: "confirmed", role: "rider", driverName: "Dee Driver", passengerNames: ["Harper"], remainingSeats: null, seatsTotal: null,
    pickupVerificationRequired: null, pickupLocationId: null, dropoffLocationId: null, nextStatuses: ["cancelled"],
  }]);
});

test("a request a trusted adult may approve is there once, without offers they may not see", () => {
  const waiting = helpedRequest({ status: "pending_approval" });
  // Without "See ride details", only the waiting list has it.
  const [alone] = withChildren(helped({ pendingApprovals: [waiting] })).requests.slice(1);
  // The page says when and roughly where only while the adult has to decide.
  assert.deepEqual([alone.needsApproval, alone.offers, alone.requestedPickupAt, alone.pickupArea], [true, [], AT, "Argyle, TX"]);
  const both = withChildren(helped({ pendingApprovals: [waiting], requests: [{ ...waiting, offers: [] }] })).requests.slice(1);
  assert.deepEqual(both.map((request: { id: string; needsApproval: boolean }) => [request.id, request.needsApproval]), [[HELPED_REQUEST, true]]);
  const [short] = withChildren(helped({ pendingApprovals: [waiting], requests: [{ id: HELPED_REQUEST, status: "pending_approval", event_title: "Recital", requested_pickup_at: at, offers: [], limitedView: true }] })).requests.slice(1);
  assert.deepEqual([short.requestedPickupAt, short.pickupArea], [AT, "Argyle, TX"]);
  const [undecidable] = withChildren(helped({ requests: [waiting] })).requests.slice(1);
  assert.deepEqual([undecidable.needsApproval, undecidable.requestedPickupAt, undecidable.pickupArea], [false, null, null]);
});

test("a matched request is left to its ride, unless the short view is all the trusted adult has", () => {
  assert.equal(withChildren(helped({ requests: [helpedRequest({ status: "matched" })] })).requests.length, 1);
  const short = { id: HELPED_REQUEST, public_ref: "mno345", status: "matched", direction: "to_event", requested_pickup_at: null, event_title: "Recital", offers: [], offerCount: 1, limitedView: true };
  assert.equal(withChildren(helped({ requests: [short] })).requests[1].pickupArea, null);
});

test("a trusted adult gets the cancel button only where the household page has one that works", () => {
  const next = (ride: Record<string, unknown>, child: Partial<Child> = {}) => withChildren(helped({ rides: [helpedRide(ride)], ...child })).rides[2].nextStatuses;
  assert.deepEqual(next({}), ["cancelled"]);
  assert.deepEqual(next({ canManage: false }), []);
  // Someone else's request started this carpool, so the library would refuse.
  assert.deepEqual(next({}, { startedRideIds: new Set() }), []);
  for (const status of ["driver_en_route", "arrived", "picked_up"]) assert.deepEqual(next({ status }), [], status);
});

test("a ride with two children the adult helps, or one that's already theirs, is there once", () => {
  const sibling = helped({ id: HELPED_SIBLING, name: "Hollis", startedRideIds: new Set(), rides: [helpedRide()] });
  const shared = withChildren(sibling, helped({ rides: [helpedRide()] })).rides.slice(2);
  assert.deepEqual(shared.map((ride: { passengerNames: string[]; nextStatuses: string[] }) => [ride.passengerNames, ride.nextStatuses]), [[["Hollis", "Harper"], ["cancelled"]]]);
  assert.equal(withChildren(helped({ rides: [helpedRide({ id: DRIVEN })] })).rides.length, 2);
});

test("every place that sends an event's start says whether the event is all day", () => {
  const sent = (allDay: string[]) => {
    const marked = mapRideOverview(rows(), facts({ children: [helped({ rides: [helpedRide()] })], allDayIds: new Set(allDay) }));
    return {
      rides: marked.rides.map((ride) => [ride.id, ride.eventAllDay]),
      carpools: marked.carpools.map((carpool) => [carpool.rideId, carpool.eventAllDay]),
      openRequests: marked.openRequests.map((request) => [request.id, request.eventAllDay]),
    };
  };
  // DRIVEN, carpool 82 and request 92 aren't for an event, so they stay false even if marked.
  assert.deepEqual(sent([RIDE, DRIVEN, HELPED_RIDE, uuid(80), uuid(82), uuid(90), uuid(92)]), {
    rides: [[RIDE, true], [DRIVEN, false], [HELPED_RIDE, true]],
    carpools: [[uuid(80), true], [uuid(82), false]],
    openRequests: [[uuid(90), true], [uuid(92), false]],
  });
  assert.deepEqual(sent([]), {
    rides: [[RIDE, false], [DRIVEN, false], [HELPED_RIDE, false]],
    carpools: [[uuid(80), false], [uuid(82), false]],
    openRequests: [[uuid(90), false], [uuid(92), false]],
  });
});

test("an event whose start isn't sent says nothing about being all day", () => {
  const overview = mapRideOverview(rows(), facts({ children: [helped({ rides: [helpedRide({ event_title: null, event_starts_at: null })] })], allDayIds: new Set([HELPED_RIDE]) }));
  assert.deepEqual([overview.rides[2].eventStartsAt, overview.rides[2].eventAllDay], [null, false]);
});

test("a departure that would only be an all-day event's start isn't sent", () => {
  const WAITING = uuid(70), CARPOOL = uuid(80);
  const sent = (overrides: Partial<RideOverviewFacts>) => {
    const overview = JSON.parse(JSON.stringify({ dashboard: mapRideOverview(rows(), facts(overrides)) }));
    assert.deepEqual(dashboardResponse.parse(overview), overview);
    return [overview.dashboard.carpools[0], overview.dashboard.waitlists[0]].map((row) => [row.departureAt, row.eventStartsAt, row.eventAllDay]);
  };
  const allDayIds = new Set([CARPOOL, WAITING]), untimedIds = new Set([CARPOOL, WAITING]);
  assert.deepEqual(sent({ allDayIds, untimedIds }), [[null, AT, true], [null, AT, true]]);
  // A time somebody set is sent, all day or not.
  assert.deepEqual(sent({ allDayIds }), [[AT, AT, true], [AT, AT, true]]);
  // A timed event's start still stands in for a time nobody set.
  assert.deepEqual(sent({ untimedIds }), [[AT, AT, false], [AT, AT, false]]);
});

test("a place in line says nothing about an event the person may not see, or about no event", () => {
  const entry = (overrides: Partial<RideOverviewFacts>) => {
    const [row] = mapRideOverview(rows(), facts(overrides)).waitlists;
    return [row.departureAt, row.eventStartsAt, row.eventAllDay];
  };
  assert.deepEqual(entry({ waitlistEventIds: new Map() }), [AT, null, false]);
  const hidden = { waitlistEventIds: new Map([[uuid(70), HIDDEN_EVENT]]), allDayIds: new Set([uuid(70)]) };
  assert.deepEqual(entry(hidden), [AT, null, false]);
  // Its all-day start doesn't come through as a departure either.
  assert.deepEqual(entry({ ...hidden, untimedIds: new Set([uuid(70)]) }), [null, null, false]);
});

test("only a ride the person drives says how many seats there are", () => {
  const overview = mapRideOverview(rows(), facts({ children: [helped({ rides: [helpedRide({ capacity_snapshot: 5 })] })] }));
  assert.deepEqual(overview.rides.map((ride) => [ride.id, ride.seatsTotal]), [[RIDE, null], [DRIVEN, 4], [HELPED_RIDE, null]]);
});

test("a request says when its event is, only where the person may see the event", () => {
  const sent = (eventId: string | null, overrides: Partial<RideOverviewFacts> = {}) => {
    const input = rows();
    input.requests[0].event_id = eventId as never;
    const [request] = mapRideOverview(input, facts(overrides)).requests;
    return [request.eventStartsAt, request.eventAllDay];
  };
  const allDayIds = new Set([REQUEST]);
  assert.deepEqual(sent(EVENT), [AT, false]);
  assert.deepEqual(sent(EVENT, { allDayIds }), [AT, true]);
  assert.deepEqual(sent(null, { allDayIds }), [null, false]);
  assert.deepEqual(sent(HIDDEN_EVENT, { allDayIds }), [null, false]);
});

test("a helped child's request says nothing about when its event is", () => {
  const overview = withChildren(helped({ requests: [helpedRequest({ event_id: EVENT })] }));
  assert.deepEqual([overview.requests[1].eventStartsAt, overview.requests[1].eventAllDay], [null, false]);
});

test("a driven ride with 10 seats says 10, which a seat change takes back", () => {
  const input = rows();
  input.rides[1].capacity_snapshot = 10;
  const { seatsTotal } = mapRideOverview(input, facts()).rides[1];
  assert.equal(seatsTotal, 10);
  assert.equal(rideSeatsRequest.safeParse({ seats: seatsTotal }).success, true);
});
