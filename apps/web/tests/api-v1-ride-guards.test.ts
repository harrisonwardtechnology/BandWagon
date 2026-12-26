import assert from "node:assert/strict";
import test from "node:test";
import { assertMayGoTo, callersLocation, callersRow, ownRider, riderToAskFor } from "../src/lib/api-v1/ride-guards.ts";
import { rideProblem } from "../src/lib/api-v1/ride-errors.ts";
import { RIDE_STATUSES } from "../src/lib/ride-policy.ts";
import type { RideOverview } from "../src/lib/api-v1/ride-overview-map.ts";

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "a")}`;

// Only the fields the guard reads.
const overview = {
  people: [{ id: uuid(1) }],
  events: [{ id: uuid(2) }],
  requests: [{ id: uuid(3), needsApproval: true }],
  openRequests: [{ id: uuid(4) }],
  rides: [{ id: uuid(5) }],
  carpools: [{ rideId: uuid(6) }],
  waitlists: [{ id: uuid(7), rideId: uuid(8) }],
} as unknown as RideOverview;

const LISTS = [["people", 1], ["events", 2], ["requests", 3], ["openRequests", 4], ["rides", 5], ["carpools", 6], ["waitlists", 7]] as const;

test("an ID in the caller's own list comes back as that row", () => {
  for (const [list, n] of LISTS) assert.equal(callersRow(overview, list, uuid(n)), overview[list][0], list);
  assert.equal(callersRow(overview, "requests", uuid(3)).needsApproval, true);
});

test("an ID is matched however its letters are cased, and the row holds the stored one", () => {
  assert.equal(callersRow(overview, "people", uuid(1).toUpperCase()).id, uuid(1));
});

test("any other ID is not found, in the words used for one that doesn't exist", () => {
  const missing = rideProblem(new Error("Ride not found"))!;
  const refused = (list: (typeof LISTS)[number][0], id: string) => assert.throws(
    () => callersRow(overview, list, id),
    { name: "V1Problem", code: missing.code, message: missing.message },
    `${list} ${id}`,
  );
  for (const [list, n] of LISTS) {
    // Made up, malformed, empty, and another list's ID.
    for (const id of [uuid(99), "not-an-id", "", uuid(n === 1 ? 2 : 1)]) refused(list, id);
  }
  // A carpool goes by its ride, and a place in line by its own ID.
  refused("waitlists", uuid(8));
});

test("a trusted adult may ask for a child only with that permission, and never puts one in a waitlist", () => {
  const people = [{ id: uuid(1), actingFor: false, mayDo: [] }, { id: uuid(2), actingFor: true, mayDo: ["request_rides"] }, { id: uuid(3), actingFor: true, mayDo: ["approve_rides", "view_ride_details"] }];
  const mine = { people } as unknown as RideOverview;
  const missing = { name: "V1Problem", code: "not_found", message: rideProblem(new Error("Ride not found"))!.message };
  for (const n of [1, 2]) assert.equal(riderToAskFor(mine, uuid(n)), people[n - 1]);
  for (const n of [3, 9]) assert.throws(() => riderToAskFor(mine, uuid(n)), missing);
  assert.equal(ownRider(mine, uuid(1)), people[0]);
  for (const n of [2, 3, 9]) assert.throws(() => ownRider(mine, uuid(n)), missing);
});

type Ride = RideOverview["rides"][number];
const refusal = (libraryMessage: string) => {
  const { code, message } = rideProblem(new Error(libraryMessage))!;
  return { name: "V1Problem", code, message };
};

test("a status the overview offers is let through", () => {
  const ride = { status: "confirmed", role: "driver", nextStatuses: ["driver_en_route", "cancelled", "no_show"] } as unknown as Ride;
  for (const toStatus of ride.nextStatuses) assert.doesNotThrow(() => assertMayGoTo(ride, toStatus));
});

test("any other status is refused in the words the library's own refusal gets", () => {
  const driverOnly = refusal("Only the assigned driver can perform this ride update");
  const wrongStep = refusal("Invalid ride transition: confirmed -> completed");
  assert.deepEqual([driverOnly.code, wrongStep.code], ["not_allowed", "bad_request"]);

  const rider = { status: "confirmed", role: "rider", nextStatuses: ["cancelled"] } as unknown as Ride;
  for (const toStatus of RIDE_STATUSES.filter((status) => status !== "confirmed" && status !== "cancelled")) assert.throws(() => assertMayGoTo(rider, toStatus), driverOnly, toStatus);

  const driver = { status: "confirmed", role: "driver", nextStatuses: ["driver_en_route", "cancelled", "no_show"] } as unknown as Ride;
  for (const toStatus of ["arrived", "picked_up", "completed"] as const) assert.throws(() => assertMayGoTo(driver, toStatus), wrongStep, toStatus);
  assert.throws(() => assertMayGoTo({ ...rider, status: "completed", nextStatuses: [] }, "cancelled"), wrongStep);

  // Another family in a shared carpool, who can't cancel it for everyone.
  assert.throws(() => assertMayGoTo({ ...rider, nextStatuses: [] }, "cancelled"), refusal("Person is not authorized to update this ride"));
});

test("a place is found only on the caller's own rides, and only on the ride that was named", () => {
  const rides = [
    { id: uuid(20), pickupLocationId: uuid(21), dropoffLocationId: uuid(22) },
    { id: uuid(30), pickupLocationId: uuid(31), dropoffLocationId: null },
  ];
  const mine = { rides } as unknown as RideOverview;
  assert.deepEqual(callersLocation(mine, uuid(21).toUpperCase()), { locationId: uuid(21), rideId: null });
  assert.deepEqual(callersLocation(mine, uuid(22), uuid(20).toUpperCase()), { locationId: uuid(22), rideId: uuid(20) });
  const missing = refusal("Location not found");
  for (const [id, rideId] of [[uuid(99)], [uuid(20)], [""], ["null"], [uuid(31), uuid(20)], [uuid(21), uuid(99)]]) assert.throws(() => callersLocation(mine, id, rideId), missing, `${id} ${rideId}`);
});
