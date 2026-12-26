import { report, v1, type V1Context, type V1Options } from "@/lib/api-v1/handler";
import { createAccountLimit } from "@/lib/api-v1/rate-limit";
import { rideFailure } from "@/lib/api-v1/ride-errors";
import { TooManyRequestsError } from "@/lib/auth-policy";

const WRITES_PER_MINUTE = 60;

/** One for the whole server process, like the general limit it's on top of. */
const takeWriteToken = createAccountLimit();

/**
 * v1() for the ride routes. A write also counts against the account's 60 ride
 * writes a minute, shared by every ride route, and errors from the ride library
 * become the answers in ride-errors.ts.
 */
export function rideRoute(options: V1Options & { auth: "session" }, fn: (ctx: V1Context) => Promise<unknown>) {
  return v1(options, async (ctx) => {
    const { request, identity } = ctx;
    if (request.method !== "GET" && request.method !== "HEAD") {
      const { allowed, retryAfterSeconds } = await takeWriteToken(`ride-write:${identity!.userAccountId}`, WRITES_PER_MINUTE, 60, (error) => report(error, request));
      if (!allowed) throw new TooManyRequestsError("You're going a little fast. Wait a moment and try again.", retryAfterSeconds);
    }
    try {
      return await fn(ctx);
    } catch (error) {
      throw rideFailure(error);
    }
  });
}
