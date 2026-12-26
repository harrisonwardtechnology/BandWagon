import { isEntryChanged, isNoLongerWaiting, rideNotFound } from "@/lib/api-v1/ride-errors";
import { callersRow } from "@/lib/api-v1/ride-guards";
import { rideRoute } from "@/lib/api-v1/ride-route";
import { overviewAgain, rideOverview } from "@/lib/api-v1/rides-overview";
import { alreadyAnswered } from "@/lib/api-v1/waitlist-answers";
import { leaveWaitlistAsCurrentUser } from "@/lib/product";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Gives up a place in line, as the website does, and answers with the overview. */
export const DELETE = rideRoute({ auth: "session", organization: true, repeat: overviewAgain }, async ({ identity, organizationId, params }, wrote) => {
  const mine = await rideOverview(identity!, organizationId!);
  const entry = callersRow(mine, "waitlists", params.id);
  const leftAlready = () => alreadyAnswered(entry.id, "left", organizationId!, identity!.personId);

  if (entry.status === "waiting" || entry.status === "offered") {
    try {
      await leaveWaitlistAsCurrentUser(identity!, { entryId: entry.id, organizationScopeId: organizationId });
      await wrote();
    } catch (error) {
      if (!isEntryChanged(error)) throw error;
      // It moved on after `mine` was read. Unless a second tap of theirs ended it: gone is
      // not_found, and a place that only changed is still theirs, so say to try again.
      if (!(await leftAlready())) throw isNoLongerWaiting(error) ? rideNotFound() : error;
    }
  } else if (!(await leftAlready())) {
    throw rideNotFound();
  }
  return { dashboard: await rideOverview(identity!, organizationId!) };
});
