// The one guard in front of the v1 pickup check routes. The library takes no
// community and honors whoever asked for a ride, even after they've lost the
// rider, so both are settled here before it's called.
import { rideNotFound } from "@/lib/api-v1/ride-errors";
import { callersRow } from "@/lib/api-v1/ride-guards";
import { rideOverview } from "@/lib/api-v1/rides-overview";
import type { SessionIdentity } from "@/lib/auth";
import { canActForChild } from "@/lib/child-access";
import { getDb } from "@/lib/db";

/**
 * The ID of a ride whose check this person may use, or the not_found answer. The
 * ride has to be in their own overview for the header's community. A check vouches
 * for the ride's first rider, so anyone but the driver also has to be that rider,
 * or someone who may see that rider's ride details today.
 */
export async function callersPickupRide(identity: SessionIdentity, organizationId: string, id: string): Promise<string> {
  const ride = callersRow(await rideOverview(identity, organizationId), "rides", id);
  if (ride.role === "driver") return ride.id;
  const found = await getDb()!.query(
    `select rr.passenger_person_id from rides r join ride_requests rr on rr.id=r.ride_request_id where r.id=$1 and r.organization_id=$2`,
    [ride.id, organizationId],
  );
  const firstRider = found.rows[0]?.passenger_person_id as string | undefined;
  if (!firstRider || !(await canActForChild(identity, firstRider, "view_ride_details", { organizationId })).allowed) throw rideNotFound();
  return ride.id;
}
