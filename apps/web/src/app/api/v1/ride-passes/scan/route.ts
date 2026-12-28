import { report, v1 } from "@/lib/api-v1/handler";
import { badInput } from "@/lib/api-v1/policy";
import { checkInFromLibrary, countCheckIn } from "@/lib/api-v1/ride-pass";
import { rideScanRequest } from "@/lib/api-v1/schemas";
import { scanRideCode } from "@/lib/ride-passes";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Checks in the rider whose pass or badge the driver scanned. Takes no Idempotency-Key: a second scan answers `already` and changes nothing. A driver may scan for any ride they drive, whichever of their communities the header names, so the library gets no community. */
export const POST = v1({ auth: "session", organization: true }, async ({ request, identity, body }) => {
  await countCheckIn(identity!.userAccountId, (error) => report(error, request));
  const input = rideScanRequest.safeParse(body);
  if (!input.success) throw badInput();
  return checkInFromLibrary(scanRideCode(identity!, input.data.code));
});
