import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import test from "node:test";
import { createOutageWatch, createRedisGuard } from "../src/lib/api-v1/rate-limit.ts";
import { answerOnce, parseIdempotencyKey, type Claims } from "../src/lib/api-v1/repeats.ts";

process.env.AUTH_SECRET ||= "unit-test-only-auth-secret-of-32-characters";

const KEY = "k".repeat(16);
const badRequest = { name: "V1Problem", code: "bad_request" };
const unavailable = { name: "V1Problem", code: "unavailable" };

test("a key is 16 to 64 letters, digits, dashes and underscores", () => {
  assert.equal(parseIdempotencyKey(null), null);
  for (const key of [KEY, "A".repeat(64), "0b0c-9_aZ-0000-0000"]) assert.equal(parseIdempotencyKey(key), key);
  for (const key of ["", "k".repeat(15), "k".repeat(65), `${KEY} `, `${KEY}.`, `${KEY}, ${KEY}`, `${KEY}\n`, `${KEY}é`]) assert.throws(() => parseIdempotencyKey(key), badRequest, JSON.stringify(key));
});

/** answerOnce over a map in place of Redis, with a clock that only waiting moves. */
function setup() {
  const stored = new Map<string, string>();
  const state = { now: 1_000_000, down: false, reports: [] as unknown[], writes: 0, reads: 0, onWait: async () => {} };
  const up = () => { if (state.down) throw new Error("connect ECONNREFUSED"); };
  const claims: Claims = {
    async claim(name, mine) { up(); const held = stored.get(name); if (held === undefined) stored.set(name, mine); return held ?? null; },
    async settle(name, mine, answer) { up(); if (stored.get(name) !== mine) return; if (answer === null) stored.delete(name); else stored.set(name, answer); },
  };
  const now = () => state.now;
  const tools = { claims, guard: createRedisGuard({ now, outage: createOutageWatch() }), now, wait: async (ms: number) => { state.now += ms; await state.onWait(); } };
  const send = (more: Partial<Parameters<typeof answerOnce>[0]> = {}) => answerOnce({
    scope: ["account", "community", "POST", "/api/v1/ride-requests"], key: KEY, body: "{}",
    run: async (wrote) => { state.writes++; await wrote({ emailSent: true }); return { read: ++state.reads, emailSent: true }; },
    again: async (kept) => ({ read: ++state.reads, ...kept }),
    report: async (error) => { state.reports.push(error); },
    ...more,
  } as Parameters<typeof answerOnce>[0], tools);
  return { stored, state, send };
}

test("the same key and body write once, and the repeat reads again with what was kept", async () => {
  const { state, send } = setup();
  assert.deepEqual(await send(), { read: 1, emailSent: true });
  assert.deepEqual(await send(), { read: 2, emailSent: true });
  assert.equal(state.writes, 1);
});

test("the same key with another body is refused, while the first runs and after", async () => {
  const { state, send } = setup();
  await send({ run: async () => { state.writes++; await assert.rejects(send({ body: "[]" }), badRequest); return {}; } });
  await assert.rejects(send({ body: "[]" }), badRequest);
  assert.equal(state.writes, 1);
});

test("a key belongs to one account, community, method and path", async () => {
  const { state, send } = setup();
  const scopes = [["a", "c", "POST", "/x"], ["b", "c", "POST", "/x"], ["a", "d", "POST", "/x"], ["a", "c", "PUT", "/x"], ["a", "c", "POST", "/y"]] as const;
  for (const scope of scopes) await send({ scope });
  await send({ key: "j".repeat(16) });
  assert.equal(state.writes, 6);
});

test("a write that fails gives the key back", async () => {
  const { stored, state, send } = setup();
  const failure = new Error("refused");
  await assert.rejects(send({ run: async () => { throw failure; } }), (error) => error === failure);
  assert.equal(stored.size, 0);
  await send();
  assert.equal(state.writes, 1);
});

test("a write that was made keeps the key, even when the read after it fails", async () => {
  const { state, send } = setup();
  const failure = new Error("the read failed");
  await assert.rejects(send({ run: async (wrote) => { state.writes++; await wrote({ emailSent: true }); throw failure; } }), (error) => error === failure);
  assert.deepEqual(await send(), { read: 1, emailSent: true });
  assert.equal(state.writes, 1);
});

test("a repeat waits for the first to finish, and gives up after 5 seconds without writing", async () => {
  const { state, send } = setup();
  let finish = (_: unknown) => {};
  const first = send({ run: async (wrote) => { state.writes++; await new Promise((resolve) => { finish = resolve; }); await wrote({ emailSent: false }); return {}; } });
  const startedAt = state.now;
  await assert.rejects(send(), unavailable);
  assert.ok(state.now - startedAt >= 5_000 && state.now - startedAt < 5_500, `${state.now - startedAt}`);

  state.onWait = async () => { finish(null); await first; };
  assert.deepEqual(await send(), { read: 1, emailSent: false });
  assert.equal(state.writes, 1);
});

test("a repeat that waited writes for itself when the first one failed", async () => {
  const { state, send } = setup();
  let fail = (_: unknown) => {};
  const first = send({ run: () => new Promise((_, reject) => { fail = reject; }) });
  state.onWait = async () => { fail(new Error("refused")); await assert.rejects(first); };
  await send();
  assert.equal(state.writes, 1);
});

test("with Redis down every write goes ahead, and the outage is one report", async () => {
  const { state, send } = setup();
  state.down = true;
  for (let i = 0; i < 6; i++) await send();
  assert.equal(state.writes, 6);
  assert.equal(state.reports.length, 1);
});

test("a repeat that saw the first one running never writes because Redis went away", async () => {
  const { state, send } = setup();
  void send({ run: () => new Promise(() => {}) });
  state.onWait = async () => { state.down = true; };
  await assert.rejects(send(), unavailable);
  assert.equal(state.writes, 0);
});

test("nothing that was sent is in what's stored", async () => {
  const { stored, send } = setup();
  await send({ body: '{"contact":"gail@example.org"}' });
  const [[name, answer]] = stored;
  assert.match(name, /^v1:repeat:[0-9a-f]{64}$/);
  assert.deepEqual(JSON.parse(answer), { body: JSON.parse(answer).body, status: 200, kept: { emailSent: true } });
  assert.match(JSON.parse(answer).body, /^[0-9a-f]{64}$/);
});

test("every ride write says when it was made, before it reads its answer", async () => {
  const routes = new URL("../src/app/api/v1/", import.meta.url);
  for (const file of (await readdir(routes, { recursive: true })).filter((path) => path.endsWith("route.ts"))) {
    const source = await readFile(new URL(file, routes), "utf8");
    // A look at an address is checked and recorded each time, so it has nothing to keep.
    if (!source.includes("repeat:") || file.startsWith("locations")) continue;
    assert.match(source, /await wrote\(/, file);
  }
});

test("every ride write says how it answers a repeat", async () => {
  const routes = new URL("../src/app/api/v1/", import.meta.url);
  let writes = 0;
  for (const file of (await readdir(routes, { recursive: true })).filter((path) => path.endsWith("route.ts"))) {
    for (const [, method, options] of (await readFile(new URL(file, routes), "utf8")).matchAll(/export const (\w+) = rideRoute\(\{([^\n]*)/g)) {
      assert.equal(options.includes("repeat:"), method !== "GET", `${method} ${file}`);
      if (method !== "GET") writes++;
    }
  }
  assert.equal(writes, 14);
});
