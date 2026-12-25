import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import test from "node:test";
import { TooManyRequestsError } from "../src/lib/auth-policy.ts";
import { parseBearer, parseJsonBody, parseOrganizationId, parseUuid, problemFromError, problemResponse, readBodyText, V1Problem } from "../src/lib/api-v1/policy.ts";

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

test("a UUID in a body is read only when it is a string holding exactly one", () => {
  const id = "3f2c1a9e-6b7d-4c8e-9f10-112233445566";
  assert.equal(parseUuid(id.toUpperCase()), id);
  for (const bad of [undefined, null, 7, {}, [id], "", "abc", `${id}'`]) assert.equal(parseUuid(bad), null);
});

test("a body is read up to 16 KB and refused past it, whatever its headers say", async () => {
  const post = (body: BodyInit | null, headers?: HeadersInit) => new Request("https://bandwagon.club/api/v1/x", { method: "POST", body, headers });
  assert.equal(await readBodyText(post(null)), "");
  assert.equal(await readBodyText(post("a".repeat(16 * 1024))), "a".repeat(16 * 1024));

  const tooBig = (error: unknown) => error instanceof V1Problem && error.code === "bad_request" && error.message === "That's too much to send at once.";
  await assert.rejects(readBodyText(post("a".repeat(16 * 1024 + 1))), tooBig);
  // Bytes are counted, not characters: these 6,000 characters are 18,000 bytes.
  await assert.rejects(readBodyText(post("\u20ac".repeat(6000))), tooBig);
  await assert.rejects(readBodyText(post("a".repeat(16 * 1024 + 1), { "content-length": "5" })), tooBig);
});

test("reading stops at the limit instead of taking in an endless body", async () => {
  let sent = 0;
  const endless = new ReadableStream({ pull(controller) { sent += 1024; controller.enqueue(new Uint8Array(1024)); } });
  const request = new Request("https://bandwagon.club/api/v1/x", { method: "POST", body: endless, duplex: "half" } as RequestInit);
  await assert.rejects(readBodyText(request), /too much to send/);
  assert.ok(sent < 32 * 1024, `took in ${sent} bytes`);
});

test("a character split across two chunks survives", async () => {
  const bytes = new TextEncoder().encode('{"name":"Zo\u00eb"}');
  const cut = bytes.indexOf(0xc3) + 1;
  const body = new ReadableStream({ start(controller) { controller.enqueue(bytes.slice(0, cut)); controller.enqueue(bytes.slice(cut)); controller.close(); } });
  const request = new Request("https://bandwagon.club/api/v1/x", { method: "POST", body, duplex: "half" } as RequestInit);
  assert.equal(await readBodyText(request), '{"name":"Zo\u00eb"}');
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

test("the app's code request never waits for delivery, which would show that an address has an account", () => {
  const route = fs.readFileSync("src/app/api/v1/auth/code/request/route.ts", "utf8");
  assert.match(route, /deliverInBackground: true/);
  // The gate runs before anything else on both code routes.
  for (const [file, call] of [["request", "await requestOtp("], ["verify", "await verifyOtp("]]) {
    const source = fs.readFileSync(`src/app/api/v1/auth/code/${file}/route.ts`, "utf8");
    assert.ok(source.indexOf("await checkAppIntegrity(") > 0 && source.indexOf("await checkAppIntegrity(") < source.indexOf(call), file);
  }
});

test("a limit refusal from src/lib is a 429 with retry-after", async () => {
  const problem = problemFromError(new TooManyRequestsError("Too many verification requests. Try again shortly.", 90));
  assert.deepEqual(problem, { code: "too_many_requests", message: "Too many verification requests. Try again shortly.", unexpected: false, retryAfterSeconds: 90 });
  const response = problemResponse(problem.code, problem.message, problem.retryAfterSeconds);
  assert.equal(response.status, 429);
  assert.equal(response.headers.get("retry-after"), "90");
  assert.equal(response.headers.get("cache-control"), "no-store, private");
  assert.deepEqual(await response.json(), { error: { code: "too_many_requests", message: "Too many verification requests. Try again shortly." } });
  // It's known by its type, not by its words.
  assert.equal(problemFromError(new Error("Too many verification requests. Try again shortly.")).code, "bad_request");
  assert.equal(problemResponse("bad_request", "x").headers.get("retry-after"), null);
});
