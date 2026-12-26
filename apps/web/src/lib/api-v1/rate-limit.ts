import { getRedis } from "@/lib/redis";

/**
 * Count one request against a key in the current fixed window. The key is a
 * user account id, never a network address. Without Redis every request is allowed.
 */
export async function takeToken(key: string, limit: number, windowSeconds: number): Promise<{ allowed: boolean; retryAfterSeconds: number }> {
  const redis = getRedis();
  if (!redis) return { allowed: true, retryAfterSeconds: 0 };
  if (redis.status === "wait") await redis.connect();
  const now = Math.floor(Date.now() / 1000);
  const windowStart = now - (now % windowSeconds);
  const redisKey = `v1:rl:${key}:${windowStart}`;
  const count = await redis.incr(redisKey);
  if (count === 1) await redis.expire(redisKey, windowSeconds);
  if (count <= limit) return { allowed: true, retryAfterSeconds: 0 };
  return { allowed: false, retryAfterSeconds: windowStart + windowSeconds - now };
}
