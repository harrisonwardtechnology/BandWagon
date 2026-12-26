import { report, type V1Context } from "@/lib/api-v1/handler";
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
async function viewLocation({ request, identity, organizationId, body, params }: V1Context) {
  const input = locationViewRequest.safeParse(body);
  if (!input.success) throw badInput();
  const place = callersLocation(await rideOverview(identity!, organizationId!), params.id, input.data.rideId);
  // Counted after that check, so an ID that isn't the caller's to see uses up none of their views.
  const { allowed, retryAfterSeconds } = await takeViewToken(`location-view:${identity!.userAccountId}`, VIEWS_PER_HOUR, 60 * 60, (error) => report(error, request));
  if (!allowed) throw new TooManyRequestsError("You've looked at a lot of addresses. Wait a while and try again.", retryAfterSeconds);

  const seen = await viewRideLocation(identity!, { ...place, organizationScopeId: organizationId });
  if (!("address" in seen)) throw addressNotShared();
  // Only what the website's page shows. The library's answer has coordinates too.
  return { location: { label: seen.label, address: seen.address } };
}

/** A repeat is one more look at the address, so it's checked, counted and recorded like the first. */
export const POST = rideRoute({ auth: "session", organization: true, repeat: { again: viewLocation } }, viewLocation);
