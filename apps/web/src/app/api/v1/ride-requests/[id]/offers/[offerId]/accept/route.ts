import { alreadyAccepted } from "@/lib/api-v1/acted-before";
import { isDriverNotCleared, isRequestClosed, offeringDriverCannotDrive } from "@/lib/api-v1/ride-errors";
import { callersOffer, callersRow } from "@/lib/api-v1/ride-guards";
import { rideRoute } from "@/lib/api-v1/ride-route";
import { overviewAgain, rideOverview } from "@/lib/api-v1/rides-overview";
import { acceptOfferAsCurrentUser } from "@/lib/product";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Accepts an offer on one of the caller's requests, and answers with the overview. */
export const POST = rideRoute({ auth: "session", organization: true, body: "ignored", repeat: overviewAgain }, async ({ identity, organizationId, params }, wrote) => {
  const mine = await rideOverview(identity!, organizationId!);
  // An accepted request leaves a trusted adult's overview, so that can't say.
  if (await alreadyAccepted(identity!, organizationId!, params.id, params.offerId)) return { dashboard: await rideOverview(identity!, organizationId!) };
  const request = callersRow(mine, "requests", params.id);
  const offer = callersOffer(request, params.offerId);
  if (offer.status === "accepted") return { dashboard: mine };

  try {
    await acceptOfferAsCurrentUser(identity!, { rideRequestId: request.id, offerId: offer.id, organizationScopeId: organizationId });
    await wrote();
  } catch (error) {
    // The database refuses the ride when the offering driver is no longer cleared.
    if (isDriverNotCleared(error)) throw offeringDriverCannotDrive();
    // Two taps at once: the library locks the request, so the second finds it closed. If the first
    // one accepted this same offer, that is the answer. There is still only one ride.
    if (!isRequestClosed(error)) throw error;
    if (await alreadyAccepted(identity!, organizationId!, request.id, offer.id)) return { dashboard: await rideOverview(identity!, organizationId!) };
    const now = await rideOverview(identity!, organizationId!);
    if (callersOffer(callersRow(now, "requests", request.id), offer.id).status !== "accepted") throw error;
    return { dashboard: now };
  }
  return { dashboard: await rideOverview(identity!, organizationId!) };
});
