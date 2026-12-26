import { rideRoute } from "@/lib/api-v1/ride-route";
import { rideOverview } from "@/lib/api-v1/rides-overview";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** The family's rides in the community the header names, with only the fields the app shows. */
export const GET = rideRoute({ auth: "session", organization: true }, async ({ identity, organizationId }) => ({ dashboard: await rideOverview(identity!, organizationId!) }));
