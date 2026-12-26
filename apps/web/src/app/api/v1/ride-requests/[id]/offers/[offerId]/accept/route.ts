import { alreadyAccepted } from "@/lib/api-v1/acted-before";
import { offeringDriverCannotDrive } from "@/lib/api-v1/ride-errors";
import { callersOffer, callersRow } from "@/lib/api-v1/ride-guards";
import { rideRoute } from "@/lib/api-v1/ride-route";
import { rideOverview } from "@/lib/api-v1/rides-overview";
import { acceptOfferAsCurrentUser } from "@/lib/product";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Accepts an offer on one of the caller's requests, and answers with the overview. */
export const POST = rideRoute({ auth: "session", organization: true, body: "ignored" }, async ({ identity, organizationId, params }) => {
  const mine = await rideOverview(identity!, organizationId!);
  // An accepted request leaves a trusted adult's overview, so that can't say.
  if (await alreadyAccepted(identity!, organizationId!, params.id, params.offerId)) return { dashboard: await rideOverview(identity!, organizationId!) };
  const request = callersRow(mine, "requests", params.id);
  const offer = callersOffer(request, params.offerId);
  if (offer.status === "accepted") return { dashboard: mine };

  try {
    await acceptOfferAsCurrentUser(identity!, { rideRequestId: request.id, offerId: offer.id, organizationScopeId: organizationId });
  } catch (error) {
    // The database refuses the ride when the offering driver is no longer cleared.
    if (error instanceof Error && error.message === "Driver is not eligible for this organization") throw offeringDriverCannotDrive();
    // Two taps at once: the library locks the request, so the second finds it closed. If the first
    // one accepted this same offer, that is the answer. There is still only one ride.
    if (!(error instanceof Error && error.message === "Ride request is no longer open")) throw error;
    if (await alreadyAccepted(identity!, organizationId!, request.id, offer.id)) return { dashboard: await rideOverview(identity!, organizationId!) };
    const now = await rideOverview(identity!, organizationId!);
    if (callersOffer(callersRow(now, "requests", request.id), offer.id).status !== "accepted") throw error;
    return { dashboard: now };
  }
  return { dashboard: await rideOverview(identity!, organizationId!) };
});
