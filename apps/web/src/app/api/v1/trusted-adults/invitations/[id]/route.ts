import { parseUuid } from "@/lib/api-v1/policy";
import { rideNotFound } from "@/lib/api-v1/ride-errors";
import { rideRoute } from "@/lib/api-v1/ride-route";
import { listsAgain, managedHousehold, trustedAdults } from "@/lib/api-v1/trusted-adults";
import { cancelDelegateInvitation } from "@/lib/household-delegates";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Cancels an invitation, as the website does, and answers with the lists. An accepted one isn't found. */
export const DELETE = rideRoute({ auth: "session", organization: true, repeat: listsAgain }, async ({ identity, params }, wrote) => {
  const theirs = async () => (await managedHousehold(identity!))?.invitations.find((entry) => entry.id === parseUuid(params.id));

  const invitation = await theirs();
  if (!invitation) throw rideNotFound();
  if (invitation.state !== "revoked") {
    try {
      await cancelDelegateInvitation(identity!, invitation.id);
      await wrote();
    } catch (error) {
      // Two taps at once: the second finds it already cancelled.
      if ((await theirs())?.state !== "revoked") throw error;
    }
  }
  return trustedAdults(identity!);
});
