import { badInput } from "@/lib/api-v1/policy";
import { callersRow, riderToAskFor } from "@/lib/api-v1/ride-guards";
import { rideRoute } from "@/lib/api-v1/ride-route";
import { overviewAgain, rideOverview } from "@/lib/api-v1/rides-overview";
import { rideRequestRequest } from "@/lib/api-v1/schemas";
import { createUserRideRequest } from "@/lib/product";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Asks for a ride as the website does, and answers with the overview. Addresses and notes go in and don't come back. */
export const POST = rideRoute({ auth: "session", organization: true, repeat: overviewAgain }, async ({ identity, organizationId, body }, wrote) => {
  const input = rideRequestRequest.safeParse(body);
  if (!input.success) throw badInput();

  const mine = await rideOverview(identity!, organizationId!);
  const passenger = riderToAskFor(mine, input.data.passengerPersonId);
  const { seatsNeeded = 1, dropoffNote, dropoffAddress } = input.data;
  // The website's form for a trusted adult asks for one seat and has no drop-off fields.
  if (passenger.actingFor && (seatsNeeded !== 1 || dropoffNote || dropoffAddress)) throw badInput();
  const eventId = input.data.eventId ? callersRow(mine, "events", input.data.eventId).id : null;

  await createUserRideRequest(identity!, {
    ...input.data,
    eventId,
    passengerPersonId: passenger.id,
    organizationId: organizationId!,
    organizationScopeId: organizationId,
  });
  await wrote();
  return { dashboard: await rideOverview(identity!, organizationId!) };
});
