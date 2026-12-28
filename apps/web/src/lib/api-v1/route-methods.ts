// Which methods each /api/v1 path offers. The middleware reads it to answer a
// wrong method, and error reports use it to name a route without the IDs in its
// path. A unit test keeps it the same as the table in openapi.ts, which is too
// big to load in the middleware. No imports, so tests can load this file directly.

export type V1Method = "GET" | "POST" | "PUT" | "DELETE";

export const v1Methods: Record<string, readonly V1Method[]> = {
  "/api/v1/account": ["GET"],
  "/api/v1/account/deletion": ["POST"],
  "/api/v1/account/deletion/[id]": ["DELETE"],
  "/api/v1/account/export": ["GET"],
  "/api/v1/alert-settings": ["GET", "PUT"],
  "/api/v1/alert-settings/test": ["POST"],
  "/api/v1/attest/challenge": ["POST"],
  "/api/v1/attest/register": ["POST"],
  "/api/v1/auth/code/request": ["POST"],
  "/api/v1/auth/code/verify": ["POST"],
  "/api/v1/auth/passkey/options": ["POST"],
  "/api/v1/auth/passkey/verify": ["POST"],
  "/api/v1/client-errors": ["POST"],
  "/api/v1/dashboard": ["GET"],
  "/api/v1/devices": ["GET"],
  "/api/v1/devices/[id]": ["DELETE"],
  "/api/v1/devices/current/push-token": ["PUT", "DELETE"],
  "/api/v1/locations/[id]/view": ["POST"],
  "/api/v1/openapi.json": ["GET"],
  "/api/v1/passkeys/options": ["POST"],
  "/api/v1/passkeys/verify": ["POST"],
  "/api/v1/ping": ["GET"],
  "/api/v1/ride-passes/riders": ["GET"],
  "/api/v1/ride-passes/scan": ["POST"],
  "/api/v1/ride-requests": ["POST"],
  "/api/v1/ride-requests/[id]/approval": ["POST"],
  "/api/v1/ride-requests/[id]/offers": ["POST"],
  "/api/v1/ride-requests/[id]/offers/[offerId]/accept": ["POST"],
  "/api/v1/rides/[id]/passes": ["GET"],
  "/api/v1/rides/[id]/passes/[personId]/wallet-link": ["POST"],
  "/api/v1/rides/[id]/passes/status": ["GET"],
  "/api/v1/rides/[id]/pickup-check": ["GET", "POST"],
  "/api/v1/rides/[id]/pickup-check/confirm": ["POST"],
  "/api/v1/rides/[id]/riders/[personId]/check-in": ["POST"],
  "/api/v1/rides/[id]/seats": ["PUT"],
  "/api/v1/rides/[id]/status": ["POST"],
  "/api/v1/rides/[id]/waitlist": ["POST"],
  "/api/v1/session": ["GET", "DELETE"],
  "/api/v1/trusted-adults": ["GET", "POST"],
  "/api/v1/trusted-adults/[id]/leave": ["POST"],
  "/api/v1/trusted-adults/[id]/status": ["POST"],
  "/api/v1/trusted-adults/invitations/[id]": ["DELETE"],
  "/api/v1/waitlist-entries/[id]": ["DELETE"],
  "/api/v1/waitlist-entries/[id]/standby": ["POST"],
};

/** The route a path belongs to, or null when no route has it. */
export function matchV1Route(pathname: string): { template: string; methods: readonly V1Method[] } | null {
  const parts = pathname.split("/");
  for (const [template, methods] of Object.entries(v1Methods)) {
    const expected = template.split("/");
    if (expected.length === parts.length && expected.every((part, i) => part.startsWith("[") ? parts[i] !== "" : part === parts[i])) return { template, methods };
  }
  return null;
}

/** Whether a v1 route has this path but not this method. Next answers HEAD through GET, and OPTIONS by itself. */
export function isWrongV1Method(method: string, pathname: string): boolean {
  if (method === "OPTIONS") return false;
  const route = matchV1Route(pathname);
  return route !== null && !route.methods.some((offered) => offered === (method === "HEAD" ? "GET" : method));
}
