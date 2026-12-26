import crypto from "node:crypto";
import { apnsMode } from "@/lib/apns";
import { iphonesFor, sendToIphones, type SendAlert } from "@/lib/apns-delivery";
import { V1Problem } from "@/lib/api-v1/policy";
import type { SessionIdentity } from "@/lib/auth";

/**
 * Sends the pinned test alert to the phone that's asking, and to no other. The
 * person asked for it, so their push setting doesn't stop it, but the phone's own does.
 */
export async function sendTestAlert(identity: Pick<SessionIdentity, "sessionId" | "personId">, { send }: { send?: SendAlert } = {}): Promise<{ sent: true }> {
  const phones = await iphonesFor(identity.personId, identity.sessionId);
  if (!phones.length) throw new V1Problem("not_allowed", "Turn On Alerts on This iPhone First");
  if (apnsMode() === "off") throw new V1Problem("unavailable", "Alerts Are Not Turned On for This Server Yet");
  const alert = { type: "platform_test", callerBody: "", organizationId: null, urgency: "important" as const, correlationId: crypto.randomUUID() };
  const [outcome] = await sendToIphones(phones, identity.personId, alert, send);
  if (outcome.ok) return { sent: true };
  if (outcome.reason === "gone") throw new V1Problem("not_allowed", "This iPhone Needs to Turn Alerts On Again");
  throw new V1Problem("unavailable", "Apple Did Not Accept the Test Alert. Try Again in a Minute.");
}
