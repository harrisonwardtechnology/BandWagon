import { getDb } from "@/lib/db";

/**
 * Whether this person's own earlier tap is what ended this place in line. The
 * library records who did it, so a second tap can be told apart from someone
 * else having ended it.
 */
export async function alreadyAnswered(entryId: string, answer: "left" | "accepted" | "declined", organizationId: string, personId: string) {
  const result = await getDb()!.query(
    `select 1 from audit_events where organization_id=$1 and actor_person_id=$2 and action=$3 and target_type='ride_waitlist_entry' and target_id=$4`,
    [organizationId, personId, `ride_waitlist.${answer}`, entryId],
  );
  return result.rows.length > 0;
}
