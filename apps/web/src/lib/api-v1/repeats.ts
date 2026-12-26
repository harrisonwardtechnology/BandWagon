// Lets the app send a write again without doing it twice. The phone makes up an
// Idempotency-Key for each tap and sends the same one when it tries again. Keep
// imports relative so tests can load this file.
import crypto from "node:crypto";
import { privateHmac } from "../private-hash.ts";
import { badInput, V1Problem } from "./policy.ts";
import { connectedRedis, createRedisGuard } from "./rate-limit.ts";
import { withRedisTimeout } from "../redis.ts";

const KEY_PATTERN = /^[A-Za-z0-9_-]{16,64}$/;
const KEEP_SECONDS = 15 * 60;
const WAIT_MS = 5_000;
const LOOK_EVERY_MS = 200;

/** The Idempotency-Key header, null when there's none. Anything else than one well formed key is refused. */
export function parseIdempotencyKey(header: string | null): string | null {
  if (header === null) return null;
  if (!KEY_PATTERN.test(header)) throw badInput();
  return header;
}

/**
 * What a repeat can't read again from the database. Each field is listed, so nothing
 * about a person fits: a yes or no, and an invitation's random ID, which names nobody.
 */
export type Kept = { emailSent?: boolean; invitationId?: string };

/** A route calls this as soon as its write is made, with what can't be read again. It never throws. */
export type Wrote = (kept?: Kept) => Promise<void>;

/** What's in Redis under a key: who is still writing, or how the write was answered. */
type Stored = { body: string; writer: string } | { body: string; status: 200; kept: Kept };

/** Where claimed keys live. Unit tests pass their own. */
export type Claims = {
  /** Takes the name when it's free, which answers null. Otherwise answers what holds it. */
  claim(name: string, mine: string): Promise<string | null>;
  /** Replaces this writer's claim with the answer, or removes it for null. Leaves anyone else's alone. */
  settle(name: string, mine: string, answer: string | null): Promise<void>;
};

const SETTLE = `if redis.call('get',KEYS[1])~=ARGV[1] then return 0 end
if ARGV[2]=='' then return redis.call('del',KEYS[1]) end
redis.call('set',KEYS[1],ARGV[2],'EX',ARGV[3]) return 1`;

async function claimInRedis(name: string, mine: string): Promise<string | null> {
  const redis = await connectedRedis();
  if (!redis) return null;
  for (;;) {
    if (await redis.set(name, mine, "EX", KEEP_SECONDS, "NX")) return null;
    const held = await redis.get(name);
    // It can be given back between the two.
    if (held !== null) return held;
  }
}

async function settleInRedis(name: string, mine: string, answer: string | null) {
  await (await connectedRedis())?.eval(SETTLE, 1, name, mine, answer ?? "", KEEP_SECONDS);
}

const redisClaims: Claims = {
  claim: (name, mine) => withRedisTimeout(claimInRedis(name, mine)),
  settle: (name, mine, answer) => withRedisTimeout(settleInRedis(name, mine, answer)),
};

const redisTools = {
  claims: redisClaims,
  guard: createRedisGuard(),
  now: Date.now,
  wait: (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)),
};

type Write = {
  /** The account, community, method and path that the key counts for. */
  scope: readonly string[];
  key: string;
  body: string;
  run(wrote: Wrote): Promise<unknown>;
  /** Answers a repeat with what's true now. */
  again(kept: Kept): Promise<unknown>;
  report(error: unknown): Promise<void>;
};

/**
 * Runs a write once for each key. A repeat with the same body does no write and
 * gets a fresh answer. One that comes while the first still runs waits for it.
 * The key is given back only when the write wasn't made: once `run` has said that it
 * was, a failure after that, like reading the answer, leaves the key used up.
 * Like the limits, a Redis outage never stops anyone from getting their rides:
 * a write whose key can't be checked goes ahead.
 */
export async function answerOnce({ scope, key, body, run, again, report }: Write, { claims, guard, now, wait } = redisTools): Promise<unknown> {
  // Hashed with the server's secret, so Redis holds no ID and nothing that was sent can be guessed from it.
  const name = `v1:repeat:${privateHmac([...scope, key].join("\n"))}`;
  const bodyHash = privateHmac(body);
  const mine = JSON.stringify({ body: bodyHash, writer: crypto.randomUUID() } satisfies Stored);
  // Undefined means that Redis couldn't say.
  const claim = () => guard<string | null | undefined>(() => claims.claim(name, mine), undefined, report);

  let held = await claim();
  // A write that Redis couldn't say anything about goes ahead. A repeat that has seen the first one never does.
  if (held !== undefined && held !== null) {
    const giveUpAt = now() + WAIT_MS;
    // A claim of ours that answered too late reads as held by us.
    while (held !== null && held !== mine) {
      if (held !== undefined) {
        const stored = JSON.parse(held) as Stored;
        if (stored.body !== bodyHash) throw new V1Problem("bad_request", "That was already sent with something else in it. Start again.");
        if ("status" in stored) return again(stored.kept);
      }
      if (now() >= giveUpAt) throw new V1Problem("unavailable", "That's still being saved. Try again in a moment.");
      await wait(LOOK_EVERY_MS);
      held = await claim();
    }
  }

  const settle = (answer: string | null) => guard(() => claims.settle(name, mine, answer), undefined, report);
  let made = false;
  const wrote: Wrote = async (kept = {}) => {
    if (made) return;
    made = true;
    await settle(JSON.stringify({ body: bodyHash, status: 200, kept } satisfies Stored));
  };
  try {
    const answer = await run(wrote);
    // For a route that found there was nothing left to write.
    await wrote();
    return answer;
  } catch (error) {
    if (!made) await settle(null);
    throw error;
  }
}
