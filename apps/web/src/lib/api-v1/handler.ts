import { identityForSessionToken, type SessionIdentity } from "@/lib/auth";
import { recordApplicationError } from "@/lib/error-monitoring";
import { isActiveCommunity } from "@/lib/api-v1/communities";
import { parseBearer, parseJsonBody, parseOrganizationId, PRIVATE_HEADERS, problemFromError, problemResponse, readBodyText, V1Problem } from "@/lib/api-v1/policy";
import { takeToken } from "@/lib/api-v1/rate-limit";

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
  /** "none" is for sign-in routes only. It skips the bearer token and the account's limit, and nothing else. */
  auth: "none" | "session";
  organization: boolean;
  /** All v1 routes share one count per account. This sets how high it may be for this route to answer. */
  limit?: { perMinute: number };
};

async function report(error: unknown, request: Request) {
  // Reporting must never change the answer, even when the database is what failed.
  await recordApplicationError(error, { routePath: new URL(request.url).pathname, method: request.method, routerKind: "App Router", routeType: "route" }).catch(() => {});
}

/** The account's limit. A Redis outage is reported and doesn't stop anyone from getting their rides. */
async function takeAccountToken(userAccountId: string, perMinute: number, request: Request) {
  try {
    return await takeToken(userAccountId, perMinute, 60);
  } catch (error) {
    await report(error, request);
    return { allowed: true, retryAfterSeconds: 0 };
  }
}

/**
 * The only way into /api/v1. Reads a bearer token (never a cookie), checks the
 * account's limit and the community header, then answers with JSON.
 */
export function v1(options: V1Options, fn: (ctx: V1Context) => Promise<unknown>) {
  return async (request: Request, route: { params: Promise<Record<string, string>> }): Promise<Response> => {
    try {
      let identity: SessionIdentity | null = null;
      if (options.auth === "session") {
        const token = parseBearer(request.headers.get("authorization"));
        identity = token ? await identityForSessionToken(token, ["ios", "android"]) : null;
        if (!identity) throw new V1Problem("not_signed_in", "Sign in to keep going.");

        const { allowed, retryAfterSeconds } = await takeAccountToken(identity.userAccountId, options.limit?.perMinute ?? DEFAULT_PER_MINUTE, request);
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

      const rawBody = request.method === "GET" || request.method === "HEAD" ? "" : await readBodyText(request);
      const body = parseJsonBody(rawBody);
      const result = await fn({ request, identity, organizationId, body, rawBody, params: await route.params });
      return Response.json(result ?? null, { headers: PRIVATE_HEADERS });
    } catch (error) {
      const problem = problemFromError(error);
      if (problem.unexpected) await report(error instanceof V1Problem ? error.cause : error, request);
      return problemResponse(problem.code, problem.message, problem.retryAfterSeconds);
    }
  };
}
