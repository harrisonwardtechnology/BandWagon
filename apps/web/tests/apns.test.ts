import assert from "node:assert/strict";
import crypto from "node:crypto";
import { readFile } from "node:fs/promises";
import http2 from "node:http2";
import net, { type AddressInfo } from "node:net";
import test, { type TestContext } from "node:test";
import { inspect } from "node:util";
import { apnsMode, apnsProblems, sendApns, type ApnsAlert } from "../src/lib/apns.ts";

const TEAM = "ABCDE12345";
const KEY_ID = "KEY1234567";
const BUNDLE = "club.bandwagon.app";
const DEVICE_TOKEN = "0123456789abcdef".repeat(4);
/** Each test gets a day of its own, so what the sender remembers by the clock from one test can't reach another. */
let nextDay = Date.UTC(2026, 0, 1, 12);
const MINUTE = 60_000;
/** How long Apple is left alone after a connection to it couldn't be made. */
const PAUSE = 30_000;

const target = { deviceId: "00000000-0000-4000-8000-000000000001", token: DEVICE_TOKEN, environment: "production" as const };
const alert: ApnsAlert = {
  type: "driver_arriving",
  callerBody: "Your driver has arrived.",
  organizationId: "00000000-0000-4000-8000-000000000002",
  urgency: "critical",
  correlationId: "00000000-0000-4000-8000-000000000003",
};

/** A throwaway key, made for one test. */
function makeKey(namedCurve = "prime256v1") {
  const { privateKey, publicKey } = crypto.generateKeyPairSync("ec", { namedCurve });
  return { pem: privateKey.export({ type: "pkcs8", format: "pem" }).toString(), publicKey };
}

const settings = (pem: string) => ({ APNS_MODE: "on", APNS_KEY_ID: KEY_ID, APNS_PRIVATE_KEY: pem, APPLE_TEAM_ID: TEAM, IOS_BUNDLE_ID: BUNDLE });

type Seen = { headers: http2.IncomingHttpHeaders; body: string };
type Reply = (stream: http2.ServerHttp2Stream, seen: Seen) => void;
const answer = (status: number, reason?: string): Reply => (stream) => {
  stream.respond({ ":status": status, "apns-id": "apple-made-this" });
  stream.end(reason ? JSON.stringify({ reason }) : undefined);
};

/** Stands in for Apple, with the settings on. Afterwards nothing is left open, and no output held a secret. */
async function fakeApple(t: TestContext, extra: Record<string, string> = {}, serverSettings: http2.Settings = {}) {
  const key = makeKey();
  const savedEnv = { ...process.env };
  Object.assign(process.env, settings(key.pem), extra);

  const output: string[] = [];
  const methods = ["log", "info", "warn", "error", "debug", "trace"] as const;
  const savedConsole = methods.map((method) => console[method]);
  for (const method of methods) console[method] = (...args: unknown[]) => { output.push(args.map((arg) => inspect(arg, { depth: 10 })).join(" ")); };

  const seen: Seen[] = [];
  const hosts: string[] = [];
  const reports: Error[] = [];
  const clients: http2.ClientHttp2Session[] = [];
  const serverSessions: http2.ServerHttp2Session[] = [];
  const start = nextDay;
  nextDay += 24 * 60 * MINUTE;
  const state = { now: start, reply: answer(200) };
  const server = http2.createServer({ settings: serverSettings });
  server.on("session", (session) => { serverSessions.push(session); session.on("error", () => {}); });
  server.on("stream", (stream, headers) => {
    let body = "";
    stream.setEncoding("utf8");
    stream.on("error", () => {});
    stream.on("data", (chunk) => { body += chunk; });
    stream.on("end", () => { const request = { headers, body }; seen.push(request); state.reply(stream, request); });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;

  const options = {
    connect(host: string) {
      hosts.push(host);
      const session = http2.connect(`http://127.0.0.1:${port}`);
      clients.push(session);
      return session;
    },
    now: () => state.now,
    timeouts: { connectMs: 1000, answerMs: 1000 },
    report: async (error: Error) => { reports.push(error); },
  };
  const send = (change: Partial<ApnsAlert> = {}, more: Parameters<typeof sendApns>[2] = {}) => sendApns(target, { ...alert, ...change }, { ...options, ...more });

  t.after(async () => {
    for (const session of [...clients, ...serverSessions]) session.destroy();
    await new Promise((resolve) => server.close(resolve));
    methods.forEach((method, index) => { console[method] = savedConsole[index]; });
    process.env = savedEnv;
    const said = [...output, ...reports.map((error) => inspect(error))].join("\n");
    const jwts = seen.map(({ headers }) => String(headers.authorization).replace("bearer ", ""));
    for (const secret of [DEVICE_TOKEN, key.pem, key.pem.split("\n")[1], ...jwts]) assert.ok(!said.includes(secret), "a secret was written out");
    // Node prints its own warnings, about loading a test file, through console too.
    assert.deepEqual(output.filter((line) => !/^["'`]?\(node:\d+\)/.test(line)), [], "the sender writes nothing to the log");
  });
  return { key, start, seen, hosts, reports, state, options, send, serverSessions };
}

const jwtOf = (seen: Seen) => String(seen.headers.authorization).replace("bearer ", "");
const decoded = (part: string) => JSON.parse(Buffer.from(part, "base64url").toString("utf8"));

test("Apple push is off until every setting is there and well formed", () => {
  const { pem } = makeKey();
  const good = settings(pem);
  assert.equal(apnsMode(good), "on");
  assert.deepEqual(apnsProblems(good), []);
  // The way a PEM looks after being pasted into a one-line setting.
  assert.equal(apnsMode({ ...good, APNS_PRIVATE_KEY: pem.trim().replaceAll("\n", "\\n") }), "on");

  // A space or a line break around it is easy to paste in and hard to see.
  for (const mode of ["on ", " on", "on\n"]) assert.equal(apnsMode({ ...good, APNS_MODE: mode }), "on");

  assert.equal(apnsMode({}), "off");
  const rsa = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey.export({ type: "pkcs8", format: "pem" }).toString();
  const publicPem = crypto.createPublicKey(pem).export({ type: "spki", format: "pem" }).toString();
  const wrong: [string, (string | undefined)[]][] = [
    ["APNS_MODE", [undefined, "", " ", "On", "o n", "true"]],
    ["APNS_KEY_ID", [undefined, "", "key1234567", "KEY123456", "KEY12345678"]],
    ["APNS_PRIVATE_KEY", [undefined, "", "not a key", pem.slice(0, 80), rsa, publicPem, makeKey("secp384r1").pem]],
    ["APPLE_TEAM_ID", [undefined, "", "abcde12345", "ABCDE1234"]],
    ["IOS_BUNDLE_ID", [undefined, "", "club bandwagon"]],
  ];
  for (const [name, values] of wrong) {
    for (const value of values) {
      const env = { ...good, [name]: value };
      assert.equal(apnsMode(env), "off", `${name} ${value?.slice(0, 12)}`);
      const problems = apnsProblems(env);
      assert.equal(problems.length, 1, problems.join());
      assert.match(problems[0], new RegExp(name));
      if (value && name !== "APNS_MODE") assert.ok(!problems[0].includes(value), "a problem never repeats the setting");
    }
  }
});

test("an alert is one request with exactly these headers and this body", async (t) => {
  const apple = await fakeApple(t);
  assert.deepEqual(await apple.send(), { ok: true, apnsId: "apple-made-this" });
  assert.deepEqual(apple.hosts, ["api.push.apple.com"]);
  assert.equal(apple.seen.length, 1);
  const { headers, body } = apple.seen[0];
  const { ":authority": _authority, ":scheme": _scheme, authorization, ...rest } = headers;
  assert.match(String(authorization), /^bearer [\w-]+\.[\w-]+\.[\w-]+$/);
  assert.deepEqual(Object.fromEntries(Object.entries(rest)), {
    ":method": "POST",
    ":path": `/3/device/${DEVICE_TOKEN}`,
    "apns-topic": BUNDLE,
    "apns-push-type": "alert",
    "apns-priority": "10",
    "apns-expiration": String(apple.start / 1000 + 3600),
    "apns-id": headers["apns-id"],
  });
  assert.equal(body, JSON.stringify({ aps: { alert: { title: "Driver Update", body: "Your driver has arrived." }, sound: "default" }, t: alert.type, o: alert.organizationId }));
});

test("a routine alert waits a day for the phone, the others an hour", async (t) => {
  const apple = await fakeApple(t);
  apple.state.now = apple.start + 999;
  for (const urgency of ["routine", "important", "critical"] as const) await apple.send({ urgency });
  assert.deepEqual(apple.seen.map(({ headers }) => Number(headers["apns-expiration"]) - apple.start / 1000), [24 * 3600, 3600, 3600]);
});

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

test("every send has an ID of its own, and the correlation ID never leaves", async (t) => {
  const apple = await fakeApple(t);
  await Promise.all([apple.send(), apple.send(), apple.send({ correlationId: "ride-reminder:1" })]);
  const ids = apple.seen.map(({ headers }) => String(headers["apns-id"]));
  for (const id of ids) assert.match(id, UUID);
  assert.equal(new Set(ids).size, 3);
  assert.doesNotMatch(JSON.stringify(apple.seen), new RegExp(`${alert.correlationId}|ride-reminder`));
});

test("the ID is the one Apple repeats, or the one that was sent when it doesn't", async (t) => {
  const apple = await fakeApple(t);
  assert.deepEqual(await apple.send(), { ok: true, apnsId: "apple-made-this" });
  apple.state.reply = (stream) => { stream.respond({ ":status": 200 }); stream.end(); };
  assert.deepEqual(await apple.send(), { ok: true, apnsId: apple.seen[1].headers["apns-id"] });
});

test("an alert can have no community", async (t) => {
  const apple = await fakeApple(t);
  await apple.send({ organizationId: null });
  assert.equal(JSON.parse(apple.seen[0].body).o, null);
});

test("a new connection waits to hear how many alerts it may carry at once", async (t) => {
  // Apple allows one until it has seen a good provider token.
  const apple = await fakeApple(t, {}, { maxConcurrentStreams: 1 });
  const outcomes = await Promise.all([1, 2, 3].map(() => apple.send()));
  assert.deepEqual(outcomes.map((outcome) => outcome.ok), [true, true, true]);
  assert.equal(apple.hosts.length, 1);
});

test("a connection that opens and then says nothing is unreachable", async (t) => {
  const apple = await fakeApple(t);
  const silent = net.createServer((socket) => { socket.on("error", () => {}); t.after(() => socket.destroy()); });
  await new Promise<void>((resolve) => silent.listen(0, "127.0.0.1", resolve));
  t.after(() => silent.close());
  const connect = () => http2.connect(`http://127.0.0.1:${(silent.address() as AddressInfo).port}`);
  const startedAt = performance.now();
  assert.deepEqual(await apple.send({}, { connect, timeouts: { connectMs: 60, answerMs: 1000 } }), { ok: false, reason: "unreachable" });
  assert.ok(performance.now() - startedAt < 900, "it only got the time a connection gets");
});

test("Apple gets 3 seconds to connect and 5 to answer, so a request is done before the app gives up at 10", async () => {
  const source = await readFile(new URL("../src/lib/apns.ts", import.meta.url), "utf8");
  assert.match(source, /const TIMEOUTS = \{ connectMs: 3_000, answerMs: 5_000 \};/);
});

test("the provider token is an ES256 JWT that our key signed", async (t) => {
  const apple = await fakeApple(t);
  await apple.send();
  const [header, claims, signature] = jwtOf(apple.seen[0]).split(".");
  assert.deepEqual(decoded(header), { alg: "ES256", kid: KEY_ID });
  assert.deepEqual(decoded(claims), { iss: TEAM, iat: apple.start / 1000 });
  assert.ok(crypto.verify("sha256", Buffer.from(`${header}.${claims}`), { key: apple.key.publicKey, dsaEncoding: "ieee-p1363" }, Buffer.from(signature, "base64url")));
});

test("one provider token is used for 50 minutes, on a new connection too", async (t) => {
  const apple = await fakeApple(t);
  await Promise.all([apple.send(), apple.send()]);
  apple.state.now = apple.start + 50 * MINUTE - 1;
  await apple.send();
  assert.equal(new Set(apple.seen.map(jwtOf)).size, 1);
  apple.state.now = apple.start + 50 * MINUTE;
  await apple.send();
  assert.notEqual(jwtOf(apple.seen[3]), jwtOf(apple.seen[0]));
  assert.equal(decoded(jwtOf(apple.seen[3]).split(".")[1]).iat, apple.start / 1000 + 3000);
  assert.equal(apple.hosts.length, 2);
});

test("each of Apple's answers has one meaning", async (t) => {
  const apple = await fakeApple(t);
  const meanings: [number, string | undefined, string][] = [
    [410, "Unregistered", "gone"],
    [410, undefined, "gone"],
    [400, "BadDeviceToken", "gone"],
    [429, "TooManyRequests", "busy"],
    [500, "InternalServerError", "busy"],
    [503, undefined, "busy"],
    // The topic is our bundle ID, so these are the server's fault. The phone must keep its token.
    [400, "DeviceTokenNotForTopic", "refused"],
    [400, "BadTopic", "refused"],
    [400, "TopicDisallowed", "refused"],
    [400, "MissingTopic", "refused"],
    [400, "BadExpirationDate", "refused"],
    [400, "PayloadTooLarge", "refused"],
    [413, "PayloadTooLarge", "refused"],
    // Only a 400 with this reason is about the phone. A 403 is about our key, whatever it says.
    [403, "BadDeviceToken", "refused"],
  ];
  for (const [status, reason, meaning] of meanings) {
    apple.state.reply = answer(status, reason);
    assert.deepEqual(await apple.send(), { ok: false, reason: meaning, status }, `${status} ${reason}`);
  }
  // The wait after a 403.
  apple.state.now += MINUTE;
  apple.state.reply = (stream) => { stream.respond({ ":status": 400 }); stream.end("not json"); };
  assert.deepEqual(await apple.send(), { ok: false, reason: "refused", status: 400 });
  apple.state.reply = answer(200);
  await apple.send();
});

test("after a 403 a new provider token waits 60 seconds, and Apple isn't asked before then", async (t) => {
  const apple = await fakeApple(t);
  await apple.send();
  apple.state.now += 1000;
  apple.state.reply = answer(403, "ExpiredProviderToken");
  assert.deepEqual(await apple.send(), { ok: false, reason: "refused", status: 403 });
  const refusedAt = apple.state.now;
  apple.state.reply = answer(200);
  for (const later of [0, 1000, 59_999]) {
    apple.state.now = refusedAt + later;
    assert.deepEqual(await apple.send(), { ok: false, reason: "refused" }, `${later}`);
  }
  assert.equal(apple.seen.length, 2);
  apple.state.now = refusedAt + 60_000;
  assert.equal((await apple.send()).ok, true);
  assert.notEqual(jwtOf(apple.seen[2]), jwtOf(apple.seen[1]));
  assert.equal(apple.reports.length, 1);
  // Apple allows one new provider token every 20 minutes on a connection, so this one has its own.
  assert.equal(apple.hosts.length, 2);
  assert.ok(apple.serverSessions[0].closed || apple.serverSessions[0].destroyed);
});

test("a connection is used again until Apple has been quiet on it for 5 minutes", async (t) => {
  const apple = await fakeApple(t);
  await apple.send();
  // Each answer starts the 5 minutes again.
  for (let round = 0; round < 3; round += 1) {
    apple.state.now += 5 * MINUTE - 1;
    assert.equal((await apple.send()).ok, true);
  }
  assert.equal(apple.hosts.length, 1);
  apple.state.now += 5 * MINUTE + 1;
  assert.deepEqual((await Promise.all([apple.send(), apple.send()])).map((outcome) => outcome.ok), [true, true]);
  assert.equal(apple.hosts.length, 2);
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.ok(apple.serverSessions[0].closed || apple.serverSessions[0].destroyed, "the old one isn't left open");
  assert.equal(apple.serverSessions[1].closed, false);
});

test("after a connection to Apple can't be made it isn't tried for 30 seconds, and only that Apple service", async (t) => {
  const apple = await fakeApple(t);
  let tries = 0;
  const connect = () => { tries += 1; return http2.connect("http://127.0.0.1:1"); };
  assert.deepEqual(await apple.send({}, { connect }), { ok: false, reason: "unreachable" });
  for (const later of [0, 1000, PAUSE - 1]) {
    apple.state.now = apple.start + later;
    assert.deepEqual(await apple.send({}, { connect }), { ok: false, reason: "unreachable" }, `${later}`);
  }
  assert.equal(tries, 1);
  assert.equal((await sendApns({ ...target, environment: "sandbox" }, alert, apple.options)).ok, true);
  assert.deepEqual(apple.hosts, ["api.sandbox.push.apple.com"]);
  // The alerts that were skipped didn't make the wait longer.
  apple.state.now = apple.start + PAUSE;
  assert.deepEqual(await apple.send({}, { connect }), { ok: false, reason: "unreachable" });
  assert.equal(tries, 2);
  apple.state.now += PAUSE;
  assert.equal((await apple.send()).ok, true);
  assert.equal((await apple.send()).ok, true);
});

test("a connection that opens and then says nothing starts the 30 seconds", async (t) => {
  const apple = await fakeApple(t);
  const silent = net.createServer((socket) => { socket.on("error", () => {}); t.after(() => socket.destroy()); });
  await new Promise<void>((resolve) => silent.listen(0, "127.0.0.1", resolve));
  t.after(() => silent.close());
  const connect = () => http2.connect(`http://127.0.0.1:${(silent.address() as AddressInfo).port}`);
  assert.deepEqual(await apple.send({}, { connect, timeouts: { connectMs: 60, answerMs: 1000 } }), { ok: false, reason: "unreachable" });
  assert.deepEqual(await apple.send(), { ok: false, reason: "unreachable" });
  assert.deepEqual(apple.hosts, []);
});

test("one lost answer costs one alert, and the next one connects again at once", async (t) => {
  const apple = await fakeApple(t);
  apple.state.reply = () => {};
  assert.deepEqual(await apple.send({}, { timeouts: { connectMs: 1000, answerMs: 60 } }), { ok: false, reason: "unreachable" });
  apple.state.reply = answer(200);
  assert.equal((await apple.send()).ok, true);
  assert.deepEqual([apple.hosts.length, apple.seen.length], [2, 2]);
});

test("an answer that's given up on after another alert got through holds nothing up", async (t) => {
  const apple = await fakeApple(t);
  let arrive = () => {};
  const arrived = new Promise<void>((resolve) => { arrive = resolve; });
  apple.state.reply = () => arrive();
  const lost = apple.send({}, { timeouts: { connectMs: 1000, answerMs: 200 } });
  await arrived;
  apple.state.reply = answer(200);
  assert.equal((await apple.send()).ok, true);
  assert.deepEqual(await lost, { ok: false, reason: "unreachable" });
  assert.equal((await apple.send()).ok, true);
  assert.equal(apple.hosts.length, 2);
});

test("an alert Apple accepts ends the 30 seconds early", async (t) => {
  const apple = await fakeApple(t);
  let accept = () => {};
  const arrived = new Promise<void>((resolve) => {
    apple.state.reply = (stream, seen) => { accept = () => answer(200)(stream, seen); resolve(); };
  });
  const waiting = apple.send();
  await arrived;
  // The next alert needs another connection, and that one fails.
  apple.serverSessions[0].goaway(http2.constants.NGHTTP2_NO_ERROR, 1);
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.deepEqual(await apple.send({}, { connect: () => { throw new Error("no network"); } }), { ok: false, reason: "unreachable" });
  assert.equal((await apple.send()).ok, false);
  accept();
  assert.equal((await waiting).ok, true);
  apple.state.reply = answer(200);
  assert.equal((await apple.send()).ok, true);
});

test("a wait for a new provider token opens no connection", async (t) => {
  const apple = await fakeApple(t);
  apple.state.reply = answer(403, "InvalidProviderToken");
  await apple.send();
  apple.serverSessions[0].destroy();
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.deepEqual(await apple.send(), { ok: false, reason: "refused" });
  assert.equal(apple.hosts.length, 1);
});

test("a key that only works in one of Apple's environments still works there", async (t) => {
  const apple = await fakeApple(t);
  apple.state.reply = answer(403, "BadEnvironmentKeyInToken");
  assert.deepEqual(await sendApns({ ...target, environment: "sandbox" }, alert, apple.options), { ok: false, reason: "refused", status: 403 });
  apple.state.reply = answer(200);
  assert.equal((await apple.send()).ok, true);
});

test("one badly matched phone among good ones is one report an hour", async (t) => {
  const apple = await fakeApple(t);
  const refusedThenAccepted = async (reason: string) => {
    apple.state.reply = answer(400, reason);
    await apple.send();
    apple.state.reply = answer(200);
    assert.equal((await apple.send()).ok, true);
  };
  for (let round = 0; round < 5; round += 1) await refusedThenAccepted("DeviceTokenNotForTopic");
  assert.equal(apple.reports.length, 1);
  // Another reason is another problem.
  await refusedThenAccepted("BadTopic");
  assert.equal(apple.reports.length, 2);
  apple.state.now = apple.start + 60 * MINUTE - 1;
  await refusedThenAccepted("DeviceTokenNotForTopic");
  assert.equal(apple.reports.length, 2);
  apple.state.now = apple.start + 60 * MINUTE;
  await refusedThenAccepted("DeviceTokenNotForTopic");
  assert.equal(apple.reports.length, 3);
});

test("a 403 for an old provider token leaves a newer one alone", async (t) => {
  const apple = await fakeApple(t);
  let refuse = () => {};
  const arrived = new Promise<void>((resolve) => {
    apple.state.reply = (stream, seen) => { refuse = () => answer(403, "ExpiredProviderToken")(stream, seen); resolve(); };
  });
  const old = apple.send();
  await arrived;
  apple.state.reply = answer(200);
  apple.state.now = apple.start + 51 * MINUTE;
  await apple.send();
  refuse();
  assert.equal((await old).ok, false);
  await apple.send();
  assert.equal(jwtOf(apple.seen[2]), jwtOf(apple.seen[1]));
});

test("a report that fails changes nothing", async (t) => {
  const apple = await fakeApple(t);
  apple.state.reply = answer(403);
  assert.deepEqual(await apple.send({}, { report: async () => { throw new Error("no database"); } }), { ok: false, reason: "refused", status: 403 });
  apple.state.reply = answer(200);
  await apple.send();
});

test("a server that never answers is unreachable, and the next alert gets a new connection", async (t) => {
  const apple = await fakeApple(t);
  let cancelled: Promise<number> | undefined;
  apple.state.reply = (stream) => { cancelled = new Promise((resolve) => stream.on("close", () => resolve(stream.rstCode))); };
  const startedAt = performance.now();
  assert.deepEqual(await apple.send({}, { timeouts: { connectMs: 1000, answerMs: 60 } }), { ok: false, reason: "unreachable" });
  assert.ok(performance.now() - startedAt < 900);
  assert.equal(await cancelled, http2.constants.NGHTTP2_CANCEL);
  apple.state.reply = answer(200);
  assert.equal((await apple.send()).ok, true);
  assert.equal(apple.hosts.length, 2);
  assert.deepEqual(apple.reports, []);
});

test("a connection that never opens is unreachable", async (t) => {
  const apple = await fakeApple(t);
  // The name lookup never answers, so the socket stays in "connecting".
  const connect = () => http2.connect("http://apple.invalid", { createConnection: () => net.connect({ host: "apple.invalid", port: 80, lookup: () => {} }) });
  const both = Promise.all([1, 2].map(() => apple.send({}, { connect, timeouts: { connectMs: 60, answerMs: 1000 } })));
  assert.deepEqual(await both, [{ ok: false, reason: "unreachable" }, { ok: false, reason: "unreachable" }]);
  assert.equal(apple.seen.length, 0);
  apple.state.now += PAUSE;
  assert.equal((await apple.send()).ok, true);
});

test("a refused connection, or one that can't be started, is unreachable", async (t) => {
  const apple = await fakeApple(t);
  assert.deepEqual(await apple.send({}, { connect: () => http2.connect("http://127.0.0.1:1") }), { ok: false, reason: "unreachable" });
  apple.state.now += PAUSE;
  assert.deepEqual(await apple.send({}, { connect: () => { throw new Error("no network"); } }), { ok: false, reason: "unreachable" });
  apple.state.now += PAUSE;
  assert.equal((await apple.send()).ok, true);
});

test("a connection Apple closes, resets or says goodbye on is replaced", async (t) => {
  const apple = await fakeApple(t);
  await apple.send();
  const goodbyes = [
    (session: http2.ServerHttp2Session) => session.goaway(http2.constants.NGHTTP2_NO_ERROR),
    (session: http2.ServerHttp2Session) => session.goaway(http2.constants.NGHTTP2_INTERNAL_ERROR),
    (session: http2.ServerHttp2Session) => session.close(),
    (session: http2.ServerHttp2Session) => session.destroy(),
  ];
  for (const [index, goodbye] of goodbyes.entries()) {
    goodbye(apple.serverSessions.at(-1)!);
    await new Promise((resolve) => setTimeout(resolve, 50));
    assert.equal((await apple.send()).ok, true, `goodbye ${index}`);
    assert.equal(apple.hosts.length, index + 2);
  }
  // In the middle of an alert.
  apple.state.reply = (stream) => stream.session!.destroy();
  assert.deepEqual(await apple.send(), { ok: false, reason: "unreachable" });
  apple.state.reply = answer(200);
  assert.equal((await apple.send()).ok, true);
});

test("an alert already on its way when Apple says goodbye still gets its answer", async (t) => {
  const apple = await fakeApple(t);
  let accept = () => {};
  const arrived = new Promise<void>((resolve) => {
    apple.state.reply = (stream, seen) => { accept = () => answer(200)(stream, seen); resolve(); };
  });
  const waiting = apple.send();
  await arrived;
  apple.serverSessions[0].goaway(http2.constants.NGHTTP2_NO_ERROR, 1);
  await new Promise((resolve) => setTimeout(resolve, 50));
  apple.state.reply = answer(200);
  assert.equal((await apple.send()).ok, true);
  assert.equal(apple.hosts.length, 2);
  accept();
  assert.equal((await waiting).ok, true);
});

test("a wrong topic is one report that names Apple's reason, and keeps the provider token", async (t) => {
  const apple = await fakeApple(t);
  for (const reason of ["DeviceTokenNotForTopic", "BadTopic", "TopicDisallowed", "MissingTopic"]) {
    apple.reports.length = 0;
    apple.state.reply = answer(400, reason);
    await apple.send();
    apple.state.now += 1000;
    await apple.send();
    assert.deepEqual(apple.reports.map((error) => error.message), [`Apple refused an alert (${reason}). Check the APNS settings, APPLE_TEAM_ID and IOS_BUNDLE_ID.`]);
    apple.state.reply = answer(200);
    await apple.send();
  }
  assert.equal(new Set(apple.seen.map(jwtOf)).size, 1);
});

test("a report never repeats an answer that isn't one plain word", async (t) => {
  const apple = await fakeApple(t);
  for (const reason of [undefined, `Bad token ${DEVICE_TOKEN}`, DEVICE_TOKEN, "a".repeat(41)]) {
    apple.reports.length = 0;
    apple.state.reply = answer(400, reason);
    await apple.send();
    assert.deepEqual(apple.reports.map((error) => error.message), ["Apple refused an alert (status 400). Check the APNS settings, APPLE_TEAM_ID and IOS_BUNDLE_ID."]);
    apple.state.now += 60 * MINUTE;
  }
});

test("each phone's own environment picks the host, with one connection for each", async (t) => {
  const apple = await fakeApple(t);
  const production = { ...target, environment: "production" as const };
  const sandbox = { ...target, environment: "sandbox" as const };
  assert.equal((await sendApns(production, alert, apple.options)).ok, true);
  assert.deepEqual(apple.hosts, ["api.push.apple.com"]);
  assert.equal((await sendApns(sandbox, alert, apple.options)).ok, true);
  assert.deepEqual(apple.hosts, ["api.push.apple.com", "api.sandbox.push.apple.com"]);
  for (const phone of [production, sandbox]) assert.equal((await sendApns(phone, alert, apple.options)).ok, true);
  assert.equal(apple.hosts.length, 2);
});

test("a token or environment that can't be Apple's is a dead one, and Apple is never asked", async (t) => {
  const apple = await fakeApple(t);
  const tokens = ["../../other?x=1#y", `${DEVICE_TOKEN}/x`, `${DEVICE_TOKEN}..`, `${DEVICE_TOKEN}?x=1`, `${DEVICE_TOKEN}\n`, DEVICE_TOKEN.toUpperCase(), DEVICE_TOKEN.slice(1), "a".repeat(201), ""];
  for (const token of tokens) assert.deepEqual(await sendApns({ ...target, token }, alert, apple.options), { ok: false, reason: "gone" }, token);
  for (const environment of ["development", "", "constructor", "__proto__", undefined]) {
    assert.deepEqual(await sendApns({ ...target, environment: environment as "production" }, alert, apple.options), { ok: false, reason: "gone" }, environment);
  }
  assert.deepEqual(apple.hosts, []);
  assert.deepEqual(apple.reports, []);
});

test("nothing a caller writes reaches Apple", async (t) => {
  const apple = await fakeApple(t);
  await apple.send({ type: "Juniper at 12 Sample Street", callerBody: "Juniper Example is waiting at 12 Sample Street.", organizationId: "Juniper's Carpool" });
  await apple.send({ type: "constructor" , callerBody: "Juniper Example", organizationId: null });
  await apple.send({ type: "reminder_1h", callerBody: "Juniper's ride to 12 Sample Street is about 1 hour away." });
  assert.deepEqual(apple.seen.map(({ body }) => body), [
    '{"aps":{"alert":{"title":"BandWagon","body":"You Have a New Alert. Open BandWagon to See It."},"sound":"default"},"t":"other","o":null}',
    '{"aps":{"alert":{"title":"BandWagon","body":"You Have a New Alert. Open BandWagon to See It."},"sound":"default"},"t":"other","o":null}',
    '{"aps":{"alert":{"title":"Ride Reminder","body":"You Have a Ride Soon. Open BandWagon to See When."},"sound":"default"},"t":"reminder_1h","o":"00000000-0000-4000-8000-000000000002"}',
  ]);
  assert.doesNotMatch(JSON.stringify(apple.seen), /Juniper|Sample/);
});

test("an answer that breaks off after its status still counts", async (t) => {
  const apple = await fakeApple(t);
  const quick = { timeouts: { connectMs: 1000, answerMs: 60 } };
  const sentId = () => apple.seen.at(-1)!.headers["apns-id"];
  const expected: [number, object | null][] = [
    // Apple took it, and the ID is the one that was sent.
    [200, null],
    [410, { ok: false, reason: "gone", status: 410 }],
    // Without a reason there's no telling that the token is bad, so it's kept.
    [400, { ok: false, reason: "refused", status: 400 }],
    [503, { ok: false, reason: "busy", status: 503 }],
  ];
  for (const [status, outcome] of expected) {
    apple.state.reply = (stream) => { stream.respond({ ":status": status }); setTimeout(() => stream.close(http2.constants.NGHTTP2_INTERNAL_ERROR), 10); };
    assert.deepEqual(await apple.send(), outcome ?? { ok: true, apnsId: sentId() }, `${status}, then a reset`);
    apple.state.reply = (stream) => { stream.respond({ ":status": status }); };
    assert.deepEqual(await apple.send({}, quick), outcome ?? { ok: true, apnsId: sentId() }, `${status}, then silence`);
  }
});

test("more alerts than Apple takes at once wait their turn on one connection", async (t) => {
  const apple = await fakeApple(t, {}, { maxConcurrentStreams: 2 });
  await apple.send();
  let open = 0;
  let most = 0;
  apple.state.reply = (stream, seen) => {
    most = Math.max(most, open += 1);
    setTimeout(() => { open -= 1; answer(200)(stream, seen); }, 5);
  };
  const outcomes = await Promise.all(Array.from({ length: 30 }, () => apple.send()));
  assert.ok(outcomes.every((outcome) => outcome.ok));
  assert.equal(apple.seen.length, 31);
  assert.equal(most, 2);
  assert.equal(apple.hosts.length, 1);
});

test("alerts Apple says it never looked at are unreachable at once", async (t) => {
  const apple = await fakeApple(t);
  // Node's server can't say "last stream 0", so this one writes the frames itself.
  const frame = (type: number, payload: Buffer) => {
    const head = Buffer.alloc(9);
    head.writeUIntBE(payload.length, 0, 3);
    head[3] = type;
    return Buffer.concat([head, payload]);
  };
  const sockets: net.Socket[] = [];
  const raw = net.createServer((socket) => {
    sockets.push(socket);
    socket.on("error", () => {});
    socket.write(frame(4, Buffer.alloc(0)));
    let received = "";
    socket.on("data", (chunk) => {
      received += chunk.toString("latin1");
      if (received.split('"aps"').length === 4) { received = ""; socket.write(frame(7, Buffer.alloc(8))); }
    });
  });
  await new Promise<void>((resolve) => raw.listen(0, "127.0.0.1", resolve));
  t.after(async () => { sockets.forEach((socket) => socket.destroy()); await new Promise((resolve) => raw.close(resolve)); });
  const connect = () => http2.connect(`http://127.0.0.1:${(raw.address() as AddressInfo).port}`);
  const startedAt = performance.now();
  const outcomes = await Promise.all([1, 2, 3].map(() => apple.send({}, { connect, timeouts: { connectMs: 1000, answerMs: 5000 } })));
  assert.deepEqual(outcomes, Array(3).fill({ ok: false, reason: "unreachable" }));
  assert.ok(performance.now() - startedAt < 1000);
  // Not tried again by itself, and the next alert gets a new connection.
  assert.equal(sockets.length, 1);
  assert.equal((await apple.send()).ok, true);
});

test("with Apple push off nothing is sent", async (t) => {
  const apple = await fakeApple(t, { APNS_MODE: "off" });
  assert.deepEqual(await apple.send(), { ok: false, reason: "off" });
  assert.deepEqual(apple.hosts, []);
});
