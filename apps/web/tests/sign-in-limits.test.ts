import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { problemFromError, V1Problem } from "../src/lib/api-v1/policy.ts";
import { redisOutage } from "../src/lib/api-v1/rate-limit.ts";
import { checkPasskeyLimit, checkSignInLimit, CodeRefused, recordWrongCode, requireSignInCounters, withRefusalFloor, type SignInCounters } from "../src/lib/api-v1/sign-in-limits.ts";

const HOUR = 3600;
const DAY = 86400;
const enforce = { APP_ATTEST_MODE: "enforce", APPLE_TEAM_ID: "ABCDE12345", IOS_BUNDLE_ID: "club.bandwagon.app" };

/** Sets process.env for one test. Undefined removes the variable. */
function setEnv(t: TestContext, values: Record<string, string | undefined>) {
  const before = Object.fromEntries(Object.keys(values).map((name) => [name, process.env[name]]));
  const apply = (next: Record<string, string | undefined>) => {
    for (const [name, value] of Object.entries(next)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  };
  apply(values);
  t.after(() => apply(before));
}

/** Counts in memory. endWindow forgets every count kept for that many seconds. */
function memoryCounters() {
  const counts = new Map<string, number>();
  const answer = (count: number, limit: number, windowSeconds: number) => count <= limit ? { allowed: true, retryAfterSeconds: 0 } : { allowed: false, retryAfterSeconds: windowSeconds };
  const counters: SignInCounters = {
    configured: () => true,
    async take(key, limit, windowSeconds) {
      const name = `${windowSeconds} ${key}`;
      counts.set(name, (counts.get(name) ?? 0) + 1);
      return answer(counts.get(name)!, limit, windowSeconds);
    },
    async peek(key, limit, windowSeconds) {
      return answer((counts.get(`${windowSeconds} ${key}`) ?? 0) + 1, limit, windowSeconds);
    },
  };
  const endWindow = (windowSeconds: number) => { for (const name of counts.keys()) if (name.startsWith(`${windowSeconds} `)) counts.delete(name); };
  return { counters, counts, endWindow };
}

const noRedis: SignInCounters = {
  configured: () => false,
  take: async () => assert.fail("nothing should be counted without Redis"),
  peek: async () => assert.fail("nothing should be counted without Redis"),
};
const downCounters = (error: Error): SignInCounters => ({ configured: () => true, take: async () => { throw error; }, peek: async () => { throw error; } });

/** A database where this address has had this many wrong codes. */
const addressWith = (wrongCodes: number, retryAfter: number | null = null) => ({ query: async () => ({ rows: [{ wrong_codes: wrongCodes, retry_after: retryAfter }] }) });
const noDatabase = { query: async () => assert.fail("the database shouldn't be read") };

/** Starts a test with Redis working, and collects the lines the server logs. */
function watchOutage(t: TestContext) {
  redisOutage.answered();
  t.after(() => redisOutage.answered());
  const logged: unknown[][] = [];
  t.mock.method(console, "warn", (...line: unknown[]) => { logged.push(line); });
  return logged;
}

const ids = (attestKeyId: string | null, identifierLookup = "someone@example.org") => ({ attestKeyId, identifierLookup });
const allowed = { allowed: true, retryAfterSeconds: 0 };

test("one copy of the app can ask for 10 codes an hour, and another isn't slowed down", async (t) => {
  setEnv(t, { ...enforce, APP_SIGNIN_DAILY_CAP: undefined });
  const { counters, endWindow } = memoryCounters();
  const ask = (key: string, address?: string) => checkSignInLimit("code_request", ids(key, address), { counters, db: noDatabase });
  // A different address each time makes no difference.
  for (let i = 0; i < 10; i++) assert.deepEqual(await ask("key-a", `person-${i}@example.org`), allowed);
  assert.deepEqual(await ask("key-a"), { allowed: false, retryAfterSeconds: HOUR });
  assert.deepEqual(await ask("key-b"), allowed);
  endWindow(HOUR);
  assert.deepEqual(await ask("key-a"), allowed);
});

test("one copy of the app can ask for 30 codes a day, however they're spread out", async (t) => {
  setEnv(t, { ...enforce, APP_SIGNIN_DAILY_CAP: undefined });
  const { counters, endWindow } = memoryCounters();
  const ask = () => checkSignInLimit("code_request", ids("key-a"), { counters });
  for (let hour = 0; hour < 3; hour++) {
    for (let i = 0; i < 10; i++) assert.deepEqual(await ask(), allowed);
    // Refused by the hour, so it doesn't use up the day.
    assert.equal((await ask()).allowed, false);
    endWindow(HOUR);
  }
  assert.deepEqual(await ask(), { allowed: false, retryAfterSeconds: DAY });
});

test("the whole service stops at the daily cap, counting copies of the app it can't tell apart", async (t) => {
  setEnv(t, { ...enforce, APP_SIGNIN_DAILY_CAP: "3" });
  const { counters, endWindow } = memoryCounters();
  const ask = (key: string | null) => checkSignInLimit("code_request", ids(key), { counters });
  for (const key of ["key-a", "key-b", null]) assert.deepEqual(await ask(key), allowed);
  assert.deepEqual(await ask("key-c"), { allowed: false, retryAfterSeconds: DAY });
  assert.deepEqual(await ask(null), { allowed: false, retryAfterSeconds: DAY });
  endWindow(DAY);
  assert.deepEqual(await ask("key-c"), allowed);
});

test("the first code past half of the daily cap each day sends one report", async (t) => {
  for (const { cap, past } of [{ cap: 6, past: 4 }, { cap: 5, past: 3 }, { cap: 1, past: 1 }]) {
    setEnv(t, { ...enforce, APP_SIGNIN_DAILY_CAP: String(cap) });
    const { counters, endWindow } = memoryCounters();
    let reports: Error[] = [];
    const ask = (i: number) => checkSignInLimit("code_request", ids(`secret-key-${i}`, `person-${i}@example.org`), { counters, report: async (error) => { reports.push(error); } });
    for (let day = 0; day < 2; day++) {
      for (let i = 1; i <= cap + 2; i++) {
        assert.equal((await ask(i)).allowed, i <= cap);
        assert.equal(reports.length, i < past ? 0 : 1, `code ${i} of ${cap}`);
      }
      assert.equal(reports[0].message, "App sign-in codes passed half of the daily cap");
      reports = [];
      endWindow(HOUR);
      endWindow(DAY);
    }
  }
});

test("codes sent together past half of the daily cap are one report", async (t) => {
  setEnv(t, { ...enforce, APP_SIGNIN_DAILY_CAP: "40" });
  const { counters } = memoryCounters();
  let reports = 0;
  await Promise.all(Array.from({ length: 40 }, (_, i) => checkSignInLimit("code_request", ids(`key-${i}`), { counters, report: async () => { reports += 1; } })));
  assert.equal(reports, 1);
});

test("a report about the daily total that fails never stops a code", async (t) => {
  setEnv(t, { ...enforce, APP_SIGNIN_DAILY_CAP: "2" });
  const failing = async () => { throw new Error("reporting is down"); };
  const { counters } = memoryCounters();
  for (let i = 0; i < 2; i++) assert.deepEqual(await checkSignInLimit("code_request", ids(null), { counters, report: failing }), allowed);
  // The same when Redis fails between the total and the report.
  const halfDown = { ...memoryCounters().counters, peek: failing };
  for (let i = 0; i < 2; i++) assert.deepEqual(await checkSignInLimit("code_request", ids(null), { counters: halfDown, report: failing }), allowed);
});

test("a copy of the app that's over its own limit doesn't use up everyone's day", async (t) => {
  setEnv(t, { ...enforce, APP_SIGNIN_DAILY_CAP: "11" });
  const { counters } = memoryCounters();
  for (let i = 0; i < 40; i++) await checkSignInLimit("code_request", ids("key-a"), { counters });
  assert.deepEqual(await checkSignInLimit("code_request", ids("key-b"), { counters }), allowed);
});

test("one copy of the app gets 10 wrong codes a day, whatever the address", async (t) => {
  setEnv(t, enforce);
  const { counters, endWindow } = memoryCounters();
  const check = (key: string | null) => checkSignInLimit("wrong_code", ids(key), { counters, db: addressWith(0) });
  for (let i = 0; i < 10; i++) {
    // Looking doesn't count. Only a wrong code does.
    assert.deepEqual(await check("key-a"), allowed);
    assert.deepEqual(await check("key-a"), allowed);
    await recordWrongCode("key-a", counters);
  }
  assert.deepEqual(await check("key-a"), { allowed: false, retryAfterSeconds: DAY });
  assert.deepEqual(await check("key-b"), allowed);
  assert.deepEqual(await check(null), allowed);
  endWindow(DAY);
  assert.deepEqual(await check("key-a"), allowed);
});

test("an address gets 10 wrong codes in 24 hours, from any copy of the app", async (t) => {
  setEnv(t, enforce);
  const { counters } = memoryCounters();
  const check = (wrongCodes: number, key: string | null) => checkSignInLimit("wrong_code", ids(key), { counters, db: addressWith(wrongCodes, 1234.2) });
  for (const key of ["key-a", null]) {
    assert.deepEqual(await check(9, key), allowed);
    assert.deepEqual(await check(10, key), { allowed: false, retryAfterSeconds: 1235 });
  }
});

test("without Redis, off skips what Redis counts and still caps the address", async (t) => {
  setEnv(t, { APP_ATTEST_MODE: "off", NODE_ENV: "test", NEXT_PUBLIC_ENVIRONMENT: undefined });
  requireSignInCounters(noRedis);
  assert.deepEqual(await checkSignInLimit("code_request", ids(null), { counters: noRedis }), allowed);
  assert.deepEqual(await checkSignInLimit("wrong_code", ids(null), { counters: noRedis, db: addressWith(9) }), allowed);
  assert.equal((await checkSignInLimit("wrong_code", ids(null), { counters: noRedis, db: addressWith(10, 60) })).allowed, false);
});

const unavailable = (error: unknown) => {
  assert.ok(error instanceof V1Problem);
  assert.equal(error.code, "unavailable");
  // Someone has to hear about it, so the handler reports it.
  assert.equal(problemFromError(error).unexpected, true);
  assert.equal(problemFromError(error).code, "unavailable");
  return true;
};

test("without Redis, enforce answers unavailable", async (t) => {
  setEnv(t, enforce);
  assert.throws(() => requireSignInCounters(noRedis), unavailable);
  await assert.rejects(checkSignInLimit("code_request", ids("key-a"), { counters: noRedis }), unavailable);
  await assert.rejects(checkSignInLimit("wrong_code", ids("key-a"), { counters: noRedis, db: addressWith(0) }), unavailable);
});

test("when Redis is down, nothing it counts is let through, and the whole outage is one report", async (t) => {
  const logged = watchOutage(t);
  const down = new Error("connect ECONNREFUSED");
  const counters = downCounters(down);
  setEnv(t, { ...enforce, NODE_ENV: "test", NEXT_PUBLIC_ENVIRONMENT: undefined });
  /** Whether the handler would report it. */
  const refused = async (answer: Promise<unknown>) => {
    const error = await answer.then(() => null, (thrown: unknown) => thrown);
    assert.ok(error instanceof V1Problem, String(error));
    const { code, message, unexpected } = problemFromError(error);
    assert.deepEqual({ code, message }, { code: "unavailable", message: "Sign-in isn't available right now. Try again in a few minutes." });
    assert.equal(error.cause, unexpected ? down : undefined);
    return unexpected;
  };
  const everyCount = async () => [
    await refused(checkSignInLimit("code_request", ids("key-a"), { counters })),
    await refused(checkSignInLimit("wrong_code", ids("key-a"), { counters, db: addressWith(0) })),
    await refused(recordWrongCode("key-a", counters)),
    await refused(checkPasskeyLimit("key-a", counters)),
  ];
  assert.deepEqual(await everyCount(), [false, false, true, false]);
  assert.deepEqual(await everyCount(), [false, false, false, false]);
  // The two before the report leave a line each, with nothing about who asked.
  assert.deepEqual(logged, Array(2).fill(["Redis failed for app sign-in", { reason: "sign_in_count" }]));

  // An answer ends the outage, so the next one is reported too.
  assert.deepEqual(await checkPasskeyLimit("key-a", memoryCounters().counters), allowed);
  assert.deepEqual(await everyCount(), [false, false, true, false]);

  // With the gate off there's no key, but the daily total still can't be checked.
  process.env.APP_ATTEST_MODE = "off";
  assert.equal(await refused(checkSignInLimit("code_request", ids(null), { counters })), false);
  assert.deepEqual(await checkSignInLimit("wrong_code", ids(null), { counters, db: addressWith(0) }), allowed);
});

test("sign-in counts share one outage with the other limits", async (t) => {
  watchOutage(t);
  redisOutage.failed();
  redisOutage.failed();
  const down = downCounters(new Error("down"));
  await assert.rejects(checkPasskeyLimit("key-a", down), (error) => problemFromError(error).unexpected);
  await assert.rejects(checkPasskeyLimit("key-a", down), (error) => !problemFromError(error).unexpected);
});

test("a refused code takes at least 600 ms, and nothing else is slowed down", async () => {
  const time = async (run: () => Promise<unknown>) => {
    const startedAt = performance.now();
    const error = await withRefusalFloor(run).then(() => null, (thrown: unknown) => thrown);
    return { error, took: performance.now() - startedAt };
  };
  const refusal = new CodeRefused();
  const fast = await time(async () => { throw refusal; });
  assert.equal(fast.error, refusal);
  assert.ok(fast.took >= 600, `${fast.took}`);
  // Counted from the start, not added on top.
  const slow = await time(async () => { await new Promise((resolve) => setTimeout(resolve, 650)); throw refusal; });
  assert.ok(slow.took < 1000, `${slow.took}`);

  const other = new V1Problem("bad_request", "Check what you entered and try again.");
  const problem = await time(async () => { throw other; });
  assert.equal(problem.error, other);
  assert.ok(problem.took < 300, `${problem.took}`);
  assert.equal(await withRefusalFloor(async () => "signed in"), "signed in");
});

test("a refused code says one thing", () => {
  assert.deepEqual(problemFromError(new CodeRefused()), { code: "bad_request", message: "That code didn't work. Check it, or ask for a new one.", unexpected: false });
});

test("one copy of the app can start 20 passkey sign-ins an hour, apart from its codes", async (t) => {
  setEnv(t, { ...enforce, APP_SIGNIN_DAILY_CAP: undefined });
  const { counters, endWindow } = memoryCounters();
  for (let i = 0; i < 20; i++) assert.deepEqual(await checkPasskeyLimit("key-1", counters), allowed);
  assert.deepEqual(await checkPasskeyLimit("key-1", counters), { allowed: false, retryAfterSeconds: HOUR });
  assert.deepEqual(await checkPasskeyLimit("key-2", counters), allowed);
  assert.deepEqual(await checkSignInLimit("code_request", ids("key-1"), { counters, db: noDatabase }), allowed);
  endWindow(HOUR);
  assert.deepEqual(await checkPasskeyLimit("key-1", counters), allowed);
});

test("passkey sign-ins with no app key aren't counted, and a count that fails lets nobody through", async (t) => {
  watchOutage(t);
  setEnv(t, { APP_ATTEST_MODE: "off" });
  assert.deepEqual(await checkPasskeyLimit(null, downCounters(new Error("down"))), allowed);
  assert.deepEqual(await checkPasskeyLimit("key-1", noRedis), allowed);
  await assert.rejects(checkPasskeyLimit("key-1", downCounters(new Error("down"))), (error) => problemFromError(error).code === "unavailable");
  setEnv(t, enforce);
  await assert.rejects(checkPasskeyLimit("key-1", noRedis), (error) => problemFromError(error).code === "unavailable");
});
