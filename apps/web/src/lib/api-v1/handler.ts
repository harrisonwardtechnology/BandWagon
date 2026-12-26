import { identityForSessionToken, type SessionIdentity } from "@/lib/auth";
import { recordApplicationError } from "@/lib/error-monitoring";
import { isActiveCommunity } from "@/lib/api-v1/communities";
import { parseBearer, parseJsonBody, parseOrganizationId, PRIVATE_HEADERS, problemFromError, problemResponse, readBodyText, V1Problem } from "@/lib/api-v1/policy";
import { createAccountLimit } from "@/lib/api-v1/rate-limit";
import { matchV1Route } from "@/lib/api-v1/route-methods";

const DEFAULT_PER_MINUTE = 120;

export type V1Context = {
  request: Request;
  /** Null only when `auth` is "none". */
  identity: SessionIdentity | null;
  /** Null only when `organization` is false. */
  organizationId: string | null;
  body: unknown;
  /** The exact text `body` was parsed from. Empty when there is no body. */
  rawBody: string;
  params: Record<string, string>;
};

export type V1Options = {
  /** "none" is for routes used before anyone is signed in: sign-in, App Attest, problem reports, the OpenAPI document and unknown paths. It skips the bearer token and the account's limit, and nothing else. */
  auth: "none" | "session";
  organization: boolean;
  /** All v1 routes share one count per account. This sets how high it may be for this route to answer. */
  limit?: { perMinute: number };
  /** The body is left unread, so nothing about it changes the answer. */
  body?: "ignored";
};

/** Send an error to monitoring, with the route it came from. Never throws. */
export async function report(error: unknown, request: Request) {
  // Named by route and not by path, so reports group together and leave out the IDs in it.
  const routePath = matchV1Route(new URL(request.url).pathname)?.template ?? "/api/v1/[...rest]";
  // Reporting must never change the answer, even when the database is what failed.
  await recordApplicationError(error, { routePath, method: request.method, routerKind: "App Router", routeType: "route" }).catch(() => {});
}

/** One for the whole server process, so every route notices the same outage. */
const takeAccountToken = createAccountLimit();

/**
 * The only way into /api/v1. Reads a bearer token (never a cookie), checks the
 * account's limit and the community header, then answers with JSON.
 */
export function v1(options: V1Options, fn: (ctx: V1Context) => Promise<unknown>) {
  return async (request: Request, route: { params: Promise<Record<string, string | string[]>> }): Promise<Response> => {
    try {
      let identity: SessionIdentity | null = null;
      if (options.auth === "session") {
        const token = parseBearer(request.headers.get("authorization"));
        identity = token ? await identityForSessionToken(token, ["ios", "android"]) : null;
        if (!identity) throw new V1Problem("not_signed_in", "Sign in to keep going.");

        const { allowed, retryAfterSeconds } = await takeAccountToken(identity.userAccountId, options.limit?.perMinute ?? DEFAULT_PER_MINUTE, 60, (error) => report(error, request));
        if (!allowed) return problemResponse("too_many_requests", "You're going a little fast. Wait a moment and try again.", retryAfterSeconds);
      }

      let organizationId: string | null = null;
      if (options.organization) {
        organizationId = parseOrganizationId(request.headers.get("x-bandwagon-organization"));
        if (!organizationId) throw new V1Problem("bad_request", "Choose a community and try again.");
        // No identity means no membership, so a route can't ask for a community without a sign-in.
        // One answer for not a member, not active and not real, so it never says which.
        if (!identity?.organizationIds.includes(organizationId) || !(await isActiveCommunity(organizationId))) throw new V1Problem("not_allowed", "You don't have access to that community.");
      }

      const rawBody = options.body === "ignored" || request.method === "GET" || request.method === "HEAD" ? "" : await readBodyText(request);
      const body = parseJsonBody(rawBody);
      // Only the catch-all has a list in its params, and it doesn't read them.
      const params = await route.params as Record<string, string>;
      const result = await fn({ request, identity, organizationId, body, rawBody, params });
      return Response.json(result ?? null, { headers: PRIVATE_HEADERS });
    } catch (error) {
      const problem = problemFromError(error);
      if (problem.unexpected) await report(error instanceof V1Problem ? error.cause : error, request);
      return problemResponse(problem.code, problem.message, problem.retryAfterSeconds);
    }
  };
}
