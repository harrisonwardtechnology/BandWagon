import { badInput } from "@/lib/api-v1/policy";
import { isEntryChanged } from "@/lib/api-v1/ride-errors";
import { callersRow } from "@/lib/api-v1/ride-guards";
import { rideRoute } from "@/lib/api-v1/ride-route";
import { overviewAgain, rideOverview } from "@/lib/api-v1/rides-overview";
import { standbyAnswerRequest } from "@/lib/api-v1/schemas";
import { alreadyAnswered } from "@/lib/api-v1/waitlist-answers";
import { respondToStandbyOfferAsCurrentUser } from "@/lib/product";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Takes or passes on a seat that opened, as the website does, and answers with the overview. */
export const POST = rideRoute({ auth: "session", organization: true, repeat: overviewAgain }, async ({ identity, organizationId, body, params }, wrote) => {
  const input = standbyAnswerRequest.safeParse(body);
  if (!input.success) throw badInput();
  const { accept } = input.data;
  const answer = accept ? "accepted" : "declined";

  const mine = await rideOverview(identity!, organizationId!);
  const entry = callersRow(mine, "waitlists", params.id);
  const answeredAlready = () => alreadyAnswered(entry.id, answer, organizationId!, identity!.personId);

  // The same answer again changes nothing. Any other answer to an offer that's over is the library's to refuse.
  if (!(entry.status === answer && (await answeredAlready()))) {
    try {
      await respondToStandbyOfferAsCurrentUser(identity!, { entryId: entry.id, accept, organizationScopeId: organizationId });
      await wrote();
    } catch (error) {
      // Two taps at once: the second finds the offer already answered.
      if (!isEntryChanged(error) || !(await answeredAlready())) throw error;
    }
  }
  return { dashboard: await rideOverview(identity!, organizationId!) };
});
