/**
 * App Attest challenges and keys, and the check on each signed request. A challenge is signed instead of stored, so
 * asking for one costs nothing, and only a used one is remembered.
 * Keep imports relative so unit tests can load this file.
 */
import crypto from "node:crypto";
import type Redis from "ioredis";
// app-integrity.ts imports this file too, so use what comes from it inside functions only.
import { integrityMode, isTestDeployment, type IntegrityEnv, type IntegrityResult } from "../app-integrity.ts";
import { signInUnavailable } from "../api-v1/policy.ts";
import { redisOutage } from "../api-v1/rate-limit.ts";
import { buildAppleAppSiteAssociation } from "../apple-app-site-association.ts";
import { getDb } from "../db.ts";
import { privateHmac } from "../private-hash.ts";
import { getRedis, withRedisTimeout } from "../redis.ts";
import { APPLE_APP_ATTEST_ROOT_PEM } from "./apple-root.ts";
import { AttestError, signedPayload, verifyAssertion, verifyAttestation, type AttestationInput, type AttestationTrust, type AttestEnvironment, type AttestReason } from "./verify.ts";

const CHALLENGE_MS = 5 * 60_000;
/** A used challenge is remembered a little past its expiry, in case two servers' clocks differ. */
const USED_MARGIN_MS = 60_000;
/** 24 bytes (16 random, then when it expires) and their signature. */
const CHALLENGE_PATTERN = /^([A-Za-z0-9_-]{32})\.([0-9a-f]{64})$/;
/** 32 bytes in base64. */
const KEY_ID_PATTERN = /^[A-Za-z0-9+/]{43}=$/;
const BASE64_PATTERN = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;
/** In base64. A real one is about 200 characters. */
const MAX_ASSERTION_LENGTH = 1024;

/** What a copy of the app hears for every failed check, so it can't tell which one failed. */
export const APP_REFUSED_MESSAGE = "This copy of BandWagon can't be checked. Update the app and try again.";

function dbRequired() {
  const db = getDb();
  if (!db) throw new Error("Database is not configured");
  return db;
}

/** The hash session tokens use, under a label of its own so neither can stand in for the other. */
const signatureOf = (payload: string) => privateHmac(`attest-challenge:${payload}`);

export function issueChallenge(): string {
  const bytes = Buffer.alloc(24);
  crypto.randomFillSync(bytes, 0, 16);
  bytes.writeBigUInt64BE(BigInt(Date.now() + CHALLENGE_MS), 16);
  const payload = bytes.toString("base64url");
  return `${payload}.${signatureOf(payload)}`;
}

/** The parts of a challenge we issued that hasn't expired, or null. */
function readChallenge(challenge: string): { payload: string; expiresAt: number } | null {
  const [, payload, signature] = challenge.match(CHALLENGE_PATTERN) ?? [];
  if (!payload || !crypto.timingSafeEqual(Buffer.from(signature), Buffer.from(signatureOf(payload)))) return null;
  const expiresAt = Number(Buffer.from(payload, "base64url").readBigUInt64BE(16));
  return expiresAt > Date.now() ? { payload, expiresAt } : null;
}

/** Whether we issued this challenge and it hasn't expired. Doesn't say whether it's been used. */
export function checkChallenge(challenge: string): boolean {
  return readChallenge(challenge) !== null;
}

async function rememberInRedis(redis: Redis, payload: string, keepUntil: number): Promise<boolean> {
  if (redis.status === "wait") await redis.connect();
  return (await redis.set(`v1:attest:used:${payload}`, "1", "PX", keepUntil - Date.now(), "NX")) === "OK";
}

/**
 * Uses a challenge up. True once, then false. Call it only after what the
 * challenge protects has verified. When Redis is configured but down or hung this
 * throws "unavailable", because looking anywhere else could let a challenge be
 * used twice. Only the failure that starts an outage has a cause, so only that
 * one is reported.
 */
export async function markChallengeUsed(challenge: string): Promise<boolean> {
  const read = readChallenge(challenge);
  if (!read) return false;
  const keepUntil = read.expiresAt + USED_MARGIN_MS;
  const redis = getRedis();
  if (redis) {
    try {
      const marked = await withRedisTimeout(rememberInRedis(redis, read.payload, keepUntil));
      redisOutage.answered();
      return marked;
    } catch (error) {
      throw signInUnavailable(redisOutage.failed() ? error : undefined);
    }
  }
  const marked = await dbRequired().query(
    `insert into app_attest_used_challenges (challenge,expires_at) values ($1,$2) on conflict (challenge) do nothing`,
    [read.payload,new Date(keepUntil)]
  );
  return marked.rowCount === 1;
}

/** What this server accepts attestations for: Apple's root and our own app. Null without a well formed app ID. */
export function appAttestTrust(env: IntegrityEnv): AttestationTrust | null {
  const association = buildAppleAppSiteAssociation({ teamId: env.APPLE_TEAM_ID, bundleId: env.IOS_BUNDLE_ID });
  if (!association) return null;
  return { roots: [APPLE_APP_ATTEST_ROOT_PEM], appId: association.webcredentials.apps[0], allowDevelopment: isTestDeployment(env) };
}

/** Leaves the reason in the server's log and nothing about who was refused. The app is never told. Keys can be registered with the gate off too, so that's logged as well. */
function logRefusal(what: "a request" | "a registration", reason: AttestReason) {
  if (integrityMode(process.env) !== "closed") console.warn(`App Attest refused ${what}`, { reason });
}

/** Checks and stores a key. Throws AttestError when the registration is refused. */
async function storeKey(input: AttestationInput, trust: AttestationTrust | null): Promise<void> {
  if (!trust) throw new AttestError("no_app_id");
  if (!checkChallenge(input.challenge)) throw new AttestError("bad_challenge");
  const verified = await verifyAttestation(input, trust);
  if (!(await markChallengeUsed(input.challenge))) throw new AttestError("bad_challenge");
  // Registering a key again keeps its counter, so old assertions stay used, and never brings back a revoked key.
  const stored = await dbRequired().query(
    `insert into app_attest_keys (key_id,public_key,environment) values ($1,$2,$3)
     on conflict (key_id) do update set public_key=excluded.public_key where app_attest_keys.revoked_at is null`,
    [input.keyId,Buffer.from(verified.publicKey),verified.environment]
  );
  if (stored.rowCount !== 1) throw new AttestError("revoked_key");
}

/** Stores an app install's key once its attestation verifies. False, with nothing stored, when it's refused. */
export async function registerKey(input: AttestationInput, trust: AttestationTrust | null): Promise<boolean> {
  try {
    await storeKey(input, trust);
    return true;
  } catch (error) {
    if (!(error instanceof AttestError)) throw error;
    logRefusal("a registration", error.reason);
    return false;
  }
}

export type AttestKey = { publicKey: Uint8Array; signCount: number; environment: AttestEnvironment; revoked: boolean };

/** What checking a signed request reads and writes. Unit tests pass their own. */
export type AssertionStore = {
  findKey(keyId: string): Promise<AttestKey | null>;
  /** True once for each challenge. */
  markChallengeUsed(challenge: string): Promise<boolean>;
  /** False when the key has already signed with this counter or a higher one, or has been revoked. */
  advanceCounter(keyId: string, newCount: number): Promise<boolean>;
};

const assertionStore: AssertionStore = {
  async findKey(keyId) {
    const found = await dbRequired().query(`select public_key,sign_count,environment,revoked_at from app_attest_keys where key_id=$1`, [keyId]);
    const row = found.rows[0];
    return row ? { publicKey: row.public_key, signCount: Number(row.sign_count), environment: row.environment, revoked: row.revoked_at !== null } : null;
  },
  markChallengeUsed,
  async advanceCounter(keyId, newCount) {
    // The comparison is made while the row is locked, so of two requests racing with one counter only one gets through.
    const advanced = await dbRequired().query(
      `update app_attest_keys set sign_count=$2,last_used_at=now() where key_id=$1 and sign_count<$2 and revoked_at is null`,
      [keyId,newCount]
    );
    return advanced.rowCount === 1;
  },
};

const isUsable = (key: AttestKey | null, allowDevelopment: boolean): key is AttestKey =>
  key !== null && !key.revoked && (key.environment !== "development" || allowDevelopment);

/** Whether a copy of the app registered this key and it still counts. Anyone can send a key ID, so this proves nothing about who's asking. */
export async function isUsableKey(keyId: string): Promise<boolean> {
  return KEY_ID_PATTERN.test(keyId) && isUsable(await assertionStore.findKey(keyId), isTestDeployment(process.env));
}

/** The three App Attest headers. Throws AttestError when one is missing or couldn't be right. */
function readAssertionHeaders(headers: Headers) {
  const keyId = headers.get("x-bandwagon-attest-key") ?? "";
  const challenge = headers.get("x-bandwagon-attest-challenge") ?? "";
  const assertion = headers.get("x-bandwagon-attest-assertion") ?? "";
  if (!KEY_ID_PATTERN.test(keyId) || !assertion || assertion.length > MAX_ASSERTION_LENGTH || !BASE64_PATTERN.test(assertion)) throw new AttestError("bad_format");
  if (!checkChallenge(challenge)) throw new AttestError("bad_challenge");
  return { keyId, challenge, assertion: Buffer.from(assertion, "base64") };
}

/** The key that signed this request. Throws AttestError when the request is refused. */
async function signingKey(request: Request, bodyText: string, trust: AttestationTrust, store: AssertionStore): Promise<string> {
  const sent = readAssertionHeaders(request.headers);
  const key = await store.findKey(sent.keyId);
  if (!isUsable(key, trust.allowDevelopment)) throw new AttestError("unknown_key");

  const payload = signedPayload(request.method, new URL(request.url).pathname, bodyText, sent.challenge);
  const { newCount } = verifyAssertion({ assertion: sent.assertion, payload, publicKey: key.publicKey, storedCount: key.signCount }, trust.appId);

  if (!(await store.markChallengeUsed(sent.challenge))) throw new AttestError("bad_challenge");
  if (!(await store.advanceCounter(sent.keyId, newCount))) throw new AttestError("counter_replayed");
  return sent.keyId;
}

/**
 * Whether a registered copy of the app signed this very request, just now and
 * for the first time. What can be checked without the database comes first, and
 * the challenge is only used up once the signature has verified.
 */
export async function verifyRequestAssertion(request: Request, bodyText: string, store: AssertionStore = assertionStore): Promise<IntegrityResult> {
  const refused: IntegrityResult = { ok: false, code: "not_allowed", message: APP_REFUSED_MESSAGE };
  const trust = appAttestTrust(process.env);
  // Without an assertion it was never signed, so there's no reason worth logging.
  if (!trust || !request.headers.get("x-bandwagon-attest-assertion")) return refused;
  try {
    return { ok: true, attestKeyId: await signingKey(request, bodyText, trust, store) };
  } catch (error) {
    if (!(error instanceof AttestError)) throw error;
    logRefusal("a request", error.reason);
    return refused;
  }
}
