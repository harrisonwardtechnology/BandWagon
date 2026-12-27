import { report, type V1Context } from "@/lib/api-v1/handler";
import { isSecondStart, openCheckId, pickupCheckAnswer } from "@/lib/api-v1/pickup-check";
import { callersRow } from "@/lib/api-v1/ride-guards";
import { rideRoute } from "@/lib/api-v1/ride-route";
import { rideOverview } from "@/lib/api-v1/rides-overview";
import type { SessionIdentity } from "@/lib/auth";
import { getRidePickupHandshake, startPickupHandshake } from "@/lib/pickup-handshake";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** The ride has to be in the caller's own overview. The library takes no community, so this is what honors the header. */
const callersRide = async (identity: SessionIdentity, organizationId: string, id: string) =>
  callersRow(await rideOverview(identity, organizationId), "rides", id).id;

const answer = async (identity: SessionIdentity, rideId: string, request: Request) =>
  ({ pickupCheck: await pickupCheckAnswer(await getRidePickupHandshake(identity, rideId), (error) => report(error, request)) });

async function readAgain({ identity, organizationId, params, request }: V1Context) {
  return answer(identity!, await callersRide(identity!, organizationId!, params.id), request);
}

/** The ride's newest pickup check, and whether it needs one. */
export const GET = rideRoute({ auth: "session", organization: true }, readAgain);

/**
 * Starts a pickup check, or answers the one already open. The token and code the
 * library makes for the website are dropped here: never send, keep or log them.
 */
export const POST = rideRoute({ auth: "session", organization: true, repeat: { again: readAgain } }, async ({ identity, organizationId, params, request }, wrote) => {
  const rideId = await callersRide(identity!, organizationId!, params.id);
  try {
    await startPickupHandshake(identity!, rideId);
    await wrote();
  } catch (error) {
    // Two starts at once: the second is answered with the first one's check.
    if (!isSecondStart(error) || !openCheckId(await getRidePickupHandshake(identity!, rideId))) throw error;
  }
  return answer(identity!, rideId, request);
});
