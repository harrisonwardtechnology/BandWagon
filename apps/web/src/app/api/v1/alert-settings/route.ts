import { apnsMode } from "@/lib/apns";
import { alertSettings, fromLibrary, preferenceChanges, type SavedAlertSettings } from "@/lib/api-v1/alert-settings";
import { listDevices } from "@/lib/api-v1/devices";
import { report, v1 } from "@/lib/api-v1/handler";
import { badInput } from "@/lib/api-v1/policy";
import { createAccountLimit } from "@/lib/api-v1/rate-limit";
import { alertSettingsRequest } from "@/lib/api-v1/schemas";
import type { SessionIdentity } from "@/lib/auth";
import { TooManyRequestsError } from "@/lib/auth-policy";
import { getNotificationPreferences, updateNotificationPreferences } from "@/lib/notification-preferences";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const CHANGES_PER_MINUTE = 30;
const takeChangeToken = createAccountLimit();

async function answer(identity: SessionIdentity, work: Promise<SavedAlertSettings>) {
  const [saved, phones] = await Promise.all([fromLibrary(work), listDevices(identity)]);
  // The same answer the list of phones gives for this one.
  const alertsOn = phones.find((phone) => phone.current)?.alertsOn ?? false;
  return alertSettings(saved, { alertsOn, serverReady: apnsMode() === "on" });
}

export const GET = v1({ auth: "session", organization: true }, async ({ identity, organizationId }) =>
  answer(identity!, getNotificationPreferences(identity!, organizationId)));

/** Takes no Idempotency-Key: setting a switch twice changes nothing. */
export const PUT = v1({ auth: "session", organization: true }, async ({ request, identity, organizationId, body }) => {
  const { allowed, retryAfterSeconds } = await takeChangeToken(`alert-settings:${identity!.userAccountId}`, CHANGES_PER_MINUTE, 60, (error) => report(error, request));
  if (!allowed) throw new TooManyRequestsError("You're going a little fast. Wait a moment and try again.", retryAfterSeconds);
  const input = alertSettingsRequest.safeParse(body);
  if (!input.success) throw badInput();
  return answer(identity!, updateNotificationPreferences(identity!, { organizationId, ...preferenceChanges(input.data) }));
});
