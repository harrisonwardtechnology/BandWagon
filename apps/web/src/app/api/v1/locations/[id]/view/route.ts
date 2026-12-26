import { report } from "@/lib/api-v1/handler";
import { badInput } from "@/lib/api-v1/policy";
import { createAccountLimit } from "@/lib/api-v1/rate-limit";
import { addressNotShared } from "@/lib/api-v1/ride-errors";
import { callersLocation } from "@/lib/api-v1/ride-guards";
import { rideRoute } from "@/lib/api-v1/ride-route";
import { rideOverview } from "@/lib/api-v1/rides-overview";
import { locationViewRequest } from "@/lib/api-v1/schemas";
import { TooManyRequestsError } from "@/lib/auth-policy";
import { viewRideLocation } from "@/lib/product";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const VIEWS_PER_HOUR = 30;
const takeViewToken = createAccountLimit();

/**
 * The one ride route that answers with an exact address. The library decides who sees
 * it and records each view, granted or not. Never put the answer in an error, a
 * log or a report.
 */
export const POST = rideRoute({ auth: "session", organization: true }, async ({ request, identity, organizationId, body, params }) => {
  const input = locationViewRequest.safeParse(body);
  if (!input.success) throw badInput();
  const { allowed, retryAfterSeconds } = await takeViewToken(`location-view:${identity!.userAccountId}`, VIEWS_PER_HOUR, 60 * 60, (error) => report(error, request));
  if (!allowed) throw new TooManyRequestsError("You've looked at a lot of addresses. Wait a while and try again.", retryAfterSeconds);

  const place = callersLocation(await rideOverview(identity!, organizationId!), params.id, input.data.rideId);
  const seen = await viewRideLocation(identity!, { ...place, organizationScopeId: organizationId });
  if (!("address" in seen)) throw addressNotShared();
  return {
    location: {
      label: seen.label,
      address: seen.address,
      ...(seen.latitude === null ? {} : { latitude: seen.latitude }),
      ...(seen.longitude === null ? {} : { longitude: seen.longitude }),
    },
  };
});
