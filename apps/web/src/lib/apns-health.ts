import { apnsProblems, type ApnsEnv } from "./apns.ts";
import { parseNotificationDelivery } from "./job-policy.ts";

/**
 * Apple push as one line of Platform Health: which settings are wrong, by name and
 * never by value. Null while APNS_MODE isn't set. Only /api/admin/health may show
 * it. Don't add it to getPlatformHealth, which /api/health/deep shows to anyone.
 */
export function applePushHealth(env: ApnsEnv = process.env) {
  const mode = env.APNS_MODE?.trim();
  if (!mode) return null;
  const base = { key: "apple_push", label: "Apple Push (iPhone Alerts)", type: "service", troubleshoot: "/admin/health" };
  if (mode.toLowerCase() === "off") return { ...base, configured: false, status: "healthy", detail: "Apple push is intentionally off" };

  const problems = apnsProblems(env);
  const warnings = parseNotificationDelivery(env.NOTIFICATION_DELIVERY) === "queue" ? [] : ["NOTIFICATION_DELIVERY is not queue, so a ride action can wait on Apple."];
  return {
    ...base,
    configured: !problems.length,
    status: problems.length ? "failed" : warnings.length ? "degraded" : "healthy",
    detail: [problems.length ? "Nothing is sent to iPhones." : "Settings are in place.", ...problems, ...warnings].join(" "),
  };
}
