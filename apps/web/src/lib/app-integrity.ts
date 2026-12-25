/**
 * The App Integrity Gate. App sign-in routes call checkAppIntegrity before they
 * do anything else. Apple's App Attest check needs a build on a real iPhone, so
 * it isn't written yet: until it is, the gate turns every request away unless
 * it has been switched off somewhere that isn't production.
 */

export type IntegrityMode = "enforce" | "off";

type IntegrityEnv = { APP_ATTEST_MODE?: string; NODE_ENV?: string; NEXT_PUBLIC_ENVIRONMENT?: string };

/**
 * Closed by default. The values that open the gate are compared exactly, with
 * no trimming or case folding, so a typo leaves it closed. The production label
 * keeps it closed, so that one is matched loosely. A missing NODE_ENV counts as
 * production.
 */
export function integrityMode(env: IntegrityEnv): IntegrityMode {
  if (env.APP_ATTEST_MODE !== "off") return "enforce";
  if (env.NEXT_PUBLIC_ENVIRONMENT?.trim().toLowerCase() === "production") return "enforce";
  if (env.NEXT_PUBLIC_ENVIRONMENT === "staging") return "off";
  return env.NODE_ENV === "development" || env.NODE_ENV === "test" ? "off" : "enforce";
}

/** The request and body are for the App Attest check. Nothing reads them yet. */
export async function checkAppIntegrity(
  request: Request,
  body: unknown,
): Promise<{ ok: true } | { ok: false; code: "unavailable"; message: string }> {
  // Pass process.env whole: Next bakes a directly named NEXT_PUBLIC_ variable
  // into the build, and the gate has to read what the server is running with.
  if (integrityMode(process.env) === "off") return { ok: true };
  return { ok: false, code: "unavailable", message: "BandWagon for iPhone isn't available yet." };
}
