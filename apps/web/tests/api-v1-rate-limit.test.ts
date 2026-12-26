import assert from "node:assert/strict";
import test from "node:test";
import { problemFromError } from "../src/lib/api-v1/policy.ts";
import { createAccountLimit, createOutageWatch, type LimitAnswer } from "../src/lib/api-v1/rate-limit.ts";
import { withRedisTimeout } from "../src/lib/redis.ts";

const never = () => new Promise<never>(() => {});
const allowed = { allowed: true, retryAfterSeconds: 0 };
const refused = { allowed: false, retryAfterSeconds: 12 };

test("Redis gets 150 ms to answer", async () => {
  const startedAt = performance.now();
  await assert.rejects(withRedisTimeout(never()), (error) => {
    // Reported as ours, and never shown to anyone.
    assert.deepEqual(problemFromError(error), { code: "server_problem", message: "Something went wrong. Try again.", unexpected: true });
    return true;
  });
  const took = performance.now() - startedAt;
  assert.ok(took >= 145 && took < 600, `${took}`);
});

test("an answer or a failure in time is passed on as it is", async () => {
  assert.equal(await withRedisTimeout(Promise.resolve("OK")), "OK");
  const down = new Error("connect ECONNREFUSED");
  await assert.rejects(withRedisTimeout(Promise.reject(down)), (error) => error === down);
});

test("a failure after the time is up is nobody's unhandled rejection", async (t) => {
  const unhandled: unknown[] = [];
  const listen = (reason: unknown) => { unhandled.push(reason); };
  process.on("unhandledRejection", listen);
  t.after(() => process.off("unhandledRejection", listen));
  const late = new Promise<never>((_, reject) => setTimeout(() => reject(new Error("too late")), 180));
  await assert.rejects(withRedisTimeout(late), /150 ms/);
  await new Promise((resolve) => setTimeout(resolve, 80));
  assert.deepEqual(unhandled, []);
});

test("a server that was busy doesn't mistake a waiting answer for a hung Redis", async () => {
  // The answer arrives while the server is busy for longer than Redis gets.
  const answered = new Promise((resolve) => setImmediate(() => resolve("PONG")));
  const result = withRedisTimeout(answered);
  const busyUntil = performance.now() + 200;
  while (performance.now() < busyUntil);
  assert.equal(await result, "PONG");
});

/** An account limit over a fake Redis and clock. */
function limitWith() {
  const state = { now: 1_000_000, calls: 0, reports: [] as unknown[], take: async (): Promise<LimitAnswer> => allowed };
  const limit = createAccountLimit({ take: () => { state.calls += 1; return state.take(); }, now: () => state.now, outage: createOutageWatch() });
  const ask = () => limit("account", 120, 60, async (error) => { state.reports.push(error); });
  return { state, ask };
}
const outage = new Error("connect ECONNREFUSED");
const down = async () => { throw outage; };

test("while Redis works, its answer is the answer", async () => {
  const { state, ask } = limitWith();
  assert.deepEqual(await ask(), allowed);
  state.take = async () => refused;
  assert.deepEqual(await ask(), refused);
  assert.deepEqual(state.reports, []);
});

test("three failures in a row stop asking Redis for 30 seconds, with one report", async () => {
  const { state, ask } = limitWith();
  state.take = down;
  for (let i = 0; i < 2; i++) assert.deepEqual(await ask(), allowed);
  assert.deepEqual(state.reports, []);
  for (let i = 0; i < 10; i++) assert.deepEqual(await ask(), allowed);
  assert.equal(state.calls, 3);
  assert.deepEqual(state.reports, [outage]);
  state.now += 29_999;
  await ask();
  assert.equal(state.calls, 3);
  state.now += 1;
  state.take = async () => refused;
  assert.deepEqual(await ask(), refused);
  assert.equal(state.calls, 4);
});

test("failures that aren't in a row never add up", async () => {
  const { state, ask } = limitWith();
  for (let i = 0; i < 5; i++) {
    state.take = down;
    await ask();
    await ask();
    state.take = async () => allowed;
    await ask();
  }
  assert.equal(state.calls, 15);
  assert.deepEqual(state.reports, []);
});

test("an outage that goes on is tried once every 30 seconds and not reported again until Redis has been back", async () => {
  const { state, ask } = limitWith();
  state.take = down;
  for (let i = 0; i < 3; i++) await ask();
  for (let i = 0; i < 4; i++) {
    state.now += 30_000;
    // Sent together, and still only one of them waits on Redis.
    await Promise.all(Array.from({ length: 5 }, ask));
  }
  assert.equal(state.calls, 7);
  assert.equal(state.reports.length, 1);

  state.now += 30_000;
  state.take = async () => allowed;
  await ask();
  state.take = down;
  for (let i = 0; i < 3; i++) await ask();
  assert.equal(state.reports.length, 2);
});

test("many requests failing together are one report", async () => {
  const { state, ask } = limitWith();
  state.take = down;
  assert.deepEqual(await Promise.all(Array.from({ length: 20 }, ask)), Array(20).fill(allowed));
  assert.equal(state.reports.length, 1);
});
