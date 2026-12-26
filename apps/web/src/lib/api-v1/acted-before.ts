// Whether a person already did something, for a route to answer a second tap when what
// they acted on has left their overview. Each one also checks that they may still act
// for the rider, so someone who has lost a child gets nothing by repeating themself.
import type { SessionIdentity } from "@/lib/auth";
import { parseUuid } from "@/lib/api-v1/policy";
import { canActForChild } from "@/lib/child-access";
import { getDb } from "@/lib/db";

/** Whether this person already gave this answer on this request. */
export async function alreadyDecided(identity: SessionIdentity, organizationId: string, requestId: string, approve: boolean) {
  const result = await getDb()!.query(
    `select passenger_person_id from ride_requests where id=$1 and organization_id=$2 and approved_by_person_id=$3 and guardian_approval_status=$4`,
    [parseUuid(requestId), organizationId, identity.personId, approve ? "approved" : "denied"],
  );
  return result.rows.length > 0 && (await canActForChild(identity, result.rows[0].passenger_person_id, "approve_rides", { organizationId })).allowed;
}

/** Whether this person already accepted this offer and it still stands. */
export async function alreadyAccepted(identity: SessionIdentity, organizationId: string, requestId: string, offerId: string) {
  const result = await getDb()!.query(
    `select rr.passenger_person_id from ride_requests rr join ride_offers ro on ro.ride_request_id=rr.id
      where rr.id=$1 and rr.organization_id=$2 and ro.id=$3 and ro.status='accepted'
        and exists(select 1 from ride_status_events e where e.ride_request_id=rr.id and e.event_type='ride_matched' and e.actor_person_id=$4 and e.metadata->>'offerId'=ro.id::text)`,
    [parseUuid(requestId), organizationId, parseUuid(offerId), identity.personId],
  );
  return result.rows.length > 0 && (await canActForChild(identity, result.rows[0].passenger_person_id, "request_rides", { organizationId })).allowed;
}

/** Whether this person already cancelled this ride, as its driver or for its first rider. */
export async function alreadyCancelled(identity: SessionIdentity, organizationId: string, rideId: string) {
  const result = await getDb()!.query(
    `select r.driver_person_id,rr.passenger_person_id from rides r join ride_requests rr on rr.id=r.ride_request_id
      where r.id=$1 and r.organization_id=$2 and r.status='cancelled'
        and exists(select 1 from ride_status_events e where e.ride_id=r.id and e.to_status='cancelled' and e.actor_person_id=$3)`,
    [parseUuid(rideId), organizationId, identity.personId],
  );
  const [ride] = result.rows;
  return Boolean(ride) && (ride.driver_person_id === identity.personId || (await canActForChild(identity, ride.passenger_person_id, "request_rides", { organizationId })).allowed);
}
