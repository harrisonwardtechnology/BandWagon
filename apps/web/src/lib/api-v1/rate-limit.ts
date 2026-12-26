import { signInUnavailable } from "./policy.ts";
import { getRedis, withRedisTimeout } from "../redis.ts";

export type LimitAnswer = { allowed: boolean; retryAfterSeconds: number };

export async function connectedRedis() {
  const redis = getRedis();
  if (redis?.status === "wait") await redis.connect();
  return redis;
}

/** The current fixed window for a key: where its count is kept and how long it has left. */
function currentWindow(key: string, windowSeconds: number) {
  const now = Math.floor(Date.now() / 1000);
  const start = now - (now % windowSeconds);
  return { redisKey: `v1:rl:${key}:${start}`, secondsLeft: start + windowSeconds - now };
}

const letThrough = (): LimitAnswer => ({ allowed: true, retryAfterSeconds: 0 });

const answer = (count: number, limit: number, secondsLeft: number): LimitAnswer =>
  count <= limit ? letThrough() : { allowed: false, retryAfterSeconds: secondsLeft };

async function count(key: string, limit: number, windowSeconds: number): Promise<LimitAnswer> {
  const redis = await connectedRedis();
  if (!redis) return letThrough();
  const { redisKey, secondsLeft } = currentWindow(key, windowSeconds);
  const counted = await redis.incr(redisKey);
  if (counted === 1) await redis.expire(redisKey, windowSeconds);
  return answer(counted, limit, secondsLeft);
}

/**
 * Count one request against a key in the current fixed window. The key names an
 * account, a copy of the app or the whole service, never a network address.
 * Without Redis every request is allowed. When Redis is down or takes longer
 * than 150 ms this throws, and the caller decides what that means.
 */
export function takeToken(key: string, limit: number, windowSeconds: number): Promise<LimitAnswer> {
  return withRedisTimeout(count(key, limit, windowSeconds));
}

async function look(key: string, limit: number, windowSeconds: number): Promise<LimitAnswer> {
  const redis = await connectedRedis();
  if (!redis) return letThrough();
  const { redisKey, secondsLeft } = currentWindow(key, windowSeconds);
  return answer(Number(await redis.get(redisKey)) + 1, limit, secondsLeft);
}

/** What takeToken would answer now, without counting anything. */
export function peekToken(key: string, limit: number, windowSeconds: number): Promise<LimitAnswer> {
  return withRedisTimeout(look(key, limit, windowSeconds));
}

const FAILURES_TO_OPEN = 3;
const OPEN_MS = 30_000;

/** Notices a Redis outage, which is three failures in a row, so it's reported once and not for every request. */
export function createOutageWatch() {
  let failures = 0;
  return {
    answered() { failures = 0; },
    /** Counts a failure. True only when that starts an outage, and not again until Redis has answered. */
    failed() { return ++failures === FAILURES_TO_OPEN; },
    ongoing: () => failures >= FAILURES_TO_OPEN,
  };
}

/** One for the whole server process, shared by the account limit, the sign-in counts and the used challenges, so an outage is one report. */
export const redisOutage = createOutageWatch();

/**
 * What app sign-in throws when Redis fails, because nobody gets past a check
 * that couldn't be made. Only the failure that starts an outage has a cause, so
 * only that one is reported. The ones before it leave a line in the server's log
 * that says which check it was and nothing about who asked.
 */
export function redisFailedSignIn(error: unknown, check: "used_challenge" | "sign_in_count") {
  const startsOutage = redisOutage.failed();
  if (!redisOutage.ongoing()) console.warn("Redis failed for app sign-in", { reason: check });
  return signInUnavailable(startsOutage ? error : undefined);
}

/**
 * Asks Redis for something that a request can go on without. A Redis outage never
 * stops anyone from getting their rides, so a failure answers `without`. After three failures in a row Redis is left alone for 30 seconds, and then one
 * request tries it again while the rest still pass. An outage is reported once,
 * when that starts, and not again until Redis has answered. Each server process
 * keeps its own state. Unit tests pass their own now and outage.
 */
export function createRedisGuard({ now = Date.now, outage = redisOutage }: { now?: () => number; outage?: ReturnType<typeof createOutageWatch> } = {}) {
  let openUntil = 0;
  return async <T>(ask: () => Promise<T>, without: T, report: (error: unknown) => Promise<void>): Promise<T> => {
    if (outage.ongoing()) {
      if (now() < openUntil) return without;
      openUntil = now() + OPEN_MS;
    }
    try {
      const answered = await ask();
      outage.answered();
      return answered;
    } catch (error) {
      if (outage.failed()) {
        openUntil = now() + OPEN_MS;
        await report(error);
      }
      return without;
    }
  };
}

/** takeToken for the limit on every signed-in request. An outage lets the request through. Unit tests pass their own take, now and outage. */
export function createAccountLimit({ take = takeToken, ...guarding }: { take?: typeof takeToken } & Parameters<typeof createRedisGuard>[0] = {}) {
  const guard = createRedisGuard(guarding);
  return (key: string, limit: number, windowSeconds: number, report: (error: unknown) => Promise<void>): Promise<LimitAnswer> =>
    guard(() => take(key, limit, windowSeconds), letThrough(), report);
}
