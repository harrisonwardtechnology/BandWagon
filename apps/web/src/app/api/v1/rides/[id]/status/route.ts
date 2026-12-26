import { alreadyCancelled } from "@/lib/api-v1/acted-before";
import { badInput } from "@/lib/api-v1/policy";
import { isWrongStep } from "@/lib/api-v1/ride-errors";
import { assertMayGoTo, callersRow } from "@/lib/api-v1/ride-guards";
import { rideRoute } from "@/lib/api-v1/ride-route";
import { overviewAgain, rideOverview } from "@/lib/api-v1/rides-overview";
import { rideStatusRequest } from "@/lib/api-v1/schemas";
import { getDb } from "@/lib/db";
import { transitionRideAsCurrentUser } from "@/lib/product";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

async function hasStatus(rideId: string, status: string) {
  const result = await getDb()!.query("select 1 from rides where id=$1 and status=$2", [rideId, status]);
  return result.rows.length > 0;
}

/** One of the ride day buttons, as on the website. Answers with the overview. The reason goes in and doesn't come back. */
export const POST = rideRoute({ auth: "session", organization: true, repeat: overviewAgain }, async ({ identity, organizationId, body, params }, wrote) => {
  const input = rideStatusRequest.safeParse(body);
  if (!input.success) throw badInput();
  const { toStatus, reason } = input.data;

  const mine = await rideOverview(identity!, organizationId!);
  if (toStatus === "cancelled" && (await alreadyCancelled(identity!, organizationId!, params.id))) {
    // A cancelled ride leaves the overview, so that can't say. Read again: the first tap may have finished after `mine` was read.
    return { dashboard: await rideOverview(identity!, organizationId!) };
  }
  const ride = callersRow(mine, "rides", params.id);
  // The same button again changes nothing and alerts no one.
  if (ride.status === toStatus) return { dashboard: mine };
  assertMayGoTo(ride, toStatus);

  try {
    await transitionRideAsCurrentUser(identity!, { rideId: ride.id, toStatus, reason: reason || null, organizationScopeId: organizationId });
    await wrote();
  } catch (error) {
    // Two taps at once: the library locks the ride, so the second finds the status already changed.
    if (!isWrongStep(error) || !(await hasStatus(ride.id, toStatus))) throw error;
  }
  return { dashboard: await rideOverview(identity!, organizationId!) };
});
