// Which rides belong on the rider's side of the Pass tab, and which riders on the
// driver's side need more than Check Off.
import type { RideOverview, RidePassRidersResponse } from "../api/types";
import { isOver, rideInstant } from "../rides/format";

type Ride = RideOverview["rides"][number];

/** One with no time at all goes last. */
const at = (ride: Ride) => rideInstant(ride)?.getTime() ?? Number.MAX_SAFE_INTEGER;

/** The rides the person or their riders are on that aren't over, the soonest first. */
export const passRides = (rides: Ride[]): Ride[] =>
  rides.filter((ride) => ride.role === "rider" && !isOver(ride)).sort((a, b) => at(a) - at(b));

type Rider = RidePassRidersResponse["rides"][number]["riders"][number];

/** Not in yet, and only their own pass or the pickup check will do. */
export const mustVerify = ({ checkedInAt, needsPass }: Rider) => needsPass && !checkedInAt;
