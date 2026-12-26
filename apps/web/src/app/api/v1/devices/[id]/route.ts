import { revokeDevice } from "@/lib/api-v1/devices";
import { v1 } from "@/lib/api-v1/handler";
import { V1Problem } from "@/lib/api-v1/policy";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Removes one phone and signs it out. It can be the phone that's asking. */
export const DELETE = v1({ auth: "session", organization: false }, async ({ identity, params }) => {
  // One answer for someone else's, made up and malformed, so it never says which.
  if (!(await revokeDevice(identity!, params.id))) throw new V1Problem("not_found", "We couldn't find that device.");
  return { ok: true };
});
