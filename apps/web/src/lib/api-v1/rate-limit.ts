import { getRedis, withRedisTimeout } from "../redis.ts";

export type LimitAnswer = { allowed: boolean; retryAfterSeconds: number };

async function connectedRedis() {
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

/**
 * takeToken for the limit on every signed-in request. A Redis outage never stops
 * anyone from getting their rides, so a failed count lets the request through.
 * After three failures in a row Redis is left alone for 30 seconds, and then one
 * request tries it again while the rest still pass. An outage is reported once,
 * when that starts, and not again until Redis has answered. Each server process
 * keeps its own state. Unit tests pass their own take and now.
 */
export function createAccountLimit({ take = takeToken, now = Date.now }: { take?: typeof takeToken; now?: () => number } = {}) {
  let failures = 0;
  let openUntil = 0;
  return async (key: string, limit: number, windowSeconds: number, report: (error: unknown) => Promise<void>): Promise<LimitAnswer> => {
    if (failures >= FAILURES_TO_OPEN) {
      if (now() < openUntil) return letThrough();
      openUntil = now() + OPEN_MS;
    }
    try {
      const taken = await take(key, limit, windowSeconds);
      failures = 0;
      return taken;
    } catch (error) {
      failures += 1;
      if (failures === FAILURES_TO_OPEN) {
        openUntil = now() + OPEN_MS;
        await report(error);
      }
      return letThrough();
    }
  };
}
