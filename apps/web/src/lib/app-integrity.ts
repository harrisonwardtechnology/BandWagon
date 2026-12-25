/**
 * The App Integrity Gate. App sign-in routes call checkAppIntegrity before they
 * do anything else. It has three modes: closed turns every request away,
 * enforce lets through only requests signed by a registered copy of the app
 * (see app-attest/store.ts), and off lets everything through anywhere that
 * isn't production.
 */

import { APPLE_APP_ATTEST_ROOT_PEM, appleRootIsIntact } from "./app-attest/apple-root.ts";
import { verifyRequestAssertion, type AssertionStore } from "./app-attest/store.ts";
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
 * case folding, so a typo leaves the gate closed. enforce also needs the two
 * things Apple's answer is checked against: a well formed app ID and Apple's own
 * root certificate. off never opens outside a test deployment.
 */
export function integrityMode(env: IntegrityEnv, appleRootPem: string = APPLE_APP_ATTEST_ROOT_PEM): IntegrityMode {
  if (env.APP_ATTEST_MODE === "enforce") {
    // The same test of the two values that publishes the app's association file.
    const appId = buildAppleAppSiteAssociation({ teamId: env.APPLE_TEAM_ID, bundleId: env.IOS_BUNDLE_ID });
    return appId && appleRootIsIntact(appleRootPem) ? "enforce" : "closed";
  }
  return env.APP_ATTEST_MODE === "off" && isTestDeployment(env) ? "off" : "closed";
}

/** Whether this request may go on. bodyText is the body exactly as it was read, because the app signs it. Only unit tests pass a store. */
export async function checkAppIntegrity(request: Request, bodyText: string, store?: AssertionStore): Promise<IntegrityResult> {
  // Pass process.env whole: Next bakes a directly named NEXT_PUBLIC_ variable
  // into the build, and the gate has to read what the server is running with.
  const mode = integrityMode(process.env);
  if (mode === "off") return { ok: true, attestKeyId: null };
  if (mode === "enforce") return verifyRequestAssertion(request, bodyText, store);
  return { ok: false, code: "unavailable", message: APP_UNAVAILABLE_MESSAGE };
}
