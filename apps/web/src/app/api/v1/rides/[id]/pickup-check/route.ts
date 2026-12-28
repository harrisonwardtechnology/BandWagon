import { report, type V1Context } from "@/lib/api-v1/handler";
import { isSecondStart, openCheckId, pickupCheckAnswer } from "@/lib/api-v1/pickup-check";
import { callersPickupRide } from "@/lib/api-v1/pickup-check-ride";
import { rideRoute } from "@/lib/api-v1/ride-route";
import type { SessionIdentity } from "@/lib/auth";
import { getRidePickupHandshake, startPickupHandshake } from "@/lib/pickup-handshake";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ride = Awaited<ReturnType<typeof callersPickupRide>>;

const answer = async (identity: SessionIdentity, { rideId, riderPersonId }: Ride, request: Request) =>
  ({ pickupCheck: await pickupCheckAnswer(await getRidePickupHandshake(identity, rideId), riderPersonId, (error) => report(error, request)) });

async function readAgain({ identity, organizationId, params, request }: V1Context) {
  return answer(identity!, await callersPickupRide(identity!, organizationId!, params.id), request);
}

/** The ride's newest pickup check, and whether it needs one. */
export const GET = rideRoute({ auth: "session", organization: true }, readAgain);

/**
 * Starts a pickup check, or answers the one already open or verified. The token and code the
 * library makes for the website are dropped here: never send, keep or log them.
 */
export const POST = rideRoute({ auth: "session", organization: true, repeat: { again: readAgain } }, async ({ identity, organizationId, params, request }, wrote) => {
  const ride = await callersPickupRide(identity!, organizationId!, params.id);
  const { rideId } = ride;
  // A new check would take a verified one's place with nothing confirmed.
  if ((await getRidePickupHandshake(identity!, rideId)).handshake?.status === "verified") return answer(identity!, ride, request);
  try {
    await startPickupHandshake(identity!, rideId);
    await wrote();
  } catch (error) {
    // Two starts at once: the second is answered with the first one's check.
    if (!isSecondStart(error) || !openCheckId(await getRidePickupHandshake(identity!, rideId))) throw error;
  }
  return answer(identity!, ride, request);
});
