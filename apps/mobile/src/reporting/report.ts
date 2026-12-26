// Tells BandWagon about a problem in the app: POST /api/v1/client-errors.
// docs/API-V1.md, "Reporting a Problem". Only the error's message and stack, the
// screen's route and the app version are sent. Everything that goes wrong here
// is dropped quietly, so reporting can never cause a report of its own.
import { request } from "../api/client";
import { ApiError } from "../api/problem";
import { deviceInfo } from "../auth/device";
import { storedKeyId } from "../integrity/attest";
import { clearIfFreshInstall } from "../session/freshInstall";
import { readToken } from "../session/store";
import { scrub } from "./scrub";

/** Things that happen in normal use and aren't faults in the app. */
const EXPECTED = ["offline", "not_signed_in", "too_many_requests", "unavailable"];
const PER_MINUTE = 5;
/** The server takes 8 KB. This leaves a little room. */
const MAX_BODY_BYTES = 8000;

let recent: number[] = [];

function underTheLimit(): boolean {
  const now = Date.now();
  recent = recent.filter((at) => now - at >= 0 && now - at < 60_000);
  if (recent.length >= PER_MINUTE) return false;
  recent.push(now);
  return true;
}

/**
 * A problem goes by its code. Its sentence is the server's, and the app can't know
 * what is in it. Apple's code goes without its long prefix, because scrub() and the
 * server both take a run that long for a token.
 */
function nameOf({ problem }: ApiError): string {
  const apple = problem.appleCode?.replace(/^ERR_APP_INTEGRITY_/, "");
  return apple ? `${problem.code} (Apple: ${apple})` : problem.code;
}

/** The message and the stack to send. An error's stack starts with its message, so a problem's is swapped there too. */
function textOf(error: unknown): { message: string; stack: string } {
  if (!(error instanceof Error)) return { message: String(error), stack: "" };
  const stack = error.stack ?? "";
  if (!(error instanceof ApiError)) return { message: error.message, stack };
  const name = nameOf(error);
  return { message: name, stack: error.message ? stack.replace(error.message, () => name) : stack };
}

/** Scrubbed first and cut second, so a cut can't leave half an address behind. */
const clean = (text: string, max: number) => scrub(text.slice(0, 20_000)).slice(0, max);

async function send(error: unknown, screen: string) {
  if (error instanceof ApiError && EXPECTED.includes(error.problem.code)) return;
  if (!underTheLimit()) return;

  // A report can come before the session has started.
  await clearIfFreshInstall();
  const token = await readToken().catch(() => null);
  const headers: Record<string, string> = {};
  // The key goes along even with a token: after a sign-out the phone couldn't
  // finish, the server no longer takes the token and counts the report by the key.
  const keyId = await storedKeyId().catch(() => null);
  if (keyId) headers["X-BandWagon-Attest-Key"] = keyId;
  if (!token && !keyId) return;

  const { message, stack } = textOf(error);
  const body = {
    message: clean(message, 1000) || "Error",
    stack: clean(stack, 6000),
    screen: screen.split("?")[0].slice(0, 300),
    appVersion: deviceInfo().appVersion,
  };
  // Accents and control characters take more bytes than characters.
  const size = () => new TextEncoder().encode(JSON.stringify(body)).length;
  while (size() > MAX_BODY_BYTES && body.stack) body.stack = body.stack.slice(0, -500);
  while (size() > MAX_BODY_BYTES) body.message = body.message.slice(0, -100);

  // request() and not authedRequest(): a refused report must not sign anyone out.
  await request("/api/v1/client-errors", { method: "POST", body, token, headers });
}

/** Sends at most 5 a minute. Never throws and never makes the screen wait. */
export function report(error: unknown, screen: string): void {
  void send(error, screen).catch(() => {});
}
