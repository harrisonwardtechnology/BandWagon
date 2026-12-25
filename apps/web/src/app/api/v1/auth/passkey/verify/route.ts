import { v1 } from "@/lib/api-v1/handler";
import { badInput, passkeyRefused, V1Problem } from "@/lib/api-v1/policy";
import { passkeyVerifyRequest } from "@/lib/api-v1/schemas";
import { appClient, signedInAnswer } from "@/lib/api-v1/sign-in";
import { requireSignInCounters } from "@/lib/api-v1/sign-in-limits";
import { checkAppIntegrity } from "@/lib/app-integrity";
import { finishPasskeySignInForApp } from "@/lib/passkeys";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Trades a passkey's answer for an app session. This is the only time the token is sent. */
export const POST = v1({ auth: "none", organization: false }, async ({ request, body, rawBody }) => {
  const integrity = await checkAppIntegrity(request, rawBody);
  if (!integrity.ok) throw new V1Problem(integrity.code, integrity.message);
  requireSignInCounters();

  const input = passkeyVerifyRequest.safeParse(body);
  if (!input.success) {
    // A missing or unusable flow ID or response reads the same as a passkey that didn't work.
    const onlyThePasskey = input.error.issues.every((issue) => issue.path[0] === "flowId" || issue.path[0] === "response");
    throw onlyThePasskey ? passkeyRefused() : badInput();
  }
  const { flowId, response, device } = input.data;
  const signedIn = await finishPasskeySignInForApp({ flowId, response, client: appClient(device), userAgent: request.headers.get("user-agent") });
  return signedInAnswer(signedIn, passkeyRefused);
});
