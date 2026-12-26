import { v1 } from "@/lib/api-v1/handler";
import { parseUuid, problemFromError, V1Problem } from "@/lib/api-v1/policy";
import { cancelAccountDeletion } from "@/lib/privacy";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** One answer for someone else's, made up, malformed and already finished, so it never says which. */
const noSuchRequest = () => new V1Problem("not_found", "We couldn't find a deletion request to cancel.");

/** Cancels a scheduled deletion. */
export const DELETE = v1({ auth: "session", organization: false }, async ({ identity, params }) => {
  const requestId = parseUuid(params.id);
  if (!requestId) throw noSuchRequest();
  await cancelAccountDeletion(identity!, requestId).catch((error) => {
    // Its one message for people is that there's nothing to cancel. Anything else failed on our side.
    throw problemFromError(error).unexpected ? error : noSuchRequest();
  });
  return { ok: true };
});
