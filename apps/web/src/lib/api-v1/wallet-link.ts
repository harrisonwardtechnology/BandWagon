// A link that gives one rider's Wallet pass to a browser, once and for a minute.
// Safari opens it without the app's sign-in, so everything is checked when the
// link is made and the finished pass waits in Redis under a hash of the ticket in
// the link. A ticket, a pass's bytes and its code must never reach an error, a log
// or a report. Keep imports relative so tests can load this file.
import crypto from "node:crypto";
import type { z } from "zod";
import { TooManyRequestsError } from "../auth-policy.ts";
import { getDb } from "../db.ts";
import { privateHmac } from "../private-hash.ts";
import { withRedisTimeout } from "../redis.ts";
import { codeUrl } from "../ride-pass-policy.ts";
import type { getRidePassFor } from "../ride-passes.ts";
import type { WalletConfig } from "../wallet/config.ts";
import { buildRidePass } from "../wallet/pass.ts";
import { V1Problem } from "./policy.ts";
import { connectedRedis, createAccountLimit } from "./rate-limit.ts";
import { rideFailure } from "./ride-errors.ts";
import { rideTimes } from "./ride-pass.ts";
import type { walletLinkResponse } from "./schemas.ts";

const LINKS_PER_HOUR = 20;
const takeLinkToken = createAccountLimit();

const KEEP_SECONDS = 60;
/** 32 random bytes in base64url. */
const TICKET = /^[A-Za-z0-9_-]{43}$/;
const keyFor = (ticket: string) => `wallet-pass:${crypto.createHash("sha256").update(ticket).digest("hex")}`;

/** For a server without the Wallet settings. */
export const walletOff = () => new V1Problem("not_allowed", "Wallet Passes Are Not Turned On for This Server Yet");

/** Counts a link. Every try counts, made or not. */
export async function countWalletLink(userAccountId: string, report: (error: unknown) => Promise<void>) {
  const { allowed, retryAfterSeconds } = await takeLinkToken(`wallet-link:${userAccountId}`, LINKS_PER_HOUR, 3600, report);
  if (!allowed) throw new TooManyRequestsError("You've made a lot of Wallet passes. Try again later.", retryAfterSeconds);
}

async function keep(ticket: string, bytes: Buffer) {
  const set = async () => {
    const redis = await connectedRedis();
    if (!redis) throw new Error("Redis is not configured");
    await redis.set(keyFor(ticket), bytes, "EX", KEEP_SECONDS);
  };
  try {
    await withRedisTimeout(set());
  } catch {
    // The Redis client puts what it was sent on its errors, so this one goes no further.
    throw new Error("The Wallet pass couldn't be kept for its link");
  }
}

type LinkMade = { actorPersonId: string; organizationId: string; rideId: string; riderPersonId: string };

/** Notes who made a link and for which rider, and nothing that's in the link or the pass. A failure is reported and the link still goes out. */
export async function recordWalletLink({ actorPersonId, organizationId, rideId, riderPersonId }: LinkMade, report: (error: unknown) => Promise<void>) {
  try {
    const db = getDb();
    if (!db) throw new Error("Database is not configured");
    await db.query(
      `insert into audit_events(organization_id,actor_person_id,action,target_type,target_id,metadata) values($1,$2,'wallet_pass.link_created','ride',$3,$4::jsonb)`,
      [organizationId, actorPersonId, rideId, JSON.stringify({ riderPersonId })],
    );
  } catch (error) {
    await report(error);
  }
}

/** Makes a link to the pass the library found, and calls `made` once it works. `origin` is the main site, which also serves the link. */
export async function walletLink(work: ReturnType<typeof getRidePassFor>, config: WalletConfig, origin: string, made: () => Promise<void>): Promise<z.infer<typeof walletLinkResponse>> {
  try {
    const { pass, closesAt, riderNumber, riderCount, ...times } = await work;
    if (!pass) throw new V1Problem("not_allowed", "This Pass Has Been Used or Its Ride Is Over");
    const { pickupAt } = rideTimes(times);
    const bytes = buildRidePass({
      // The same for a pass every time, so adding it again replaces it. Keyed, so it says nothing about the row.
      serial: privateHmac(`wallet-pass:${pass.id}`).slice(0, 32),
      code: codeUrl(origin, "pass", pass.token),
      pickupAt: pickupAt === null ? null : new Date(pickupAt),
      closesAt,
      riderNumber,
      riderCount,
    }, config);
    const ticket = crypto.randomBytes(32).toString("base64url");
    const expiresAt = new Date(Date.now() + KEEP_SECONDS * 1000).toISOString();
    await keep(ticket, bytes);
    await made();
    return { url: `${origin}/api/wallet-pass/${ticket}`, expiresAt };
  } catch (error) {
    throw rideFailure(error);
  }
}

/** Asks Redis about a ticket. Null for one that isn't well formed, and when Redis fails, which Platform Health shows. */
async function ask<T>(ticket: string, question: (redis: NonNullable<Awaited<ReturnType<typeof connectedRedis>>>, key: string) => Promise<T>): Promise<T | null> {
  if (!TICKET.test(ticket)) return null;
  const answer = async () => {
    const redis = await connectedRedis();
    return redis ? question(redis, keyFor(ticket)) : null;
  };
  return withRedisTimeout(answer()).catch(() => null);
}

/** The pass a ticket is for, which uses the ticket up. Read and removed in one step, so two at once can't both get it. */
export const takeWalletPass = (ticket: string): Promise<Buffer | null> => ask(ticket, (redis, key) => redis.getdelBuffer(key));

/** How many bytes a ticket's pass has, or 0 when there's none. The ticket still works after. */
export const walletPassSize = async (ticket: string): Promise<number> => (await ask(ticket, (redis, key) => redis.strlen(key))) ?? 0;
