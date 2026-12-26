import { badInput } from "@/lib/api-v1/policy";
import { driverSetupNeeded } from "@/lib/api-v1/ride-errors";
import { callersRow } from "@/lib/api-v1/ride-guards";
import { rideRoute } from "@/lib/api-v1/ride-route";
import { overviewAgain, rideOverview } from "@/lib/api-v1/rides-overview";
import { rideOfferRequest } from "@/lib/api-v1/schemas";
import { offerRideAsCurrentUser } from "@/lib/product";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Offers seats as the website does, and answers with the overview. The note goes in and doesn't come back. */
export const POST = rideRoute({ auth: "session", organization: true, repeat: overviewAgain }, async ({ identity, organizationId, body, params }, wrote) => {
  const input = rideOfferRequest.safeParse(body);
  if (!input.success) throw badInput();

  const mine = await rideOverview(identity!, organizationId!);
  // Before the ID check: a driver who isn't cleared is told why, whatever they sent.
  if (!mine.driver.ready) throw driverSetupNeeded();
  const request = callersRow(mine, "openRequests", params.id);

  await offerRideAsCurrentUser(identity!, { ...input.data, rideRequestId: request.id, organizationScopeId: organizationId });
  await wrote();
  return { dashboard: await rideOverview(identity!, organizationId!) };
});
