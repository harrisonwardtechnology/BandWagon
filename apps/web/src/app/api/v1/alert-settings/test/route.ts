import { report, v1 } from "@/lib/api-v1/handler";
import { createAccountLimit } from "@/lib/api-v1/rate-limit";
import { sendTestAlert } from "@/lib/api-v1/test-alert";
import { TooManyRequestsError } from "@/lib/auth-policy";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const TESTS_PER_HOUR = 3;
const takeTestToken = createAccountLimit();

/** Sends a test alert to the phone that's asking. Every try counts, sent or not. */
export const POST = v1({ auth: "session", organization: false, body: "ignored" }, async ({ request, identity }) => {
  const { allowed, retryAfterSeconds } = await takeTestToken(`test-alert:${identity!.userAccountId}`, TESTS_PER_HOUR, 3600, (error) => report(error, request));
  if (!allowed) throw new TooManyRequestsError("You've sent a few test alerts already. Try again later.", retryAfterSeconds);
  return sendTestAlert(identity!);
});
