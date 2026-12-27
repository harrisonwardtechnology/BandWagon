import { parseUuid } from "@/lib/api-v1/policy";
import { rideNotFound } from "@/lib/api-v1/ride-errors";
import { passesStatus } from "@/lib/api-v1/ride-pass";
import { rideRoute } from "@/lib/api-v1/ride-route";
import { getRidePassesStatus } from "@/lib/ride-passes";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Who is in, for the riders whose passes this person may show. An app reads it again and again while a pass is on screen, so it makes no code or picture. */
export const GET = rideRoute({ auth: "session", organization: true }, async ({ identity, organizationId, params }) => {
  const rideId = parseUuid(params.id);
  if (!rideId) throw rideNotFound();
  return passesStatus(await getRidePassesStatus(identity!, rideId, organizationId));
});
