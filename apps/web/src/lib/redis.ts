import Redis from "ioredis";
import { env } from "./env.ts";

let redis: Redis | undefined;

export function getRedis() {
  if (!env.REDIS_URL) return undefined;
  redis ??= new Redis(env.REDIS_URL, { lazyConnect: true, maxRetriesPerRequest: 1 });
  return redis;
}

const REDIS_TIMEOUT_MS = 150;

/**
 * Waits 150 ms for Redis, then throws, so a hung Redis can't hold a request up.
 * What was asked may still happen afterwards. It's for the /api/v1 limits and
 * used challenges: the caller decides whether not knowing lets anyone past.
 */
export async function withRedisTimeout<T>(work: Promise<T>): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const timeUp = new Promise<never>((_, reject) => {
    // After a busy spell the timer runs before answers that already arrived are read. setImmediate lets those in first.
    timer = setTimeout(() => setImmediate(() => reject(new DOMException(`Redis didn't answer within ${REDIS_TIMEOUT_MS} ms`, "TimeoutError"))), REDIS_TIMEOUT_MS);
  });
  try {
    return await Promise.race([work, timeUp]);
  } finally {
    clearTimeout(timer);
  }
}

export async function checkRedis() {
  const client = getRedis();
  if (!client) return { configured: false, ok: !env.HEALTH_REQUIRE_REDIS };
  try {
    if (client.status === "wait") await client.connect();
    const pong = await client.ping();
    return { configured: true, ok: pong === "PONG" };
  } catch (error) {
    return { configured: true, ok: false, error: error instanceof Error ? error.message : "redis error" };
  }
}
