import { v1, type V1Context } from "@/lib/api-v1/handler";
import { badInput, parseUuid, problemFromError, V1Problem } from "@/lib/api-v1/policy";
import { codeVerifyRequest } from "@/lib/api-v1/schemas";
import { appClient, signedInAnswer } from "@/lib/api-v1/sign-in";
import { CodeRefused, requireSignInCounters, withRefusalFloor } from "@/lib/api-v1/sign-in-limits";
import { checkAppIntegrity } from "@/lib/app-integrity";
import { verifyOtp } from "@/lib/auth-service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * verifyOtp says why a code didn't work, and this never passes it on. Some
 * reasons (like "already used" after a failed delivery) only happen when the
 * address has an account.
 */
async function signIn({ request, body, rawBody }: V1Context) {
  const integrity = await checkAppIntegrity(request, rawBody);
  if (!integrity.ok) throw new V1Problem(integrity.code, integrity.message);
  requireSignInCounters();

  const input = codeVerifyRequest.safeParse(body);
  if (!input.success) {
    // A missing or unusable code or challenge reads the same as a wrong one.
    const onlyTheCode = input.error.issues.every((issue) => issue.path[0] === "challengeId" || issue.path[0] === "code");
    throw onlyTheCode ? new CodeRefused() : badInput();
  }
  const { code, device } = input.data;
  const challengeId = parseUuid(input.data.challengeId);
  if (!challengeId) throw new CodeRefused();

  const signedIn = await verifyOtp({
    challengeId,
    code,
    smsConsent: false,
    channel: "app",
    attestKeyId: integrity.attestKeyId,
    userAgent: request.headers.get("user-agent"),
    client: appClient(device),
  }).catch((error) => {
    throw problemFromError(error).unexpected ? error : new CodeRefused();
  });

  return signedInAnswer(signedIn, () => new CodeRefused());
}

/** Trades a sign-in code for an app session. This is the only time the token is sent. */
export const POST = v1({ auth: "none", organization: false }, (context) => withRefusalFloor(() => signIn(context)));
