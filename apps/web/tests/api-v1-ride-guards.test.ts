import assert from "node:assert/strict";
import test from "node:test";
import { callersRow } from "../src/lib/api-v1/ride-guards.ts";
import { rideProblem } from "../src/lib/api-v1/ride-errors.ts";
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
