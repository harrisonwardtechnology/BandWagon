import { v1 } from "@/lib/api-v1/handler";
import { V1Problem } from "@/lib/api-v1/policy";
import { takeToken } from "@/lib/api-v1/rate-limit";
import { TooManyRequestsError } from "@/lib/auth-policy";
import { buildMyDataExport } from "@/lib/privacy";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const EXPORTS_PER_HOUR = 5;

/** An export gathers everything about a person, so one that can't be counted isn't made. */
async function countExport(userAccountId: string) {
  const { allowed, retryAfterSeconds } = await takeToken(`export:${userAccountId}`, EXPORTS_PER_HOUR, 3600).catch((error) => {
    throw new V1Problem("unavailable", "We can't prepare your data right now. Try again later.", { cause: error });
  });
  if (!allowed) throw new TooManyRequestsError("You've downloaded your data a few times already. Try again later.", retryAfterSeconds);
}

/** Everything BandWagon holds about the caller, for the app to save as a file. */
export const GET = v1({ auth: "session", organization: false }, async ({ identity }) => {
  await countExport(identity!.userAccountId);
  return buildMyDataExport(identity!);
});
