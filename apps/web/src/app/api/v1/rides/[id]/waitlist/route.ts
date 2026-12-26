import { badInput } from "@/lib/api-v1/policy";
import { isAlreadyWaiting } from "@/lib/api-v1/ride-errors";
import { callersRow, ownRider } from "@/lib/api-v1/ride-guards";
import { rideRoute } from "@/lib/api-v1/ride-route";
import { overviewAgain, rideOverview } from "@/lib/api-v1/rides-overview";
import { waitlistJoinRequest } from "@/lib/api-v1/schemas";
import { joinWaitlistAsCurrentUser } from "@/lib/product";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Puts a rider in line for a full carpool, as the website does, and answers with the overview. */
export const POST = rideRoute({ auth: "session", organization: true, repeat: overviewAgain }, async ({ identity, organizationId, body, params }, wrote) => {
  const input = waitlistJoinRequest.safeParse(body);
  if (!input.success) throw badInput();

  const mine = await rideOverview(identity!, organizationId!);
  const { rideId } = callersRow(mine, "carpools", params.id);
  const rider = ownRider(mine, input.data.passengerPersonId);
  const inLine = mine.waitlists.some((entry) => entry.rideId === rideId && entry.passengerPersonId === rider.id && (entry.status === "waiting" || entry.status === "offered"));
  if (!inLine) {
    try {
      await joinWaitlistAsCurrentUser(identity!, { rideId, passengerPersonId: rider.id, organizationScopeId: organizationId });
      await wrote();
    } catch (error) {
      // Two taps at once: the library locks the ride, so the second finds the first one's entry.
      if (!isAlreadyWaiting(error)) throw error;
    }
  }
  // Read again either way: the first tap may have finished while `mine` was being read.
  return { dashboard: await rideOverview(identity!, organizationId!) };
});
