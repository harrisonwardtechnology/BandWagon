import assert from "node:assert/strict";
import test from "node:test";
import { TooManyRequestsError, appSignInDailyCap, boundedInteger, sessionIdleDays, sessionLifetimeDays } from "../src/lib/auth-policy.ts";

test("bounded integer settings reject non-finite and out-of-range values", () => {
  assert.equal(boundedInteger("12",7,1,30),12);
  assert.equal(boundedInteger("12.9",7,1,30),12);
  assert.equal(boundedInteger("invalid",7,1,30),7);
  assert.equal(boundedInteger(0,7,1,30),1);
  assert.equal(boundedInteger(100,7,1,30),30);
});

test("session lifetime and idle defaults stay within policy", () => {
  assert.equal(sessionLifetimeDays(undefined),30);
  assert.equal(sessionLifetimeDays(180),90);
  assert.equal(sessionIdleDays(undefined),14);
  assert.equal(sessionIdleDays(45),30);
});

test("a limit refusal is a plain error to the website and typed for the app", () => {
  const error = new TooManyRequestsError("Too many verification requests. Try again shortly.", 42.2);
  assert.ok(error instanceof Error);
  assert.equal(error.message, "Too many verification requests. Try again shortly.");
  assert.equal(error.code, "too_many_requests");
  assert.equal(error.retryAfterSeconds, 43);
  assert.equal(new TooManyRequestsError("x", -5).retryAfterSeconds, 1);
});

test("the app's daily cap is 2000 unless a whole number says otherwise", () => {
  for (const unset of [undefined, "", "  ", "lots"]) assert.equal(appSignInDailyCap(unset), 2000);
  assert.equal(appSignInDailyCap("500"), 500);
  // Zero stops app codes altogether.
  assert.equal(appSignInDailyCap("0"), 0);
  assert.equal(appSignInDailyCap("-5"), 0);
});
