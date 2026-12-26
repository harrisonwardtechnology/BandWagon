import { parseUuid } from "@/lib/api-v1/policy";
import { rideNotFound } from "@/lib/api-v1/ride-errors";
import { rideRoute } from "@/lib/api-v1/ride-route";
import { listsAgain, trustedAdults } from "@/lib/api-v1/trusted-adults";
import { getDb } from "@/lib/db";
import { leaveDelegation } from "@/lib/household-delegates";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Whether this person already left. Being removed by the family isn't that. */
async function alreadyLeft(id: string | null, personId: string) {
  const result = await getDb()!.query(
    `select 1 from household_delegates where id=$1 and delegate_person_id=$2 and status='revoked' and revoked_by_person_id=$2`,
    [id, personId],
  );
  return result.rows.length > 0;
}

/** Stops helping a family, as the website's button does, and answers with the lists. */
export const POST = rideRoute({ auth: "session", organization: true, body: "ignored", repeat: listsAgain }, async ({ identity, params }, wrote) => {
  const id = parseUuid(params.id);
  const family = (await trustedAdults(identity!)).familiesHelped.find((entry) => entry.id === id);
  if (family) {
    try {
      await leaveDelegation(identity!, family.id);
      await wrote();
    } catch (error) {
      // Two taps at once: the second finds it already ended.
      if (!(await alreadyLeft(id, identity!.personId))) throw error;
    }
  } else if (!(await alreadyLeft(id, identity!.personId))) {
    throw rideNotFound();
  }
  return trustedAdults(identity!);
});
