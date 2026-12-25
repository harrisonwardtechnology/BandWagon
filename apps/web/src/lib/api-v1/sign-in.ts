import { sessionFor } from "@/lib/api-v1/communities";
import type { V1Problem } from "@/lib/api-v1/policy";
import { identityForSessionToken } from "@/lib/auth";
import { revokeSessionByToken } from "@/lib/auth-service";
import { cleanAppVersion, cleanDeviceLabel, type AppClient } from "@/lib/session-client-policy";

/** The phone that's signing in, from the details it sent about itself. */
export const appClient = (device?: { label?: string | null; appVersion?: string | null }): AppClient =>
  ({ kind: "ios", deviceLabel: cleanDeviceLabel(device?.label), appVersion: cleanAppVersion(device?.appVersion) });

/**
 * What the app gets for a new session, however the person signed in. When that
 * can't be put together the session and its device are ended again, because the
 * phone never gets the token.
 */
export async function signedInAnswer(signedIn: { token: string; expiresAt: Date | string }, refused: () => V1Problem) {
  try {
    const identity = await identityForSessionToken(signedIn.token, ["ios"]);
    // The account stopped being able to sign in while this was going on, like a student whose guardian ended consent.
    if (!identity) throw refused();
    return { token: signedIn.token, expiresAt: new Date(signedIn.expiresAt).toISOString(), session: await sessionFor(identity) };
  } catch (error) {
    await revokeSessionByToken(signedIn.token, ["ios"]);
    throw error;
  }
}
