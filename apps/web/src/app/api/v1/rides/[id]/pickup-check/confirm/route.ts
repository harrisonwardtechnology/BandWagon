import { report, type V1Context } from "@/lib/api-v1/handler";
import { hasConfirmed, openCheckId, pickupCheckAnswer } from "@/lib/api-v1/pickup-check";
import { callersPickupRide } from "@/lib/api-v1/pickup-check-ride";
import { badInput } from "@/lib/api-v1/policy";
import { noPickupCheck, pickupCheckChanged } from "@/lib/api-v1/ride-errors";
import { rideRoute } from "@/lib/api-v1/ride-route";
import { rideOverview } from "@/lib/api-v1/rides-overview";
import { pickupCheckConfirmRequest } from "@/lib/api-v1/schemas";
import { confirmPickupHandshake, getRidePickupHandshake } from "@/lib/pickup-handshake";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** The caller's ride and its newest check. */
async function callersCheck({ identity, organizationId, params }: V1Context) {
  const ride = await callersPickupRide(identity!, organizationId!, params.id);
  return { ride, found: await getRidePickupHandshake(identity!, ride.rideId) };
}

/** The check and the overview, both read now, because a verified check can move the ride to Picked Up. */
async function answer({ identity, organizationId, request }: V1Context, { rideId, riderPersonId }: Awaited<ReturnType<typeof callersPickupRide>>) {
  const found = await getRidePickupHandshake(identity!, rideId);
  return {
    pickupCheck: await pickupCheckAnswer(found, riderPersonId, (error) => report(error, request)),
    dashboard: await rideOverview(identity!, organizationId!),
  };
}

async function readAgain(ctx: V1Context) {
  return answer(ctx, (await callersCheck(ctx)).ride);
}

/**
 * Confirms the caller's side of the ride's open check, when it's the one they were
 * looking at. The ride picks the check: the ID that was sent is only compared with it.
 */
export const POST = rideRoute({ auth: "session", organization: true, repeat: { again: readAgain } }, async (ctx, wrote) => {
  const input = pickupCheckConfirmRequest.safeParse(ctx.body);
  if (!input.success) throw badInput();

  const { ride, found } = await callersCheck(ctx);
  if (found.handshake && found.handshake.id !== input.data.checkId.toLowerCase()) throw pickupCheckChanged();
  const open = openCheckId(found);
  // Both sides have confirmed a verified check, so a late second tap is answered and writes nothing.
  if (!open && found.handshake?.status !== "verified") throw noPickupCheck();
  if (open && !hasConfirmed(found)) {
    await confirmPickupHandshake(ctx.identity!, open);
    await wrote();
  }
  return answer(ctx, ride);
});
