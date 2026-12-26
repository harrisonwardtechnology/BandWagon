import { badInput } from "@/lib/api-v1/policy";
import { rideNotFound } from "@/lib/api-v1/ride-errors";
import { callersRow } from "@/lib/api-v1/ride-guards";
import { rideRoute } from "@/lib/api-v1/ride-route";
import { rideOverview } from "@/lib/api-v1/rides-overview";
import { rideApprovalRequest } from "@/lib/api-v1/schemas";
import { getDb } from "@/lib/db";
import { approveRideAsCurrentUser } from "@/lib/product";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Whether this person already gave this answer on this request. */
async function alreadyDecided(rideRequestId: string, personId: string, approve: boolean) {
  const result = await getDb()!.query(
    `select 1 from ride_requests where id=$1 and approved_by_person_id=$2 and guardian_approval_status=$3`,
    [rideRequestId, personId, approve ? "approved" : "denied"],
  );
  return result.rows.length > 0;
}

/** Approves or declines a request that waits for this person, and answers with the overview. */
export const POST = rideRoute({ auth: "session", organization: true }, async ({ identity, organizationId, body, params }) => {
  const input = rideApprovalRequest.safeParse(body);
  if (!input.success) throw badInput();

  const mine = await rideOverview(identity!, organizationId!);
  const request = callersRow(mine, "requests", params.id);
  if (!request.needsApproval) {
    // The same answer again changes nothing. Anything else isn't waiting for this person.
    if (!(await alreadyDecided(request.id, identity!.personId, input.data.approve))) throw rideNotFound();
    return { dashboard: mine };
  }

  await approveRideAsCurrentUser(identity!, { rideRequestId: request.id, approve: input.data.approve, organizationScopeId: organizationId });
  return { dashboard: await rideOverview(identity!, organizationId!) };
});
