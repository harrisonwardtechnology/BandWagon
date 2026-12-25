import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import test from "node:test";
import { parseBearer, parseJsonBody, parseOrganizationId, problemFromError, problemResponse, V1Problem } from "../src/lib/api-v1/policy.ts";

const token = "A".repeat(43);

test("only a well formed bearer token is read", () => {
  assert.equal(parseBearer(`Bearer ${token}`), token);
  for (const bad of [null, "", "Bearer", "Bearer ", `bearer ${token}`, `Basic ${token}`, `Bearer ${token} ${token}`, `Bearer ${"A".repeat(5000)}`, "Bearer has spaces"]) {
    assert.equal(parseBearer(bad), null);
  }
});

test("the community header must be one lowercase or uppercase UUID", () => {
  const id = "3f2c1a9e-6b7d-4c8e-9f10-112233445566";
  assert.equal(parseOrganizationId(id), id);
  assert.equal(parseOrganizationId(id.toUpperCase()), id);
  for (const bad of [null, "", "flomogo", `${id},${id}`, `${id} `, "../etc"]) assert.equal(parseOrganizationId(bad), null);
});

test("every problem has one shape, the right status and private headers", async () => {
  const res = problemResponse("not_allowed", "You don't have access to that community.");
  assert.equal(res.status, 403);
  assert.deepEqual(await res.json(), { error: { code: "not_allowed", message: "You don't have access to that community." } });
  assert.equal(res.headers.get("cache-control"), "no-store, private");
  assert.equal(res.headers.get("x-robots-tag"), "noindex, nofollow");
  assert.deepEqual(
    ["bad_request", "not_signed_in", "not_found", "too_many_requests", "unavailable", "server_problem"].map((c) => problemResponse(c as never, "x").status),
    [400, 401, 404, 429, 503, 500],
  );
});

test("a JSON body is parsed, an empty one is null and a broken one is a bad request", () => {
  assert.deepEqual(parseJsonBody('{"a":1}'), { a: 1 });
  assert.equal(parseJsonBody(""), null);
  assert.equal(parseJsonBody(" \n"), null);
  assert.throws(() => parseJsonBody("{nope"), (error) => error instanceof V1Problem && error.code === "bad_request");
});

test("problems keep their code and src/lib errors become bad requests with their own message", () => {
  assert.deepEqual(problemFromError(new V1Problem("not_found", "That ride isn't here anymore.")), { code: "not_found", message: "That ride isn't here anymore.", unexpected: false });
  assert.deepEqual(problemFromError(new Error("That ride is already full")), { code: "bad_request", message: "That ride is already full", unexpected: false });
});

test("database, network and coding failures never show their own text", () => {
  const databaseError = Object.assign(new Error('relation "rides" does not exist'), { name: "error", severity: "ERROR", code: "42P01" });
  const networkError = Object.assign(new Error("connect ECONNREFUSED 10.0.0.5:5432"), { code: "ECONNREFUSED", syscall: "connect" });
  // The production build shortens class names, so these can't be told apart by name.
  const redisRetryError = Object.assign(new Error('Reached the max retries per request limit (which is 1). Refer to "maxRetriesPerRequest" option for details.'), { name: "e" });
  const redisReplyError = Object.assign(new Error("OOM command not allowed when used memory > 'maxmemory'."), { name: "t", command: { name: "incr", args: [] } });
  const dropped = ["Connection is closed.", "Connection terminated unexpectedly", "Connection terminated due to connection timeout", "timeout exceeded when trying to connect"].map((message) => new Error(message));
  for (const error of [databaseError, networkError, redisRetryError, redisReplyError, ...dropped, new TypeError("x is undefined"), new AggregateError([networkError]), "a string", null, undefined]) {
    assert.deepEqual(problemFromError(error), { code: "server_problem", message: "Something went wrong. Try again.", unexpected: true });
  }
});

const GENERIC = { code: "server_problem", message: "Something went wrong. Try again.", unexpected: true };

test("system and library codes mark a failure as ours", () => {
  for (const code of ["ECONNRESET", "ECONNREFUSED", "ETIMEDOUT", "EPIPE", "ERR_INVALID_ARG_VALUE", "ERR_SSL_WRONG_VERSION_NUMBER", "CERT_HAS_EXPIRED", "SELF_SIGNED_CERT_IN_CHAIN", "UNABLE_TO_VERIFY_LEAF_SIGNATURE"]) {
    assert.deepEqual(problemFromError(Object.assign(new Error("went away"), { code })), GENERIC, code);
  }
  // Named errors from src/lib carry their own lowercase codes, like PasskeyError.
  const passkeyError = Object.assign(new Error("This passkey is already set up."), { code: "duplicate_passkey" });
  assert.deepEqual(problemFromError(passkeyError), { code: "bad_request", message: "This passkey is already set up.", unexpected: false });
});

test("a value that can't be decrypted is our failure", () => {
  const decipher = crypto.createDecipheriv("aes-256-gcm", crypto.randomBytes(32), crypto.randomBytes(12));
  decipher.setAuthTag(crypto.randomBytes(16));
  decipher.update(crypto.randomBytes(16));
  let failure: unknown;
  try { decipher.final(); } catch (error) { failure = error; }
  assert.ok(failure instanceof Error);
  assert.deepEqual(problemFromError(failure), GENERIC);
});

test("driver, configuration and encryption messages are never shown", () => {
  for (const message of [
    "Query read timeout",
    "Client was closed and is not queryable",
    "The server does not support SSL connections",
    "There was an error establishing an SSL connection",
    "Command timed out",
    "timeout expired",
    "Socket timeout. Expecting data, but didn't receive any in 5000ms.",
    "Stream isn't writeable and enableOfflineQueue options is false",
    "Cannot use a pool after calling end on the pool",
    "SASL: SCRAM-SERVER-FINAL-MESSAGE: server signature is missing",
    "Database is not configured",
    "AUTH_SECRET or DATA_ENCRYPTION_KEY is required",
    "TWILIO_PHONE_NUMBER is required to force SMS",
    "Encrypted value cannot be opened with the configured data keys",
    "Invalid encrypted value",
    "Could not decrypt the address",
    "VAPID keys are not configured",
    "Redis is already connecting/connected",
    "Invalid SQL alias",
  ]) assert.deepEqual(problemFromError(new Error(message)), GENERIC, message);
});

test("messages src/lib writes for people still reach them", () => {
  const messages: Record<string, string[]> = {
    "src/lib/auth-service.ts": [
      "Enter your name to create an account",
      "Enter a valid email address",
      "Too many verification requests. Try again shortly.",
      "Verification code has expired",
      "Incorrect verification code",
      "Direct BandWagon accounts are limited to ages 13+",
    ],
    "src/lib/product.ts": [
      "You are not a member of that organization",
      "This resource belongs to another BandWagon organization",
      "Enable your driver profile for this organization before offering a ride",
      "Only the assigned driver can update the driving status",
      "You cannot manage rides for that person",
    ],
    "src/lib/rides.ts": [
      "Active guardian consent is required before coordinating rides for this student",
      "Ride request is no longer open",
      "Driver does not have enough seats for this request",
      "Person is not authorized to accept an offer for this request",
    ],
  };
  for (const [file, list] of Object.entries(messages)) {
    const source = fs.readFileSync(file, "utf8");
    for (const message of list) {
      assert.ok(source.includes(message), `${file} no longer says "${message}"`);
      assert.deepEqual(problemFromError(new Error(message)), { code: "bad_request", message, unexpected: false });
    }
  }
});
