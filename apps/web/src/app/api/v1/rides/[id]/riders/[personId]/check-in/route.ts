import { report, v1 } from "@/lib/api-v1/handler";
import { parseUuid } from "@/lib/api-v1/policy";
import { rideNotFound } from "@/lib/api-v1/ride-errors";
import { checkInFromLibrary, countCheckIn, drivesRide, notTheirRide } from "@/lib/api-v1/ride-pass";
import { checkOffRider } from "@/lib/ride-passes";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** The driver's Check Off, for a rider with no pass to scan. Takes no Idempotency-Key: a second one answers `already` and changes nothing. Only a ride the caller drives in the header's community goes to the library. */
export const POST = v1({ auth: "session", organization: true, body: "ignored" }, async ({ request, identity, organizationId, params }) => {
  await countCheckIn(identity!.userAccountId, (error) => report(error, request));
  const [rideId, personId] = [parseUuid(params.id), parseUuid(params.personId)];
  if (!rideId || !personId) throw rideNotFound();
  if (!(await drivesRide(identity!.personId, rideId, organizationId!))) return notTheirRide();
  return checkInFromLibrary(checkOffRider(identity!, rideId, personId, organizationId));
});
