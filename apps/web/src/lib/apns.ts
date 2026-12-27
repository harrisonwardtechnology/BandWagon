/**
 * Sends one alert to one iPhone through Apple Push Notification service, and
 * says how it went. It never throws, and it never writes the key, the provider
 * token or a phone's token anywhere. The words come from apns-copy.ts.
 * Keep static imports relative so unit tests can load this file.
 */
import crypto from "node:crypto";
import http2, { type ClientHttp2Session, type ClientHttp2Stream } from "node:http2";
import { buildAppleAppSiteAssociation } from "./apple-app-site-association.ts";
import { ALERT_WORDS, alertWords } from "./apns-copy.ts";
import { isUuid } from "./error-monitoring-policy.ts";
import { isPushToken } from "./push-token-rule.ts";

export type ApnsEnvironment = "production" | "sandbox";
export type ApnsTarget = { deviceId: string; token: string; environment: ApnsEnvironment };
/** callerBody is what the caller would say. It goes no further unless it is one of the safe sentences in apns-copy.ts. correlationId is for our own delivery log, and Apple never gets it. */
export type ApnsAlert = { type: string; callerBody: string; organizationId: string | null; urgency: "routine" | "important" | "critical"; correlationId: string };
/** gone: the phone's token is dead. busy: Apple can't take it now. refused: our key or settings are wrong. off: Apple push is not turned on for this server. */
export type ApnsOutcome = { ok: true; apnsId: string } | { ok: false; reason: "gone" | "busy" | "refused" | "unreachable" | "off"; status?: number };
/** Only unit tests pass these. */
export type ApnsOptions = {
  connect?: (host: string) => ClientHttp2Session;
  now?: () => number;
  timeouts?: { connectMs: number; answerMs: number };
  report?: (error: Error) => Promise<void>;
};
export type ApnsEnv = Record<string, string | undefined>;

const HOSTS: Record<ApnsEnvironment, string> = { production: "api.push.apple.com", sandbox: "api.sandbox.push.apple.com" };
/** Together less than the 10 seconds the app waits for an answer, because some alerts are sent inside a request. */
const TIMEOUTS = { connectMs: 3_000, answerMs: 5_000 };
/** Apple refuses a provider token older than an hour, and slows down anyone who makes them too often. */
const PROVIDER_TOKEN_MS = 50 * 60_000;
/** Signing again at once after a refusal would be one new provider token for each alert. */
const AFTER_REFUSAL_MS = 60_000;
/** The network can drop a quiet connection without either end hearing of it, and the next alert would wait on it for nothing. */
const QUIET_CONNECTION_MS = 5 * 60_000;
/** One ride can cause several alerts in a row, and each would wait again for a connection that can't be made. */
const AFTER_FAILED_CONNECT_MS = 30_000;
const REPORT_EVERY_MS = 60 * 60_000;
const HOUR_SECONDS = 60 * 60;
const KEY_ID = /^[A-Z0-9]{10}$/;

// Settings

type Config = { keyId: string; key: crypto.KeyObject; teamId: string; bundleId: string };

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

  const problems: string[] = [];
  // Only a space or line break around it is forgiven. Any other typo leaves it off.
  if (env.APNS_MODE?.trim() !== "on") problems.push("APNS_MODE is not on.");
  if (!KEY_ID.test(keyId)) problems.push("APNS_KEY_ID is missing or is not 10 capital letters and digits.");
  if (!key) problems.push("APNS_PRIVATE_KEY is missing or is not a P-256 private key in PEM form.");
  if (!appId) problems.push("APPLE_TEAM_ID or IOS_BUNDLE_ID is missing or badly formed.");
  if (problems.length || !key || !appId) return { config: null, problems };
  const dot = appId.indexOf(".");
  return { config: { keyId, key, teamId: appId.slice(0, dot), bundleId: appId.slice(dot + 1) }, problems };
}

/** Why Apple push is off, in plain words that never hold a setting's value. Empty when it's on. */
export function apnsProblems(env: ApnsEnv): string[] {
  return readConfig(env).problems;
}

export function apnsMode(env: ApnsEnv = process.env): "on" | "off" {
  return readConfig(env).config ? "on" : "off";
}

// The provider token

type ProviderToken = { config: Config; jwt: string; madeAt: number } | { config: Config; jwt: null; refusedAt: number };
/** One for each host, because a key can be good in one of Apple's environments and refused in the other. */
const providerTokens = new Map<string, ProviderToken>();

const sameKey = (one: Config, other: Config) => one.keyId === other.keyId && one.teamId === other.teamId && one.key.equals(other.key);
/** A clock that was set back doesn't count as within. */
const within = (since: number, now: number, ms: number) => now >= since && now - since < ms;

/** The token to send with, made when it's needed. Null for a minute after Apple refused the last one. */
function providerToken(host: string, config: Config, now: number): string | null {
  const last = providerTokens.get(host);
  if (last && sameKey(last.config, config)) {
    if (last.jwt === null) {
      if (within(last.refusedAt, now, AFTER_REFUSAL_MS)) return null;
    } else if (within(last.madeAt, now, PROVIDER_TOKEN_MS)) return last.jwt;
  }
  const encode = (part: object) => Buffer.from(JSON.stringify(part)).toString("base64url");
  const unsigned = `${encode({ alg: "ES256", kid: config.keyId })}.${encode({ iss: config.teamId, iat: Math.floor(now / 1000) })}`;
  const signature = crypto.sign("sha256", Buffer.from(unsigned), { key: config.key, dsaEncoding: "ieee-p1363" }).toString("base64url");
  const jwt = `${unsigned}.${signature}`;
  providerTokens.set(host, { config, jwt, madeAt: now });
  return jwt;
}

// The connection

type Waiting = { stream: ClientHttp2Stream; giveUp: () => void };
/** lastHeard is when Apple last answered on it, or when it was opened. */
type Connection = { session: ClientHttp2Session; ready: Promise<boolean>; waiting: Set<Waiting>; lastHeard: number };
const connections = new Map<string, Connection>();
/** When a connection to each host last couldn't be made. Any answer from it clears this. */
const connectFailedAt = new Map<string, number>();

/**
 * The open connection to a host, or a new one when there is none or it has been quiet too long. It's ready once Apple has said how many
 * alerts it may carry at once, which is one at first. Node holds back the rest, but only
 * when it knows the limit. `ready` is false when that didn't happen in time.
 */
function connectionTo(host: string, connect: (host: string) => ClientHttp2Session, timeouts: { connectMs: number; answerMs: number }, now: number): Connection {
  const open = connections.get(host);
  if (open && !open.session.closed && !open.session.destroyed) {
    if (within(open.lastHeard, now, QUIET_CONNECTION_MS)) return open;
    retire(host, open, timeouts.answerMs);
  }
  const session = connect(host);
  const ready = new Promise<boolean>((resolve) => {
    const timer = setTimeout(() => { resolve(false); session.destroy(); }, timeouts.connectMs);
    const opened = (answer: boolean) => { clearTimeout(timer); resolve(answer); };
    session.once("remoteSettings", () => opened(true));
    session.once("error", () => opened(false));
    session.once("close", () => opened(false));
  });
  const connection: Connection = { session, ready, waiting: new Set(), lastHeard: now };
  const forget = () => { if (connections.get(host) === connection) connections.delete(host); };
  session.on("error", forget);
  session.on("close", forget);
  session.on("goaway", (_code: number, lastStreamId: number) => {
    forget();
    // Apple never looked at the ones after this, so no answer is coming.
    for (const { stream, giveUp } of [...connection.waiting]) if (stream.id === undefined || stream.id > lastStreamId) giveUp();
    session.close();
  });
  // A connection that's only waiting must not keep the server running when it wants to stop.
  session.unref();
  connections.set(host, connection);
  return connection;
}

/** Stops using a connection that may be dead, or whose provider token was refused. New alerts get a new one, and alerts still waiting on this one get their full time. */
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
function ask({ session, waiting }: Connection, headers: http2.OutgoingHttpHeaders, body: string, answerMs: number, timedOut: () => void): Promise<Answer | null> {
  return new Promise((resolve) => {
    const stream = session.request(headers);
    let status: number | null = null;
    let apnsId: string | null = null;
    let text = "";
    const settle = () => {
      clearTimeout(timer);
      waiting.delete(entry);
      resolve(status === null ? null : { status, reason: reasonIn(text), apnsId });
    };
    const giveUp = () => {
      settle();
      stream.close(http2.constants.NGHTTP2_CANCEL);
    };
    const entry = { stream, giveUp };
    waiting.add(entry);
    const timer = setTimeout(() => { giveUp(); timedOut(); }, answerMs);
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

/** When each host and reason was last reported. An alert Apple accepts doesn't clear it, or one bad phone among good ones would report every time. */
const reportedAt = new Map<string, number>();

async function reportToMonitoring(error: Error) {
  const { recordApplicationError } = await import("@/lib/error-monitoring");
  await recordApplicationError(error, { routePath: "apns" });
}

function noteRefusal(host: string, { status, reason }: Answer, now: number, report: (error: Error) => Promise<void>) {
  // Apple's reasons are one plain word. Anything else could quote what we sent, so it isn't repeated.
  const why = reason !== null && /^[A-Za-z]{1,40}$/.test(reason) ? reason : `status ${status}`;
  const last = reportedAt.get(`${host} ${why}`);
  if (last !== undefined && within(last, now, REPORT_EVERY_MS)) return;
  reportedAt.set(`${host} ${why}`, now);
  // Not waited for. A report must never slow down or change an answer.
  void report(new Error(`Apple refused an alert (${why}). Check the APNS settings, APPLE_TEAM_ID and IOS_BUNDLE_ID.`)).catch(() => {});
}

function meaningOf({ status, reason, apnsId }: Answer, sentId: string): ApnsOutcome {
  if (status === 200) return { ok: true, apnsId: apnsId ?? sentId };
  // Only these two say the phone's token is dead, and it's cleared for them. A topic error is about our bundle ID.
  if (status === 410 || (status === 400 && reason === "BadDeviceToken")) return { ok: false, reason: "gone", status };
  if (status === 429 || status >= 500) return { ok: false, reason: "busy", status };
  return { ok: false, reason: "refused", status };
}

export async function sendApns(target: ApnsTarget, alert: ApnsAlert, options: ApnsOptions = {}): Promise<ApnsOutcome> {
  const { connect = (host) => http2.connect(`https://${host}`), now = Date.now, timeouts = TIMEOUTS, report = reportToMonitoring } = options;
  const { config } = readConfig(process.env);
  if (!config) return { ok: false, reason: "off" };
  // These could never be delivered, and a token goes into the address of the request, so nothing odd gets that far.
  if (!Object.hasOwn(HOSTS, target.environment) || !isPushToken(target.token)) return { ok: false, reason: "gone" };
  // A token only works in the environment it came from. In the other one Apple calls it bad, like a dead one.
  const host = HOSTS[target.environment];
  const failedAt = connectFailedAt.get(host);
  if (failedAt !== undefined && within(failedAt, now(), AFTER_FAILED_CONNECT_MS)) return { ok: false, reason: "unreachable" };
  let connected = false;
  try {
    // Before connecting, so that waiting out a refusal doesn't open a connection.
    if (!providerToken(host, config, now())) return { ok: false, reason: "refused" };
    const connection = connectionTo(host, connect, timeouts, now());
    connected = await connection.ready;
    if (!connected) {
      connectFailedAt.set(host, now());
      return { ok: false, reason: "unreachable" };
    }
    // Again, because another alert may have been refused while this one waited to connect.
    const jwt = providerToken(host, config, now());
    if (!jwt) return { ok: false, reason: "refused" };
    // Apple's ID for this one alert to this one phone.
    const apnsId = crypto.randomUUID();
    const headers = {
      ":method": "POST",
      ":path": `/3/device/${target.token}`,
      authorization: `bearer ${jwt}`,
      "apns-topic": config.bundleId,
      "apns-push-type": "alert",
      "apns-priority": "10",
      "apns-expiration": String(Math.floor(now() / 1000) + (alert.urgency === "routine" ? 24 : 1) * HOUR_SECONDS),
      "apns-id": apnsId,
    };
    // Everything from the caller is checked against a list or a shape here, so none of it can be about somebody.
    const { title, body: words } = alertWords(alert.type, alert.callerBody);
    const type = Object.hasOwn(ALERT_WORDS, alert.type) ? alert.type : "other";
    const organizationId = alert.organizationId !== null && isUuid(alert.organizationId) ? alert.organizationId : null;
    const body = JSON.stringify({ aps: { alert: { title, body: words }, sound: "default" }, t: type, o: organizationId });
    const answer = await ask(connection, headers, body, timeouts.answerMs, () => retire(host, connection, timeouts.answerMs));
    // This alert is lost, but Apple could be reached, so the next one isn't held up. Some alerts are never tried again.
    if (!answer) return { ok: false, reason: "unreachable" };
    connection.lastHeard = now();
    connectFailedAt.delete(host);
    const outcome = meaningOf(answer, apnsId);
    if (!outcome.ok && outcome.reason === "refused") {
      // Only the token that was refused. Another alert may have made a newer one since.
      if (answer.status === 403 && providerTokens.get(host)?.jwt === jwt) {
        providerTokens.set(host, { config, jwt: null, refusedAt: now() });
        // Apple allows one new provider token every 20 minutes on a connection, so the next one goes out on its own.
        retire(host, connection, timeouts.answerMs);
      }
      noteRefusal(host, answer, now(), report);
    }
    return outcome;
  } catch {
    // The error could quote a header, so it goes no further.
    if (!connected) connectFailedAt.set(host, now());
    return { ok: false, reason: "unreachable" };
  }
}
