/**
 * The settings for Apple Wallet passes: whether they're all there and fit
 * together, and what's wrong when they don't. Off until every one is right.
 * Nothing here says a setting's value, and WALLET_PASS_KEY is a secret. Read
 * when asked, not at import. Keep imports relative so unit tests can load this file.
 */
import crypto from "node:crypto";
import { isSignatureDigest, type SignatureDigest } from "./signed-data.ts";

export type WalletEnv = Record<string, string | undefined>;
export type WalletConfig = { passTypeId: string; teamId: string; certPem: string; keyPem: string; wwdrPem: string; digest: SignatureDigest };

const PASS_TYPE_ID = /^pass(\.[A-Za-z0-9-]+)+$/;
const TEAM_ID = /^[A-Z0-9]{10}$/;
const DAY_MS = 24 * 60 * 60_000;
const WARN_DAYS = 30;

type Lists = { problems: string[]; warnings: string[] };

/** A setting in PEM form. Its line breaks may be written as \n, as in APNS_PRIVATE_KEY, or as \r\n. */
const pemSetting = (value: string | undefined) => value?.replaceAll("\\r", "").replaceAll("\\n", "\n").trim() ?? "";

function readCertificate(name: string, env: WalletEnv, now: number, { problems, warnings }: Lists): crypto.X509Certificate | null {
  const pem = pemSetting(env[name]);
  if (!pem) {
    problems.push(`${name} is missing.`);
    return null;
  }
  let certificate: crypto.X509Certificate;
  try {
    certificate = new crypto.X509Certificate(pem);
  } catch {
    problems.push(`${name} is not a certificate in PEM form.`);
    return null;
  }
  const left = Date.parse(certificate.validTo) - now;
  const days = Math.floor(left / DAY_MS);
  if (now < Date.parse(certificate.validFrom)) problems.push(`${name} is not valid yet.`);
  else if (left < 0) problems.push(`${name} has expired.`);
  else if (days < WARN_DAYS) warnings.push(`${name} expires in ${days} ${days === 1 ? "day" : "days"}.`);
  return certificate;
}

function readKey(env: WalletEnv, problems: string[]): crypto.KeyObject | null {
  const pem = pemSetting(env.WALLET_PASS_KEY);
  if (!pem) {
    problems.push("WALLET_PASS_KEY is missing.");
    return null;
  }
  try {
    const key = crypto.createPrivateKey(pem);
    if (key.asymmetricKeyType === "rsa") return key;
    problems.push("WALLET_PASS_KEY is not an RSA key.");
  } catch {
    // The error could quote the key, so it goes no further.
    problems.push("WALLET_PASS_KEY is not a private key in PEM form, or it has a password.");
  }
  return null;
}

function readSettings(env: WalletEnv, now: number): Lists & { config: WalletConfig | null } {
  const lists: Lists = { problems: [], warnings: [] };
  const { problems } = lists;
  // Only a space or line break around it is forgiven. Any other typo leaves it off.
  if (env.WALLET_MODE?.trim() !== "on") problems.push("WALLET_MODE is not on.");
  const passTypeId = env.WALLET_PASS_TYPE_ID?.trim() ?? "";
  const goodPassTypeId = PASS_TYPE_ID.test(passTypeId);
  if (!passTypeId) problems.push("WALLET_PASS_TYPE_ID is missing.");
  else if (!goodPassTypeId) problems.push("WALLET_PASS_TYPE_ID doesn't start with pass. or has something else than letters, digits, dots and hyphens.");
  const teamId = env.APPLE_TEAM_ID?.trim() ?? "";
  const goodTeamId = TEAM_ID.test(teamId);
  if (!goodTeamId) problems.push("APPLE_TEAM_ID is missing or is not 10 capital letters and digits.");

  const digest = env.WALLET_SIGNATURE_DIGEST?.trim() || "sha256";
  if (!isSignatureDigest(digest)) problems.push("WALLET_SIGNATURE_DIGEST is not sha256 or sha1.");

  const certificate = readCertificate("WALLET_PASS_CERT", env, now, lists);
  const key = readKey(env, problems);
  const wwdr = readCertificate("WALLET_WWDR_CERT", env, now, lists);
  if (certificate) {
    // Apple puts the pass type ID in the subject's user ID (UID) and the team in its organizational unit (OU).
    // @types/node lists the usual fields only, and UID isn't one.
    const subject = certificate.toLegacyObject().subject as unknown as Record<string, unknown>;
    if (goodPassTypeId && subject.UID !== passTypeId) problems.push("WALLET_PASS_CERT is not for the pass type in WALLET_PASS_TYPE_ID.");
    if (goodTeamId && subject.OU !== teamId) problems.push("WALLET_PASS_CERT is not from the team in APPLE_TEAM_ID.");
    if (key && !certificate.checkPrivateKey(key)) problems.push("WALLET_PASS_KEY does not belong to WALLET_PASS_CERT.");
    if (wwdr && !(certificate.checkIssued(wwdr) && certificate.verify(wwdr.publicKey))) problems.push("WALLET_WWDR_CERT did not issue WALLET_PASS_CERT.");
  }
  if (problems.length || !certificate || !key || !wwdr || !isSignatureDigest(digest)) return { ...lists, config: null };
  return { ...lists, config: { passTypeId, teamId, certPem: certificate.toString(), keyPem: key.export({ type: "pkcs8", format: "pem" }).toString(), wwdrPem: wwdr.toString(), digest } };
}

/** What a pass is made with, or null while Wallet passes are off. It holds the key, so never log or report it. */
export function walletConfig(env: WalletEnv = process.env, now = Date.now()): WalletConfig | null {
  return readSettings(env, now).config;
}

/** Why Wallet passes are off, or will soon be, in plain words that never hold a setting's value. A certificate that's about to expire is on the list without turning them off. */
export function walletProblems(env: WalletEnv = process.env, now = Date.now()): string[] {
  const { problems, warnings } = readSettings(env, now);
  return [...problems, ...warnings];
}

/** Whether the server has Redis, where a pass waits for its link. */
export const redisConfigured = (env: WalletEnv = process.env): boolean => Boolean(env.REDIS_URL?.trim());

export function walletMode(env: WalletEnv = process.env, now = Date.now()): "on" | "off" {
  return walletConfig(env, now) ? "on" : "off";
}
