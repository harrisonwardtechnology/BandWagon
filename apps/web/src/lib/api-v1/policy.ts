// The rules every /api/v1 answer follows: which headers are accepted, and the
// one shape for problems. Pure functions only (no imports) so tests can load
// this file directly.

export type V1Code =
  | "bad_request"
  | "not_signed_in"
  | "not_allowed"
  | "not_found"
  | "too_many_requests"
  | "unavailable"
  | "server_problem";

const STATUS: Record<V1Code, number> = {
  bad_request: 400,
  not_signed_in: 401,
  not_allowed: 403,
  not_found: 404,
  too_many_requests: 429,
  unavailable: 503,
  server_problem: 500,
};

export const PRIVATE_HEADERS = {
  "cache-control": "no-store, private",
  "x-robots-tag": "noindex, nofollow",
};

const BEARER_PATTERN = /^Bearer ([A-Za-z0-9_-]{20,200})$/;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Throw this from a v1 route to answer with a specific code. */
export class V1Problem extends Error {
  code: V1Code;
  constructor(code: V1Code, message: string) {
    super(message);
    this.name = "V1Problem";
    this.code = code;
  }
}

/** The token from an Authorization header, or null when it isn't exactly one bearer token. */
export function parseBearer(header: string | null): string | null {
  return header?.match(BEARER_PATTERN)?.[1] ?? null;
}

/** The community id in lowercase, or null when the header isn't exactly one UUID. */
export function parseOrganizationId(header: string | null): string | null {
  return header && UUID_PATTERN.test(header) ? header.toLowerCase() : null;
}

/** A request body as JSON. An empty body is null. */
export function parseJsonBody(text: string): unknown {
  if (!text.trim()) return null;
  try {
    return JSON.parse(text);
  } catch {
    throw new V1Problem("bad_request", "Check what you entered and try again.");
  }
}

export function problemResponse(code: V1Code, message: string): Response {
  return Response.json({ error: { code, message } }, { status: STATUS[code], headers: PRIVATE_HEADERS });
}

// Failures of the code or its services. src/lib never throws these on purpose,
// and their messages can hold table names or addresses.
const INTERNAL_ERROR_NAMES = new Set([
  "TypeError",
  "RangeError",
  "ReferenceError",
  "SyntaxError",
  "AggregateError",
  "AbortError",
  "TimeoutError",
]);

// Lost connections come from the PostgreSQL and Redis drivers as plain errors.
// They're known by their text because the production build shortens class names.
const LOST_CONNECTION_PATTERN = /^(Connection terminated|timeout exceeded when trying to connect|Client has encountered a connection error|Connection is closed|Reached the max retries per request limit)/;

function isInternalFailure(error: Error) {
  // PostgreSQL errors carry a severity, network errors a syscall, and Redis errors a command.
  return INTERNAL_ERROR_NAMES.has(error.name)
    || LOST_CONNECTION_PATTERN.test(error.message)
    || "severity" in error || "syscall" in error || "command" in error;
}

/**
 * What to answer when a route throws. src/lib explains refusals with a plain
 * Error whose message is written for people, so that message is passed on.
 * `unexpected` means the failure should be reported.
 */
export function problemFromError(error: unknown): { code: V1Code; message: string; unexpected: boolean } {
  if (error instanceof V1Problem) return { code: error.code, message: error.message, unexpected: false };
  if (error instanceof Error && error.message && !isInternalFailure(error)) {
    return { code: "bad_request", message: error.message, unexpected: false };
  }
  return { code: "server_problem", message: "Something went wrong. Try again.", unexpected: true };
}
