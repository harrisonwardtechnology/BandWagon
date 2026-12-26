import { badInput, parseUuid } from "@/lib/api-v1/policy";
import { rideNotFound } from "@/lib/api-v1/ride-errors";
import { rideRoute } from "@/lib/api-v1/ride-route";
import { trustedAdultStatusRequest } from "@/lib/api-v1/schemas";
import { listsAgain, managedHousehold, trustedAdults } from "@/lib/api-v1/trusted-adults";
import { setDelegateStatus } from "@/lib/household-delegates";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Pauses, resumes or removes a trusted adult, as the website does, and answers with the lists. */
export const POST = rideRoute({ auth: "session", organization: true, repeat: listsAgain }, async ({ identity, body, params }, wrote) => {
  const input = trustedAdultStatusRequest.safeParse(body);
  if (!input.success) throw badInput();
  const { status } = input.data;
  const theirs = async () => (await managedHousehold(identity!))?.delegates.find((entry) => entry.id === parseUuid(params.id));

  const adult = await theirs();
  if (!adult) throw rideNotFound();
  // The same status again changes nothing and alerts no one.
  if (adult.status !== status) {
    try {
      await setDelegateStatus(identity!, { delegateId: adult.id, status });
      await wrote();
    } catch (error) {
      // Two taps at once: the library locks the row, so the second finds the adult already removed.
      if (status !== "revoked" || (await theirs())?.status !== "revoked") throw error;
    }
  }
  return trustedAdults(identity!);
});
