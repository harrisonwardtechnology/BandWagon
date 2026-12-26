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

const MAX_BODY_BYTES = 16 * 1024;
const BEARER_PATTERN = /^Bearer ([A-Za-z0-9_-]{20,200})$/;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Throw this from a v1 route to answer with a specific code. */
export class V1Problem extends Error {
  code: V1Code;
  /** A cause means something of ours failed, so it's reported. It's never shown. */
  constructor(code: V1Code, message: string, options?: { cause: unknown }) {
    super(message, options);
    this.name = "V1Problem";
    this.code = code;
  }
}

/** What to answer when what was sent doesn't have the expected shape. */
export const badInput = () => new V1Problem("bad_request", "Check what you entered and try again.");

/** Sign-in when something it can't do without, like Redis, isn't working. Pass a cause to have it reported. */
export const signInUnavailable = (cause?: unknown) =>
  new V1Problem("unavailable", "Sign-in isn't available right now. Try again in a few minutes.", cause === undefined ? undefined : { cause });

/** The one answer for every passkey that can't sign in, so it never says why. */
export const passkeyRefused = () => new V1Problem("not_signed_in", "That passkey didn't work.");

/** The token from an Authorization header, or null when it isn't exactly one bearer token. */
export function parseBearer(header: string | null): string | null {
  return header?.match(BEARER_PATTERN)?.[1] ?? null;
}

/** The id in lowercase, or null when the value isn't exactly one UUID. */
export function parseUuid(value: unknown): string | null {
  return typeof value === "string" && UUID_PATTERN.test(value) ? value.toLowerCase() : null;
}

/** The community id in lowercase, or null when the header isn't exactly one UUID. */
export function parseOrganizationId(header: string | null): string | null {
  return parseUuid(header);
}

/**
 * A request body as text. The bytes are counted as they arrive and reading
 * stops at the limit, because a content-length header can be missing or wrong.
 */
export async function readBodyText(request: Request): Promise<string> {
  if (!request.body) return "";
  const reader = request.body.getReader();
  const decoder = new TextDecoder();
  let size = 0;
  let text = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return text + decoder.decode();
    size += value.byteLength;
    if (size > MAX_BODY_BYTES) {
      await reader.cancel().catch(() => {});
      throw new V1Problem("bad_request", "That's too much to send at once.");
    }
    text += decoder.decode(value, { stream: true });
  }
}

/** A request body as JSON. An empty body is null. */
export function parseJsonBody(text: string): unknown {
  if (!text.trim()) return null;
  try {
    return JSON.parse(text);
  } catch {
    throw badInput();
  }
}

export function problemResponse(code: V1Code, message: string, retryAfterSeconds?: number): Response {
  const headers = retryAfterSeconds === undefined ? PRIVATE_HEADERS : { ...PRIVATE_HEADERS, "retry-after": String(retryAfterSeconds) };
  return Response.json({ error: { code, message } }, { status: STATUS[code], headers });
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

// Codes from the system, Node and TLS, like ECONNRESET, ERR_SSL_... or
// CERT_HAS_EXPIRED. Named errors in src/lib use lowercase codes of their own.
const SYSTEM_CODE_PATTERN = /^[A-Z][A-Z0-9_]+$/;

// The PostgreSQL and Redis drivers and Node's crypto throw many failures as
// plain errors. They're known by their text because the production build
// shortens class names.
const DRIVER_MESSAGE_PATTERN = /^(Connection terminated|Connection is closed|Client has|Client was closed|Command timed out|timeout\b|Reached the max retries per request limit|Stream isn't writeable|Cannot use a pool|Unsupported state or unable to authenticate data)/;

// A backstop for anything that names our services, secrets or settings. No
// message written for people should use these words.
const INFRASTRUCTURE_PATTERN = /\b(sql|sasl|query|queries|queryable|database|redis|socket|ssl|tls|secrets?|(en|de)crypt\w*|not configured|data keys?)\b/i;
const SETTING_NAME_PATTERN = /\b[A-Z][A-Z0-9]*_[A-Z0-9_]+\b/; // like AUTH_SECRET

function isInternalFailure(error: Error) {
  // PostgreSQL errors carry a severity, network errors a syscall, and Redis errors a command.
  return INTERNAL_ERROR_NAMES.has(error.name)
    || "severity" in error || "syscall" in error || "command" in error
    || ("code" in error && typeof error.code === "string" && SYSTEM_CODE_PATTERN.test(error.code))
    || DRIVER_MESSAGE_PATTERN.test(error.message)
    || INFRASTRUCTURE_PATTERN.test(error.message)
    || SETTING_NAME_PATTERN.test(error.message);
}

/** TooManyRequestsError in src/lib/auth-policy.ts, known by its fields because this file has no imports. */
function isLimitRefusal(error: unknown): error is Error & { retryAfterSeconds: number } {
  return error instanceof Error && "code" in error && error.code === "too_many_requests"
    && "retryAfterSeconds" in error && typeof error.retryAfterSeconds === "number";
}

/** Named errors in src/lib, like PasskeyError, say which v1 code they are in a v1Code field. */
function hasV1Code(error: unknown): error is Error & { v1Code: V1Code } {
  return error instanceof Error && "v1Code" in error && typeof error.v1Code === "string" && Object.hasOwn(STATUS, error.v1Code);
}

/** Whether an error says for itself which v1 code it is, so its message was written for the person. */
export function namesItsCode(error: unknown): error is Error {
  return error instanceof V1Problem || isLimitRefusal(error) || hasV1Code(error);
}

/**
 * What to answer when a route throws. src/lib explains refusals with a plain
 * Error whose message is written for people, so that message is passed on.
 * `unexpected` means the failure should be reported.
 */
export function problemFromError(error: unknown): { code: V1Code; message: string; unexpected: boolean; retryAfterSeconds?: number } {
  if (error instanceof V1Problem) return { code: error.code, message: error.message, unexpected: error.cause !== undefined };
  if (isLimitRefusal(error)) return { code: "too_many_requests", message: error.message, unexpected: false, retryAfterSeconds: error.retryAfterSeconds };
  if (hasV1Code(error)) {
    const retryAfterSeconds = "retryAfterSeconds" in error && typeof error.retryAfterSeconds === "number" ? error.retryAfterSeconds : undefined;
    return { code: error.v1Code, message: error.message, unexpected: error.cause !== undefined, ...(retryAfterSeconds === undefined ? {} : { retryAfterSeconds }) };
  }
  if (error instanceof Error && error.message && !isInternalFailure(error)) {
    return { code: "bad_request", message: error.message, unexpected: false };
  }
  return { code: "server_problem", message: "Something went wrong. Try again.", unexpected: true };
}
