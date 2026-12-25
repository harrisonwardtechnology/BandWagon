import { v1 } from "@/lib/api-v1/handler";
import { V1Problem } from "@/lib/api-v1/policy";
import { checkPasskeyLimit, requireSignInCounters } from "@/lib/api-v1/sign-in-limits";
import { checkAppIntegrity } from "@/lib/app-integrity";
import { TooManyRequestsError } from "@/lib/auth-policy";
import { startPasskeySignInForApp } from "@/lib/passkeys";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Starts a passkey sign-in. The answer is the same for everyone, because the phone picks the passkey. */
export const POST = v1({ auth: "none", organization: false }, async ({ request, rawBody }) => {
  const integrity = await checkAppIntegrity(request, rawBody);
  if (!integrity.ok) throw new V1Problem(integrity.code, integrity.message);
  requireSignInCounters();

  const limit = await checkPasskeyLimit(integrity.attestKeyId);
  if (!limit.allowed) throw new TooManyRequestsError("Too many passkey attempts. Try again later.", limit.retryAfterSeconds);
  return startPasskeySignInForApp();
});
