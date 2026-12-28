import { driverRiders } from "@/lib/api-v1/ride-pass";
import { rideRoute } from "@/lib/api-v1/ride-route";
import { getDriverRoster } from "@/lib/ride-passes";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** The riders on this person's own rides that are happening now, as the driver, and who is in. */
export const GET = rideRoute({ auth: "session", organization: true }, async ({ identity, organizationId }) =>
  driverRiders(await getDriverRoster(identity!, organizationId)));
