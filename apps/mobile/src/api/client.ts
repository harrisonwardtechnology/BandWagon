// The one place the app talks to the network. docs/API-V1.md describes the server.
import { apiBaseUrl } from "../config";
import { notAnswering, offline, problemFrom, serverProblem } from "./problem";

export type RequestOptions = {
  method?: string;
  /** Sent as JSON. */
  body?: unknown;
  /** JSON that is already text, sent exactly as is, for requests that sign what they send. */
  bodyText?: string;
  token?: string | null;
  organizationId?: string;
  headers?: Record<string, string>;
  /** How long to wait for the whole answer. 10 seconds when left out. */
  timeoutMs?: number;
};

/** What Expo's fetch says when `redirect: "error"` stops a redirect. It has no code to go by. */
const REDIRECT_REFUSED = /redirect is not allowed/i;

/** Calls the API and returns its answer. Every failure from the network or server is an ApiError. */
export async function request<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const { method = "GET", body, bodyText, token, organizationId, timeoutMs = 10_000 } = options;
  if (body !== undefined && bodyText !== undefined) {
    throw new Error("request() takes body or bodyText, not both");
  }
  // Anything else could be read as part of the host name, and the token would go there.
  if (!path.startsWith("/") || path.startsWith("//")) {
    throw new Error("request() needs a path that starts with one slash");
  }
  const sent = bodyText ?? (body === undefined ? undefined : JSON.stringify(body));

  const headers: Record<string, string> = { accept: "application/json" };
  for (const [name, value] of Object.entries(options.headers ?? {})) headers[name.toLowerCase()] = value;
  if (sent !== undefined) headers["content-type"] = "application/json";
  if (token) headers.authorization = `Bearer ${token}`;
  if (organizationId) headers["x-bandwagon-organization"] = organizationId;

  const url = apiBaseUrl() + path;
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), timeoutMs);
  let response: Response;
  let text: string;
  try {
    // No cookies are kept, and a redirect could carry the request to another host.
    response = await fetch(url, {
      method,
      headers,
      body: sent,
      signal: abort.signal,
      credentials: "omit",
      redirect: "error",
    });
    text = await response.text();
  } catch (error) {
    // The phone had a network in both cases, so "offline" would be the wrong thing to fix.
    const reached = abort.signal.aborted || REDIRECT_REFUSED.test(String(error));
    throw reached ? notAnswering() : offline();
  } finally {
    clearTimeout(timer);
  }

  let answer: unknown;
  try {
    answer = JSON.parse(text);
  } catch {
    throw serverProblem();
  }
  if (!response.ok) throw problemFrom(answer, response.headers.get("retry-after"));
  return answer as T;
}
