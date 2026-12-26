// Every ride route checks the IDs it was sent against the caller's own overview
// before it calls the library. The library's refusals can't be told apart once
// they're worded: some would say that an ID exists but isn't the caller's to act
// on. Keep imports relative so tests can load this file.
import { rideNotFound } from "./ride-errors.ts";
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

/** The offer with this ID on one of the caller's own requests, or the not_found answer. */
export function callersOffer(request: RideOverview["requests"][number], id: string): RideOverview["requests"][number]["offers"][number] {
  const wanted = id.toLowerCase();
  const offer = request.offers.find((entry) => entry.id === wanted);
  if (!offer) throw rideNotFound();
  return offer;
}
