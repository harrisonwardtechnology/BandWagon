/**
 * App Attest challenges and keys. A challenge is signed instead of stored, so
 * asking for one costs nothing, and only a used one is remembered.
 * Keep imports relative so unit tests can load this file.
 */
import crypto from "node:crypto";
import { isTestDeployment, type IntegrityEnv } from "../app-integrity.ts";
import { buildAppleAppSiteAssociation } from "../apple-app-site-association.ts";
import { getDb } from "../db.ts";
import { privateHmac } from "../private-hash.ts";
import { getRedis } from "../redis.ts";
import { APPLE_APP_ATTEST_ROOT_PEM } from "./apple-root.ts";
import { AttestError, verifyAttestation, type AttestationInput, type AttestationTrust } from "./verify.ts";

const CHALLENGE_MS = 5 * 60_000;
/** A used challenge is remembered a little past its expiry, in case two servers' clocks differ. */
const USED_MARGIN_MS = 60_000;
/** 24 bytes (16 random, then when it expires) and their signature. */
const CHALLENGE_PATTERN = /^([A-Za-z0-9_-]{32})\.([0-9a-f]{64})$/;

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

/**
 * Uses a challenge up. True once, then false. Call it only after what the
 * challenge protects has verified. When Redis is configured but down this
 * throws, because looking anywhere else could let a challenge be used twice.
 */
export async function markChallengeUsed(challenge: string): Promise<boolean> {
  const read = readChallenge(challenge);
  if (!read) return false;
  const keepUntil = read.expiresAt + USED_MARGIN_MS;
  const redis = getRedis();
  if (redis) {
    if (redis.status === "wait") await redis.connect();
    return (await redis.set(`v1:attest:used:${read.payload}`, "1", "PX", keepUntil - Date.now(), "NX")) === "OK";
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

/** Stores an app install's key once its attestation verifies. False, with nothing stored, when it's refused. */
export async function registerKey(input: AttestationInput, trust: AttestationTrust | null): Promise<boolean> {
  if (!trust || !checkChallenge(input.challenge)) return false;
  let verified;
  try {
    verified = await verifyAttestation(input, trust);
  } catch (error) {
    if (error instanceof AttestError) return false;
    throw error;
  }
  if (!(await markChallengeUsed(input.challenge))) return false;
  // Registering a key again keeps its counter, so old assertions stay used, and never brings back a revoked key.
  const stored = await dbRequired().query(
    `insert into app_attest_keys (key_id,public_key,environment) values ($1,$2,$3)
     on conflict (key_id) do update set public_key=excluded.public_key where app_attest_keys.revoked_at is null`,
    [input.keyId,Buffer.from(verified.publicKey),verified.environment]
  );
  return stored.rowCount === 1;
}
