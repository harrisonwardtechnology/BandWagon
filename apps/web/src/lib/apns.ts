/**
 * Sends one alert to one iPhone through Apple Push Notification service, and
 * says how it went. It never throws, and it never writes the key, the provider
 * token or a phone's token anywhere. The words come from apns-copy.ts.
 * Keep static imports relative so unit tests can load this file.
 */
import crypto from "node:crypto";
import http2, { type ClientHttp2Session } from "node:http2";
import { buildAppleAppSiteAssociation } from "./apple-app-site-association.ts";
import { isUuid } from "./error-monitoring-policy.ts";

export type ApnsEnvironment = "production" | "sandbox";
export type ApnsTarget = { deviceId: string; token: string; environment: ApnsEnvironment };
export type ApnsAlert = { title: string; body: string; type: string; organizationId: string | null; urgency: "routine" | "important" | "critical"; correlationId: string };
/** gone: the phone's token is dead. busy: Apple can't take it now. refused: our key or settings are wrong. off: not sent. */
export type ApnsOutcome = { ok: true; apnsId: string | null } | { ok: false; reason: "gone" | "busy" | "refused" | "unreachable" | "off"; status?: number };
/** Only unit tests pass these. */
export type ApnsOptions = {
  connect?: (host: string) => ClientHttp2Session;
  now?: () => number;
  timeouts?: { connectMs: number; answerMs: number };
  report?: (error: Error) => Promise<void>;
};
export type ApnsEnv = Record<string, string | undefined>;

const HOSTS: Record<ApnsEnvironment, string> = { production: "api.push.apple.com", sandbox: "api.sandbox.push.apple.com" };
const TIMEOUTS = { connectMs: 5_000, answerMs: 10_000 };
/** Apple refuses a provider token older than an hour, and slows down anyone who makes them too often. */
const PROVIDER_TOKEN_MS = 50 * 60_000;
const HOUR_SECONDS = 60 * 60;
const KEY_ID = /^[A-Z0-9]{10}$/;
const DEAD_TOKEN_REASONS = ["BadDeviceToken", "DeviceTokenNotForTopic"];
const REFUSED_MESSAGE = "Apple refused an alert. Check the APNS settings, APPLE_TEAM_ID and IOS_BUNDLE_ID.";

// Settings

type Config = { keyId: string; key: crypto.KeyObject; teamId: string; bundleId: string; environment: ApnsEnvironment };

/** Apple's push keys are P-256. Anything else, or anything that can't be read, is null. */
function readPrivateKey(value: string | undefined): crypto.KeyObject | null {
  if (!value) return null;
  try {
    const key = crypto.createPrivateKey(value.replaceAll("\\n", "\n").trim());
    return key.asymmetricKeyDetails?.namedCurve === "prime256v1" ? key : null;
  } catch {
    // The error could quote the key, so it goes no further.
    return null;
  }
}

function readConfig(env: ApnsEnv): { config: Config | null; problems: string[] } {
  const keyId = env.APNS_KEY_ID?.trim() ?? "";
  const key = readPrivateKey(env.APNS_PRIVATE_KEY);
  // The same test of the two values that the app integrity gate makes. It answers "<team>.<bundle>", and a team ID has no dot.
  const appId = buildAppleAppSiteAssociation({ teamId: env.APPLE_TEAM_ID, bundleId: env.IOS_BUNDLE_ID })?.webcredentials.apps[0];
  const environment = env.APNS_ENVIRONMENT || "production";
  const environmentKnown = environment === "production" || environment === "sandbox";

  const problems: string[] = [];
  // Compared exactly, like APP_ATTEST_MODE, so a typo leaves it off.
  if (env.APNS_MODE !== "on") problems.push("APNS_MODE is not on.");
  if (!KEY_ID.test(keyId)) problems.push("APNS_KEY_ID is missing or is not 10 capital letters and digits.");
  if (!key) problems.push("APNS_PRIVATE_KEY is missing or is not a P-256 private key in PEM form.");
  if (!appId) problems.push("APPLE_TEAM_ID or IOS_BUNDLE_ID is missing or badly formed.");
  if (!environmentKnown) problems.push("APNS_ENVIRONMENT is not production or sandbox.");
  if (problems.length || !key || !appId || !environmentKnown) return { config: null, problems };
  const dot = appId.indexOf(".");
  return { config: { keyId, key, teamId: appId.slice(0, dot), bundleId: appId.slice(dot + 1), environment }, problems };
}

/** Why Apple push is off, in plain words that never hold a setting's value. Empty when it's on. */
export function apnsProblems(env: ApnsEnv): string[] {
  return readConfig(env).problems;
}

export function apnsMode(env: ApnsEnv = process.env): "on" | "off" {
  return readConfig(env).config ? "on" : "off";
}

// The provider token

let cachedProviderToken: { jwt: string; madeAt: number; config: Config } | null = null;

function providerToken(config: Config, now: number): string {
  const cached = cachedProviderToken;
  if (cached && now - cached.madeAt < PROVIDER_TOKEN_MS && cached.config.keyId === config.keyId && cached.config.teamId === config.teamId && cached.config.key.equals(config.key)) return cached.jwt;
  const encode = (part: object) => Buffer.from(JSON.stringify(part)).toString("base64url");
  const unsigned = `${encode({ alg: "ES256", kid: config.keyId })}.${encode({ iss: config.teamId, iat: Math.floor(now / 1000) })}`;
  const signature = crypto.sign("sha256", Buffer.from(unsigned), { key: config.key, dsaEncoding: "ieee-p1363" }).toString("base64url");
  const jwt = `${unsigned}.${signature}`;
  cachedProviderToken = { jwt, madeAt: now, config };
  return jwt;
}

// The connection

type Connection = { session: ClientHttp2Session; ready: Promise<boolean> };
const connections = new Map<string, Connection>();

/** The open connection to a host, or a new one. `ready` is false when it didn't open in time. */
function connectionTo(host: string, connect: (host: string) => ClientHttp2Session, connectMs: number): Connection {
  const open = connections.get(host);
  if (open && !open.session.closed && !open.session.destroyed) return open;
  const session = connect(host);
  const ready = new Promise<boolean>((resolve) => {
    if (!session.connecting) return resolve(true);
    const timer = setTimeout(() => { resolve(false); session.destroy(); }, connectMs);
    const opened = (answer: boolean) => { clearTimeout(timer); resolve(answer); };
    session.once("connect", () => opened(true));
    session.once("error", () => opened(false));
    session.once("close", () => opened(false));
  });
  const connection = { session, ready };
  const forget = () => { if (connections.get(host) === connection) connections.delete(host); };
  session.on("error", forget);
  session.on("close", forget);
  session.on("goaway", () => { forget(); session.close(); });
  // A connection that's only waiting must not keep the server running when it wants to stop.
  session.unref();
  connections.set(host, connection);
  return connection;
}

/** After an answer that never came, the connection may be dead. New alerts get a new one, and alerts still waiting on this one get their full time. */
function retire(host: string, connection: Connection, answerMs: number) {
  if (connections.get(host) === connection) connections.delete(host);
  if (connection.session.destroyed) return;
  connection.session.close();
  setTimeout(() => connection.session.destroy(), answerMs).unref();
}

type Answer = { status: number; reason: string | null; apnsId: string | null };

function reasonIn(body: string): string | null {
  try {
    const reason = JSON.parse(body)?.reason;
    return typeof reason === "string" ? reason : null;
  } catch {
    return null;
  }
}

/** One request. Null when no answer came. */
function ask(session: ClientHttp2Session, headers: http2.OutgoingHttpHeaders, body: string, answerMs: number, timedOut: () => void): Promise<Answer | null> {
  return new Promise((resolve) => {
    const stream = session.request(headers);
    let status: number | null = null;
    let apnsId: string | null = null;
    let text = "";
    const settle = () => {
      clearTimeout(timer);
      resolve(status === null ? null : { status, reason: reasonIn(text), apnsId });
    };
    const timer = setTimeout(() => {
      settle();
      stream.close(http2.constants.NGHTTP2_CANCEL);
      timedOut();
    }, answerMs);
    stream.setEncoding("utf8");
    stream.on("response", (answered) => {
      status = Number(answered[":status"]);
      apnsId = typeof answered["apns-id"] === "string" ? answered["apns-id"] : null;
    });
    stream.on("data", (chunk: string) => { text += chunk; });
    stream.on("end", settle);
    stream.on("error", settle);
    stream.on("close", settle);
    stream.end(body);
  });
}

// Reporting

/** Hosts whose last word was a refusal. It's reported once, and not again until that host has accepted an alert. */
const refusing = new Set<string>();

async function reportToMonitoring(error: Error) {
  const { recordApplicationError } = await import("@/lib/error-monitoring");
  await recordApplicationError(error, { routePath: "apns" });
}

function noteRefusal(host: string, report: (error: Error) => Promise<void>) {
  if (refusing.has(host)) return;
  refusing.add(host);
  // Not waited for. A report must never slow down or change an answer.
  void report(new Error(REFUSED_MESSAGE)).catch(() => {});
}

function meaningOf({ status, reason, apnsId }: Answer): ApnsOutcome {
  if (status === 200) return { ok: true, apnsId };
  if (status === 410 || (status === 400 && reason !== null && DEAD_TOKEN_REASONS.includes(reason))) return { ok: false, reason: "gone", status };
  if (status === 429 || status >= 500) return { ok: false, reason: "busy", status };
  return { ok: false, reason: "refused", status };
}

export async function sendApns(target: ApnsTarget, alert: ApnsAlert, options: ApnsOptions = {}): Promise<ApnsOutcome> {
  const { connect = (host) => http2.connect(`https://${host}`), now = Date.now, timeouts = TIMEOUTS, report = reportToMonitoring } = options;
  const { config } = readConfig(process.env);
  // Apple answers BadDeviceToken when a token is sent to its other environment, which would look like a dead phone.
  if (!config || target.environment !== config.environment) return { ok: false, reason: "off" };
  const host = HOSTS[config.environment];
  try {
    const connection = connectionTo(host, connect, timeouts.connectMs);
    if (!(await connection.ready)) return { ok: false, reason: "unreachable" };
    const jwt = providerToken(config, now());
    const headers = {
      ":method": "POST",
      ":path": `/3/device/${target.token}`,
      authorization: `bearer ${jwt}`,
      "apns-topic": config.bundleId,
      "apns-push-type": "alert",
      "apns-priority": "10",
      "apns-expiration": String(Math.floor(now() / 1000) + (alert.urgency === "routine" ? 24 : 1) * HOUR_SECONDS),
      ...(isUuid(alert.correlationId) ? { "apns-id": alert.correlationId } : {}),
    };
    const body = JSON.stringify({ aps: { alert: { title: alert.title, body: alert.body }, sound: "default" }, t: alert.type, o: alert.organizationId });
    const answer = await ask(connection.session, headers, body, timeouts.answerMs, () => retire(host, connection, timeouts.answerMs));
    if (!answer) return { ok: false, reason: "unreachable" };
    const outcome = meaningOf(answer);
    if (outcome.ok) refusing.delete(host);
    else if (outcome.reason === "refused") {
      // Only the token that was refused. Another alert may have made a newer one since.
      if (answer.status === 403 && cachedProviderToken?.jwt === jwt) cachedProviderToken = null;
      noteRefusal(host, report);
    }
    return outcome;
  } catch {
    // The error could quote a header, so it goes no further.
    return { ok: false, reason: "unreachable" };
  }
}
