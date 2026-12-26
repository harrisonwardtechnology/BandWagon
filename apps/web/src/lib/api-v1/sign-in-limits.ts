/**
 * The limits on signing in through the app. They count by registered
 * key, by address and for the whole service, never by network address. App
 * Attest doesn't tie a key to a phone, so one phone can register many. Against
 * that, only the counts by address and for the whole service hold.
 * Wrong codes for an address are counted in the database. The rest is in Redis.
 * Keep imports relative so unit tests can load this file.
 */
import { integrityMode } from "../app-integrity.ts";
import { appSignInDailyCap } from "../auth-policy.ts";
import { getDb } from "../db.ts";
import { getRedis } from "../redis.ts";
import { signInUnavailable, V1Problem } from "./policy.ts";
import { peekToken, redisFailedSignIn, redisOutage, takeToken, type LimitAnswer } from "./rate-limit.ts";

const HOUR = 60 * 60;
const DAY = 24 * HOUR;
const KEY_CODES_PER_HOUR = 10;
const KEY_CODES_PER_DAY = 30;
const KEY_WRONG_CODES_PER_DAY = 10;
const KEY_PASSKEYS_PER_HOUR = 20;
const ADDRESS_WRONG_CODES_PER_DAY = 10;
const REFUSAL_MS = 600;

/** The one answer for every code that doesn't work, so it never says why. */
export class CodeRefused extends V1Problem {
  constructor() {
    super("bad_request", "That code didn't work. Check it, or ask for a new one.");
  }
}

/** Makes a refused code take at least 600 ms from the start, so a quick answer can't hint at the reason. */
export async function withRefusalFloor<T>(run: () => Promise<T>): Promise<T> {
  const startedAt = performance.now();
  try {
    return await run();
  } catch (error) {
    if (error instanceof CodeRefused) {
      let left: number;
      while ((left = REFUSAL_MS - (performance.now() - startedAt)) > 0) await new Promise((resolve) => setTimeout(resolve, Math.ceil(left)));
    }
    throw error;
  }
}

/** Counts in fixed windows of clock hours and UTC days. Unit tests pass their own. */
export type SignInCounters = { configured(): boolean; take: typeof takeToken; peek: typeof peekToken };
const redisCounters: SignInCounters = { configured: () => Boolean(getRedis()), take: takeToken, peek: peekToken };

type Queryable = { query(sql: string, values: unknown[]): Promise<{ rows: { wrong_codes: number; retry_after: number | null }[] }> };

/** Sign-in without its limits is only for servers with the gate off. An enforcing server has to have Redis. */
export function requireSignInCounters(counters: SignInCounters = redisCounters): void {
  if (!counters.configured() && integrityMode(process.env) === "enforce") throw signInUnavailable(new Error("REDIS_URL is required when APP_ATTEST_MODE is enforce"));
}

/** Fails closed: when a count can't be read or written, nobody gets past it. An outage is one report, shared with the other limits. */
async function counted<T>(answer: Promise<T>): Promise<T> {
  try {
    const result = await answer;
    redisOutage.answered();
    return result;
  } catch (error) {
    throw redisFailedSignIn(error, "sign_in_count");
  }
}

const DAY_TOTAL = "app-codes:day:all";
const keyWrongCodes = (attestKeyId: string) => `app-wrong-codes:day:${attestKeyId}`;

async function addressLimit(identifierLookup: string, db: Queryable): Promise<LimitAnswer> {
  // Codes work until expires_at, so each wrong one counts for at least 24 hours. Privacy maintenance keeps the rows that long.
  const result = await db.query(
    `select coalesce(sum(failed_attempts),0)::int as wrong_codes,
            extract(epoch from min(expires_at)+interval '24 hours'-now())::float8 as retry_after
       from auth_otp_challenges
      where identifier_lookup=$1 and channel='app' and failed_attempts>0 and expires_at>now()-interval '24 hours'`,
    [identifierLookup]
  );
  const { wrong_codes: wrongCodes, retry_after: retryAfter } = result.rows[0];
  if (wrongCodes < ADDRESS_WRONG_CODES_PER_DAY) return { allowed: true, retryAfterSeconds: 0 };
  return { allowed: false, retryAfterSeconds: Math.max(1, Math.ceil(retryAfter ?? DAY)) };
}

/** Reports the first code past half of the daily cap each day, so someone hears before the day runs out. Never stops a code. */
async function reportHalfDay(cap: number, counters: SignInCounters, report: (error: Error) => Promise<void>): Promise<void> {
  try {
    // Asks whether one more than what's been counted would still fit in the first half.
    if ((await counters.peek(DAY_TOTAL, Math.floor(cap / 2) + 1, DAY)).allowed) return;
    if ((await counters.take("app-codes:day:half", 1, DAY)).allowed) await report(new Error("App sign-in codes passed half of the daily cap"));
  } catch {
    // The code was counted, so it can still be sent.
  }
}

function dbRequired(): Queryable {
  const db = getDb();
  if (!db) throw new Error("Database is not configured");
  return db;
}

/**
 * Whether the app may ask for a code or try one. Asking counts here. Trying
 * doesn't: recordWrongCode and failed_attempts count a code once it's wrong, so
 * verifyOtp locks the address and the key from this check until then. How many
 * codes one address can ask for is requestOtp's own limit. report hears when
 * the daily total passes half of its cap.
 */
export async function checkSignInLimit(
  kind: "code_request" | "wrong_code",
  ids: { attestKeyId: string | null; identifierLookup: string },
  { counters = redisCounters, db, report }: { counters?: SignInCounters; db?: Queryable; report?: (error: Error) => Promise<void> } = {},
): Promise<LimitAnswer> {
  requireSignInCounters(counters);
  const key = ids.attestKeyId;

  if (kind === "wrong_code") {
    const address = await addressLimit(ids.identifierLookup, db ?? dbRequired());
    if (!address.allowed || !key || !counters.configured()) return address;
    return counted(counters.peek(keyWrongCodes(key), KEY_WRONG_CODES_PER_DAY, DAY));
  }

  if (!counters.configured()) return { allowed: true, retryAfterSeconds: 0 };
  // In this order, so a copy of the app that's over its own limit doesn't use up everyone's day.
  if (key) {
    const hour = await counted(counters.take(`app-codes:hour:${key}`, KEY_CODES_PER_HOUR, HOUR));
    if (!hour.allowed) return hour;
    const day = await counted(counters.take(`app-codes:day:${key}`, KEY_CODES_PER_DAY, DAY));
    if (!day.allowed) return day;
  }
  const cap = appSignInDailyCap(process.env.APP_SIGNIN_DAILY_CAP);
  const total = await counted(counters.take(DAY_TOTAL, cap, DAY));
  if (total.allowed && report) await reportHalfDay(cap, counters, report);
  return total;
}

/** Counts a wrong code against the copy of the app that sent it. */
export async function recordWrongCode(attestKeyId: string, counters: SignInCounters = redisCounters): Promise<void> {
  if (counters.configured()) await counted(counters.take(keyWrongCodes(attestKeyId), KEY_WRONG_CODES_PER_DAY, DAY));
}

/** Counts one started passkey sign-in against the copy of the app that asked. Without a checked key there's nothing to count by. */
export async function checkPasskeyLimit(attestKeyId: string | null, counters: SignInCounters = redisCounters): Promise<LimitAnswer> {
  requireSignInCounters(counters);
  if (!attestKeyId || !counters.configured()) return { allowed: true, retryAfterSeconds: 0 };
  return counted(counters.take(`app-passkeys:hour:${attestKeyId}`, KEY_PASSKEYS_PER_HOUR, HOUR));
}
