import { getRedis } from "../redis.ts";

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

const answer = (count: number, limit: number, secondsLeft: number): LimitAnswer =>
  count <= limit ? { allowed: true, retryAfterSeconds: 0 } : { allowed: false, retryAfterSeconds: secondsLeft };

/**
 * Count one request against a key in the current fixed window. The key names an
 * account, a copy of the app or the whole service, never a network address.
 * Without Redis every request is allowed.
 */
export async function takeToken(key: string, limit: number, windowSeconds: number): Promise<LimitAnswer> {
  const redis = await connectedRedis();
  if (!redis) return { allowed: true, retryAfterSeconds: 0 };
  const { redisKey, secondsLeft } = currentWindow(key, windowSeconds);
  const count = await redis.incr(redisKey);
  if (count === 1) await redis.expire(redisKey, windowSeconds);
  return answer(count, limit, secondsLeft);
}

/** What takeToken would answer now, without counting anything. */
export async function peekToken(key: string, limit: number, windowSeconds: number): Promise<LimitAnswer> {
  const redis = await connectedRedis();
  if (!redis) return { allowed: true, retryAfterSeconds: 0 };
  const { redisKey, secondsLeft } = currentWindow(key, windowSeconds);
  return answer(Number(await redis.get(redisKey)) + 1, limit, secondsLeft);
}
