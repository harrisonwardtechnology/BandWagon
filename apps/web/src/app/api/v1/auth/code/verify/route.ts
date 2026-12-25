import { sessionFor } from "@/lib/api-v1/communities";
import { v1 } from "@/lib/api-v1/handler";
import { badInput, parseUuid, problemFromError, V1Problem } from "@/lib/api-v1/policy";
import { codeVerifyRequest } from "@/lib/api-v1/schemas";
import { checkAppIntegrity } from "@/lib/app-integrity";
import { identityForSessionToken } from "@/lib/auth";
import { revokeSessionByToken, verifyOtp } from "@/lib/auth-service";
import { cleanAppVersion, cleanDeviceLabel } from "@/lib/session-client-policy";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * One answer for every code that doesn't work. verifyOtp says why, and some of
 * its reasons (like "already used" after a failed delivery) only happen when
 * the address has an account.
 */
const codeRefused = () => new V1Problem("bad_request", "That code didn't work. Check it, or ask for a new one.");

/** Trades a sign-in code for an app session. This is the only time the token is sent. */
export const POST = v1({ auth: "none", organization: false }, async ({ request, body, rawBody }) => {
  const integrity = await checkAppIntegrity(request, rawBody);
  if (!integrity.ok) throw new V1Problem(integrity.code, integrity.message);

  const input = codeVerifyRequest.safeParse(body);
  if (!input.success) {
    // A missing or unusable code or challenge reads the same as a wrong one.
    const onlyTheCode = input.error.issues.every((issue) => issue.path[0] === "challengeId" || issue.path[0] === "code");
    throw onlyTheCode ? codeRefused() : badInput();
  }
  const { code, device } = input.data;
  const challengeId = parseUuid(input.data.challengeId);
  if (!challengeId) throw codeRefused();

  const signedIn = await verifyOtp({
    challengeId,
    code,
    smsConsent: false,
    userAgent: request.headers.get("user-agent"),
    client: { kind: "ios", deviceLabel: cleanDeviceLabel(device?.label), appVersion: cleanAppVersion(device?.appVersion) },
  }).catch((error) => {
    throw problemFromError(error).unexpected ? error : codeRefused();
  });

  const identity = await identityForSessionToken(signedIn.token, ["ios"]);
  if (!identity) {
    // The account stopped being able to sign in after the code was sent, like a student whose guardian ended consent.
    await revokeSessionByToken(signedIn.token, ["ios"]);
    throw codeRefused();
  }
  return { token: signedIn.token, expiresAt: new Date(signedIn.expiresAt).toISOString(), session: await sessionFor(identity) };
});
