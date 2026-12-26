// Every ride route checks the IDs it was sent against the caller's own overview
// before it calls the library. The library's refusals can't be told apart once
// they're worded: some would say that an ID exists but isn't the caller's to act
// on. Keep imports relative so tests can load this file.
import { canActorTransitionRide, canTransitionRide, type RideStatus } from "../ride-policy.ts";
import { driverOnly, rideNotFound, wrongStep } from "./ride-errors.ts";
import type { RideOverview } from "./ride-overview-map.ts";

type ListName = Exclude<keyof RideOverview, "driver">;

/**
 * The row for an ID in one of the caller's own lists in the header's community,
 * or the not_found answer. `requests` is the family's own and `openRequests` is
 * what a driver may offer on. A carpool goes by its ride's ID. Hand the row's ID
 * to the library, which compares IDs as text.
 */
export function callersRow<List extends ListName>(overview: RideOverview, list: List, id: string): RideOverview[List][number] {
  const wanted = id.toLowerCase();
  const rows: readonly RideOverview[List][number][] = overview[list];
  const row = rows.find((entry) => (list === "carpools" ? (entry as RideOverview["carpools"][number]).rideId : (entry as { id: string }).id) === wanted);
  if (!row) throw rideNotFound();
  return row;
}

/** Someone the caller may ask for a ride for: their own family, or a child who they may ask for as a trusted adult. */
export function riderToAskFor(overview: RideOverview, id: string): RideOverview["people"][number] {
  const rider = callersRow(overview, "people", id);
  if (rider.actingFor && !rider.mayDo.includes("request_rides")) throw rideNotFound();
  return rider;
}

/** Someone in the caller's own family. The website has no waitlist buttons for a trusted adult. */
export function ownRider(overview: RideOverview, id: string): RideOverview["people"][number] {
  const rider = callersRow(overview, "people", id);
  if (rider.actingFor) throw rideNotFound();
  return rider;
}

/** The offer with this ID on one of the caller's own requests, or the not_found answer. */
export function callersOffer(request: RideOverview["requests"][number], id: string): RideOverview["requests"][number]["offers"][number] {
  const wanted = id.toLowerCase();
  const offer = request.offers.find((entry) => entry.id === wanted);
  if (!offer) throw rideNotFound();
  return offer;
}

/**
 * Refuses a status the overview doesn't offer this person, with the answer the
 * library's own refusal would get. The library says it in a different order, so
 * it isn't asked.
 */
export function assertMayGoTo(ride: RideOverview["rides"][number], toStatus: RideStatus): void {
  if (ride.nextStatuses.includes(toStatus)) return;
  if (ride.role !== "driver" && !canActorTransitionRide({ actorIsDriver: false, actorManagesPrimary: true, toStatus })) throw driverOnly();
  if (!canTransitionRide(ride.status, toStatus)) throw wrongStep();
  // A family that shares the carpool can't cancel it for everyone.
  throw rideNotFound();
}

/**
 * The pickup or drop-off place with this ID on one of the caller's rides, or on
 * the one ride they named, or the not_found answer. `rideId` is null when they
 * didn't name one.
 */
export function callersLocation(overview: RideOverview, id: string, rideId?: string): { locationId: string; rideId: string | null } {
  const wanted = id.toLowerCase();
  const named = rideId === undefined ? null : callersRow(overview, "rides", rideId);
  const found = (named ? [named] : overview.rides).some((ride) => ride.pickupLocationId === wanted || ride.dropoffLocationId === wanted);
  if (!found) throw rideNotFound();
  return { locationId: wanted, rideId: named?.id ?? null };
}
