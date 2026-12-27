import { parseUuid } from "@/lib/api-v1/policy";
import { rideNotFound } from "@/lib/api-v1/ride-errors";
import { passesToShow } from "@/lib/api-v1/ride-pass";
import { rideRoute } from "@/lib/api-v1/ride-route";
import { platformOrigin } from "@/lib/platform-hosts";
import { getRidePasses } from "@/lib/ride-passes";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** The passes this person may show for a ride. Its answer holds codes that check a rider in, so never put it in an error, a log or a report. */
export const GET = rideRoute({ auth: "session", organization: true }, async ({ identity, organizationId, params }) => {
  const rideId = parseUuid(params.id);
  if (!rideId) throw rideNotFound();
  return passesToShow(await getRidePasses(identity!, rideId, organizationId), platformOrigin());
});
