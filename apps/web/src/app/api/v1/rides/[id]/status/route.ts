import { badInput, parseUuid } from "@/lib/api-v1/policy";
import { isWrongStep } from "@/lib/api-v1/ride-errors";
import { assertMayGoTo, callersRow } from "@/lib/api-v1/ride-guards";
import { rideRoute } from "@/lib/api-v1/ride-route";
import { rideOverview } from "@/lib/api-v1/rides-overview";
import { rideStatusRequest } from "@/lib/api-v1/schemas";
import { getDb } from "@/lib/db";
import { transitionRideAsCurrentUser } from "@/lib/product";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Whether this person already cancelled this ride. A cancelled ride leaves the family's overview, so that can't say. */
async function alreadyCancelled(rideId: string | null, organizationId: string, personId: string) {
  if (!rideId) return false;
  const result = await getDb()!.query(
    `select 1 from rides r join ride_status_events e on e.ride_id=r.id
      where r.id=$1 and r.organization_id=$2 and r.status='cancelled' and e.to_status='cancelled' and e.actor_person_id=$3`,
    [rideId, organizationId, personId],
  );
  return result.rows.length > 0;
}

async function hasStatus(rideId: string, status: string) {
  const result = await getDb()!.query("select 1 from rides where id=$1 and status=$2", [rideId, status]);
  return result.rows.length > 0;
}

/** One of the ride day buttons, as on the website. Answers with the overview. The reason goes in and doesn't come back. */
export const POST = rideRoute({ auth: "session", organization: true }, async ({ identity, organizationId, body, params }) => {
  const input = rideStatusRequest.safeParse(body);
  if (!input.success) throw badInput();
  const { toStatus, reason } = input.data;

  const mine = await rideOverview(identity!, organizationId!);
  if (toStatus === "cancelled" && (await alreadyCancelled(parseUuid(params.id), organizationId!, identity!.personId))) {
    // Read again: the first tap may have finished after `mine` was read.
    return { dashboard: await rideOverview(identity!, organizationId!) };
  }
  const ride = callersRow(mine, "rides", params.id);
  // The same button again changes nothing and alerts no one.
  if (ride.status === toStatus) return { dashboard: mine };
  assertMayGoTo(ride, toStatus);

  try {
    await transitionRideAsCurrentUser(identity!, { rideId: ride.id, toStatus, reason: reason || null, organizationScopeId: organizationId });
  } catch (error) {
    // Two taps at once: the library locks the ride, so the second finds the status already changed.
    if (!isWrongStep(error) || !(await hasStatus(ride.id, toStatus))) throw error;
  }
  return { dashboard: await rideOverview(identity!, organizationId!) };
});
