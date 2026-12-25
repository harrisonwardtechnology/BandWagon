import { v1 } from "@/lib/api-v1/handler";
import { privacyStatus } from "@/lib/privacy";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * The account's export and deletion requests, and what stands in the way of
 * deleting it. A request's stored error text stays on the server.
 */
export const GET = v1({ auth: "session", organization: false }, async ({ identity }) => {
  const { requests, deletionBlockers } = await privacyStatus(identity!);
  return {
    requests: requests.map((row) => ({
      id: row.id,
      type: row.request_type,
      status: row.status,
      scheduledFor: row.scheduled_for,
      requestedAt: row.requested_at,
      completedAt: row.completed_at,
      cancelledAt: row.cancelled_at,
    })),
    deletionBlockers,
  };
});
