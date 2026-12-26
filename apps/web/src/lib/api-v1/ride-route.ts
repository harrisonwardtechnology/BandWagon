import { report, v1, type V1Context, type V1Options } from "@/lib/api-v1/handler";
import { createAccountLimit } from "@/lib/api-v1/rate-limit";
import { answerOnce, parseIdempotencyKey, type Kept, type Wrote } from "@/lib/api-v1/repeats";
import { rideFailure } from "@/lib/api-v1/ride-errors";
import { TooManyRequestsError } from "@/lib/auth-policy";

const WRITES_PER_MINUTE = 60;

/** One for the whole server process, like the general limit it's on top of. */
const takeWriteToken = createAccountLimit();

/** How a write answers when the app sends it again with the same Idempotency-Key. */
export type Repeat = {
  /** The same answer, read again. It changes nothing and tells no one. */
  again(ctx: V1Context, kept: Kept): Promise<unknown>;
};

/** Without an Idempotency-Key there's nothing to note. */
const noKey: Wrote = async () => {};

/**
 * v1() for the ride routes. A write also counts against the account's 60 ride
 * writes a minute, shared by every ride route, and errors from the ride library
 * become the answers in ride-errors.ts. A write with an Idempotency-Key is done
 * once, so every write says in `repeat` how to answer it again, and calls `wrote`
 * right after the library made it, before it reads the answer.
 */
export function rideRoute(options: V1Options & { auth: "session"; repeat?: Repeat }, fn: (ctx: V1Context, wrote: Wrote) => Promise<unknown>) {
  return v1(options, async (ctx) => {
    const { request, identity, organizationId, rawBody } = ctx;
    if (request.method === "GET" || request.method === "HEAD") return rideAnswer(() => fn(ctx, noKey));

    const key = parseIdempotencyKey(request.headers.get("idempotency-key"));
    const { allowed, retryAfterSeconds } = await takeWriteToken(`ride-write:${identity!.userAccountId}`, WRITES_PER_MINUTE, 60, (error) => report(error, request));
    if (!allowed) throw new TooManyRequestsError("You're going a little fast. Wait a moment and try again.", retryAfterSeconds);
    if (key === null) return rideAnswer(() => fn(ctx, noKey));

    const { repeat } = options;
    if (!repeat) throw new Error("A ride write needs a repeat option");
    return rideAnswer(() => answerOnce({
      scope: [identity!.userAccountId, organizationId ?? "", request.method, new URL(request.url).pathname],
      key,
      body: rawBody,
      run: (wrote) => fn(ctx, wrote),
      again: (kept) => repeat.again(ctx, kept),
      report: (error) => report(error, request),
    }));
  });
}

async function rideAnswer(answer: () => Promise<unknown>) {
  try {
    return await answer();
  } catch (error) {
    throw rideFailure(error);
  }
}
