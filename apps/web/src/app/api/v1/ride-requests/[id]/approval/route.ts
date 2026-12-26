import { alreadyDecided } from "@/lib/api-v1/acted-before";
import { badInput, parseUuid } from "@/lib/api-v1/policy";
import { rideNotFound } from "@/lib/api-v1/ride-errors";
import { rideRoute } from "@/lib/api-v1/ride-route";
import { overviewAgain, rideOverview } from "@/lib/api-v1/rides-overview";
import { rideApprovalRequest } from "@/lib/api-v1/schemas";
import { approveRideAsCurrentUser } from "@/lib/product";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Approves or declines a request that waits for this person, and answers with the overview. */
export const POST = rideRoute({ auth: "session", organization: true, repeat: overviewAgain }, async ({ identity, organizationId, body, params }, wrote) => {
  const input = rideApprovalRequest.safeParse(body);
  if (!input.success) throw badInput();

  const mine = await rideOverview(identity!, organizationId!);
  const request = mine.requests.find((entry) => entry.id === parseUuid(params.id));
  if (!request?.needsApproval) {
    // The same answer again changes nothing. The request may have left a trusted adult's
    // overview since, so that can't say. Anything else isn't waiting for this person.
    if (!(await alreadyDecided(identity!, organizationId!, params.id, input.data.approve))) throw rideNotFound();
    return { dashboard: await rideOverview(identity!, organizationId!) };
  }

  await approveRideAsCurrentUser(identity!, { rideRequestId: request.id, approve: input.data.approve, organizationScopeId: organizationId });
  await wrote();
  return { dashboard: await rideOverview(identity!, organizationId!) };
});
