import { v1 } from "@/lib/api-v1/handler";
import { badInput, parseBearer, V1Problem } from "@/lib/api-v1/policy";
import { takeToken } from "@/lib/api-v1/rate-limit";
import { clientErrorRequest } from "@/lib/api-v1/schemas";
import { APP_REFUSED_MESSAGE, isUsableKey } from "@/lib/app-attest/store";
import { APP_UNAVAILABLE_MESSAGE, integrityMode, type IntegrityMode } from "@/lib/app-integrity";
import { identityForSessionToken } from "@/lib/auth";
import { TooManyRequestsError } from "@/lib/auth-policy";
import { reportToGlitchTip } from "@/lib/glitchtip";
import { cleanReportText } from "@/lib/glitchtip-policy";
import { cleanAppVersion } from "@/lib/session-client-policy";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_BODY_BYTES = 8 * 1024;
const REPORTS_PER_HOUR = 20;
const UNSIGNED_REPORTS_PER_HOUR = 60;

/** What to count a report by: the account, or else the copy of the app. A key only has to be registered, because crash reports aren't signed. */
async function reporter(request: Request, mode: IntegrityMode): Promise<{ key: string; limit: number }> {
  const token = parseBearer(request.headers.get("authorization"));
  const identity = token ? await identityForSessionToken(token, ["ios", "android"]) : null;
  if (identity) return { key: `client-errors:account:${identity.userAccountId}`, limit: REPORTS_PER_HOUR };

  const attestKeyId = request.headers.get("x-bandwagon-attest-key");
  if (attestKeyId && await isUsableKey(attestKeyId)) return { key: `client-errors:key:${attestKeyId}`, limit: REPORTS_PER_HOUR };

  if (mode === "off") return { key: "client-errors:unsigned", limit: UNSIGNED_REPORTS_PER_HOUR };
  throw new V1Problem("not_allowed", APP_REFUSED_MESSAGE);
}

/** Problems in the app, passed on to GlitchTip the way /api/client-errors does for the website. Nothing is stored here. */
export const POST = v1({ auth: "none", organization: false }, async ({ request, body, rawBody }) => {
  // Pass process.env whole, so the server's own settings are read and not ones baked into the build.
  const mode = integrityMode(process.env);
  if (mode === "closed") throw new V1Problem("unavailable", APP_UNAVAILABLE_MESSAGE);

  if (Buffer.byteLength(rawBody) > MAX_BODY_BYTES) throw new V1Problem("bad_request", "That's too much to send at once.");
  const input = clientErrorRequest.safeParse(body);
  if (!input.success) throw badInput();
  const message = cleanReportText(input.data.message, 1000).trim();
  const appVersion = cleanAppVersion(input.data.appVersion);
  if (!message || !appVersion) throw badInput();

  const { key, limit } = await reporter(request, mode);
  // As on the website, a report still goes through when Redis is down. GlitchTip's own throttle holds either way.
  const { allowed, retryAfterSeconds } = await takeToken(key, limit, 3600).catch(() => ({ allowed: true, retryAfterSeconds: 0 }));
  if (!allowed) throw new TooManyRequestsError("Too many problem reports. Try again later.", retryAfterSeconds);

  await reportToGlitchTip({
    source: "app",
    name: "Error",
    message,
    stack: cleanReportText(input.data.stack, 6000) || null,
    route: cleanReportText(input.data.screen, 300),
    level: "error",
    tags: { app_version: appVersion },
  });
  return { ok: true };
});
