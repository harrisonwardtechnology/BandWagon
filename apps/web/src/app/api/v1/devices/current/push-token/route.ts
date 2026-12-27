import { report, v1, type V1Context } from "@/lib/api-v1/handler";
import { badInput } from "@/lib/api-v1/policy";
import { clearPushToken, setPushToken } from "@/lib/api-v1/push-token";
import { createAccountLimit } from "@/lib/api-v1/rate-limit";
import { pushTokenRequest } from "@/lib/api-v1/schemas";
import { TooManyRequestsError } from "@/lib/auth-policy";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const CHANGES_PER_MINUTE = 20;
const takeChangeToken = createAccountLimit();

/** Both routes share one count for each account. */
async function countChange({ request, identity }: V1Context) {
  const { allowed, retryAfterSeconds } = await takeChangeToken(`push-token:${identity!.userAccountId}`, CHANGES_PER_MINUTE, 60, (error) => report(error, request));
  if (!allowed) throw new TooManyRequestsError("You're going a little fast. Wait a moment and try again.", retryAfterSeconds);
}

/** Turns alerts on for the phone that's asking. */
export const PUT = v1({ auth: "session", organization: false }, async (ctx) => {
  await countChange(ctx);
  const input = pushTokenRequest.safeParse(ctx.body);
  if (!input.success) throw badInput();
  return { device: await setPushToken(ctx.identity!, input.data) };
});

/** Turns alerts off for the phone that's asking. */
export const DELETE = v1({ auth: "session", organization: false }, async (ctx) => {
  await countChange(ctx);
  return { device: await clearPushToken(ctx.identity!) };
});
