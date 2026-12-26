import { badInput } from "@/lib/api-v1/policy";
import { driverOnly, seatsOutOfRange } from "@/lib/api-v1/ride-errors";
import { callersRow } from "@/lib/api-v1/ride-guards";
import { rideRoute } from "@/lib/api-v1/ride-route";
import { overviewAgain, rideOverview } from "@/lib/api-v1/rides-overview";
import { rideSeatsRequest } from "@/lib/api-v1/schemas";
import { getDb } from "@/lib/db";
import { updateRideSeatsAsCurrentUser } from "@/lib/product";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Asked of the database, because the overview read before this may be out of date by now. */
async function alreadyHasSeats(rideId: string, seats: number) {
  const result = await getDb()!.query("select 1 from rides where id=$1 and capacity_snapshot=$2", [rideId, seats]);
  return result.rows.length > 0;
}

/** Changes how many seats the driver's ride has, as the website does, and answers with the overview. */
export const PUT = rideRoute({ auth: "session", organization: true, repeat: overviewAgain }, async ({ identity, organizationId, body, params }, wrote) => {
  const input = rideSeatsRequest.safeParse(body);
  if (!input.success) {
    // A number outside the range is told the range. Anything else gets the usual answer.
    const outOfRange = input.error.issues.every((issue) => issue.path[0] === "seats" && (issue.code === "too_small" || issue.code === "too_big"));
    throw outOfRange ? seatsOutOfRange() : badInput();
  }

  const mine = await rideOverview(identity!, organizationId!);
  const ride = callersRow(mine, "rides", params.id);
  if (ride.role !== "driver") throw driverOnly();
  if (!(await alreadyHasSeats(ride.id, input.data.seats))) {
    await updateRideSeatsAsCurrentUser(identity!, { rideId: ride.id, seats: input.data.seats, organizationScopeId: organizationId });
    await wrote();
  }
  // Read again either way: the first tap may have finished after `mine` was read.
  return { dashboard: await rideOverview(identity!, organizationId!) };
});
