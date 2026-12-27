import { report, type V1Context } from "@/lib/api-v1/handler";
import { hasConfirmed, openCheckId, pickupCheckAnswer } from "@/lib/api-v1/pickup-check";
import { noPickupCheck } from "@/lib/api-v1/ride-errors";
import { callersRow } from "@/lib/api-v1/ride-guards";
import { rideRoute } from "@/lib/api-v1/ride-route";
import { rideOverview } from "@/lib/api-v1/rides-overview";
import { confirmPickupHandshake, getRidePickupHandshake } from "@/lib/pickup-handshake";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** The caller's ride and its newest check. The ride has to be in their own overview for the header's community. */
async function callersCheck({ identity, organizationId, params }: V1Context) {
  const rideId = callersRow(await rideOverview(identity!, organizationId!), "rides", params.id).id;
  return { rideId, found: await getRidePickupHandshake(identity!, rideId) };
}

/** The check and the overview, both read now, because a verified check can move the ride to Picked Up. */
async function answer({ identity, organizationId, request }: V1Context, rideId: string) {
  const found = await getRidePickupHandshake(identity!, rideId);
  return {
    pickupCheck: await pickupCheckAnswer(found, (error) => report(error, request)),
    dashboard: await rideOverview(identity!, organizationId!),
  };
}

async function readAgain(ctx: V1Context) {
  return answer(ctx, (await callersCheck(ctx)).rideId);
}

/** Confirms the caller's side of the ride's open check. No ID of a check is ever taken from the caller. */
export const POST = rideRoute({ auth: "session", organization: true, repeat: { again: readAgain } }, async (ctx, wrote) => {
  const { rideId, found } = await callersCheck(ctx);
  const open = openCheckId(found);
  // Both sides have confirmed a verified check, so a late second tap is answered and writes nothing.
  if (!open && found.handshake?.status !== "verified") throw noPickupCheck();
  if (open && !hasConfirmed(found)) {
    await confirmPickupHandshake(ctx.identity!, open);
    await wrote();
  }
  return answer(ctx, rideId);
});
