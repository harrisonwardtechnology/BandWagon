import { v1 } from "@/lib/api-v1/handler";
import { badInput, V1Problem } from "@/lib/api-v1/policy";
import { codeRequest } from "@/lib/api-v1/schemas";
import { requireSignInCounters } from "@/lib/api-v1/sign-in-limits";
import { checkAppIntegrity } from "@/lib/app-integrity";
import { requestOtp } from "@/lib/auth-service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Sends a sign-in code. The answer is the same whether or not the address has an account. */
export const POST = v1({ auth: "none", organization: false }, async ({ request, body, rawBody }) => {
  const integrity = await checkAppIntegrity(request, rawBody);
  if (!integrity.ok) throw new V1Problem(integrity.code, integrity.message);
  requireSignInCounters();

  const input = codeRequest.safeParse(body);
  if (!input.success) throw badInput();
  const result = await requestOtp({
    identifier: input.data.identifier,
    signupIntent: false,
    channel: "app",
    attestKeyId: integrity.attestKeyId,
    deliverInBackground: true,
  });
  // Only sign-up can be turned down here, and the app doesn't offer it.
  if (!result.ok) throw new V1Problem("bad_request", result.message);
  return { challengeId: result.challengeId };
});
