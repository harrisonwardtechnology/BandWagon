import { v1 } from "@/lib/api-v1/handler";
import { badInput, V1Problem } from "@/lib/api-v1/policy";
import { deletionRequest } from "@/lib/api-v1/schemas";
import { requestAccountDeletion } from "@/lib/privacy";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Schedules the account for deletion, after the same grace period as on the website. */
export const POST = v1({ auth: "session", organization: false }, async ({ identity, body }) => {
  const input = deletionRequest.safeParse(body);
  if (!input.success) throw badInput();
  const { scheduled, request, blockers } = await requestAccountDeletion(identity!, input.data.confirmation);
  if (!scheduled) throw new V1Problem("not_allowed", blockers.map((blocker) => blocker.message).join(" "));
  return { request: { id: request.id, status: request.status, scheduledFor: request.scheduled_for, requestedAt: request.requested_at } };
});
