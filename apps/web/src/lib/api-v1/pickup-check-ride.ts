// The one guard in front of the v1 pickup check routes. Settles the community and
// who may act for the rider before the library is called.
import { rideNotFound } from "@/lib/api-v1/ride-errors";
import { callersRow } from "@/lib/api-v1/ride-guards";
import { rideOverview } from "@/lib/api-v1/rides-overview";
import type { SessionIdentity } from "@/lib/auth";
import { canActForChild } from "@/lib/child-access";
import { getDb } from "@/lib/db";

/**
 * A ride whose check this person may use and its first rider, or the not_found answer. The
 * ride has to be in their own overview for the header's community. A check vouches
 * for the ride's first rider, so anyone but the driver also has to be that rider,
 * or someone who may see that rider's ride details today. That leaves only people
 * who may already see the rider on this ride, so the rider's ID tells no one a new person.
 */
export async function callersPickupRide(identity: SessionIdentity, organizationId: string, id: string): Promise<{ rideId: string; riderPersonId: string }> {
  const ride = callersRow(await rideOverview(identity, organizationId), "rides", id);
  const found = await getDb()!.query(
    `select rr.passenger_person_id from rides r join ride_requests rr on rr.id=r.ride_request_id where r.id=$1 and r.organization_id=$2`,
    [ride.id, organizationId],
  );
  const riderPersonId = found.rows[0]?.passenger_person_id as string | undefined;
  if (!riderPersonId) throw rideNotFound();
  if (ride.role !== "driver" && !(await canActForChild(identity, riderPersonId, "view_ride_details", { organizationId })).allowed) throw rideNotFound();
  return { rideId: ride.id, riderPersonId };
}
