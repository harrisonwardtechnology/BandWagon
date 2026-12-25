/**
 * The App Integrity Gate. App sign-in routes call checkAppIntegrity before they
 * do anything else. It has three modes: closed turns every request away,
 * enforce requires Apple's App Attest check, and off lets everything through
 * anywhere that isn't production. The app can register its key (see
 * app-attest/store.ts), but the check on each request isn't written yet, so
 * enforce turns every request away too.
 */

import { buildAppleAppSiteAssociation } from "./apple-app-site-association.ts";

export type IntegrityMode = "closed" | "enforce" | "off";

export type IntegrityResult =
  | { ok: true; attestKeyId: string | null }
  | { ok: false; code: "unavailable" | "not_allowed"; message: string };

export type IntegrityEnv = {
  APP_ATTEST_MODE?: string;
  APPLE_TEAM_ID?: string;
  IOS_BUNDLE_ID?: string;
  NODE_ENV?: string;
  NEXT_PUBLIC_ENVIRONMENT?: string;
};

/** What every app sign-in route says while the gate is closed. */
export const APP_UNAVAILABLE_MESSAGE = "BandWagon for iPhone isn't available yet.";

/**
 * True for local development, tests and staging. The production label is
 * matched loosely, and a missing NODE_ENV counts as production.
 */
export function isTestDeployment(env: IntegrityEnv): boolean {
  if (env.NEXT_PUBLIC_ENVIRONMENT?.trim().toLowerCase() === "production") return false;
  if (env.NEXT_PUBLIC_ENVIRONMENT === "staging") return true;
  return env.NODE_ENV === "development" || env.NODE_ENV === "test";
}

/**
 * Closed by default. APP_ATTEST_MODE is compared exactly, with no trimming or
 * case folding, so a typo leaves the gate closed. enforce also needs a well
 * formed app ID, which is what Apple's answer is checked against. off never
 * opens outside a test deployment.
 */
export function integrityMode(env: IntegrityEnv): IntegrityMode {
  if (env.APP_ATTEST_MODE === "enforce") {
    // The same test of the two values that publishes the app's association file.
    return buildAppleAppSiteAssociation({ teamId: env.APPLE_TEAM_ID, bundleId: env.IOS_BUNDLE_ID }) ? "enforce" : "closed";
  }
  return env.APP_ATTEST_MODE === "off" && isTestDeployment(env) ? "off" : "closed";
}

/** The request and its body text, exactly as sent, are for the App Attest check. Nothing reads them yet. */
export async function checkAppIntegrity(request: Request, bodyText: string): Promise<IntegrityResult> {
  // Pass process.env whole: Next bakes a directly named NEXT_PUBLIC_ variable
  // into the build, and the gate has to read what the server is running with.
  if (integrityMode(process.env) === "off") return { ok: true, attestKeyId: null };
  return { ok: false, code: "unavailable", message: APP_UNAVAILABLE_MESSAGE };
}
