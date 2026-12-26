import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import ts from "typescript";
import { problemFromError, V1Problem } from "../src/lib/api-v1/policy.ts";
import { rideFailure, rideProblem } from "../src/lib/api-v1/ride-errors.ts";
import { TooManyRequestsError } from "../src/lib/auth-policy.ts";

const answer = (message: string) => {
  const problem = rideProblem(new Error(message));
  return problem && { code: problem.code, message: problem.message };
};

/** Failures of ours that no one can act on. They stay unmapped on purpose, so they're reported. */
const OURS = new Set(["Database is not configured"]);

/** Library files whose refusals a ride route can meet. A new message in one needs a row in the table. */
const LIBRARY = [
  "product", "ride-lifecycle", "ride-waitlists", "household-delegates", "child-access", "driver-eligibility", "matching",
  // What those call for the same actions.
  "rides", "ride-policy", "location-privacy",
];

/** The text an expression can produce. A template's blanks are filled with 1. Names and calls give nothing. */
function texts(node: ts.Expression): string[] {
  if (ts.isStringLiteralLike(node)) return [node.text];
  if (ts.isTemplateExpression(node)) return [node.head.text + node.templateSpans.map((span) => `1${span.literal.text}`).join("")];
  if (ts.isBinaryExpression(node)) return [...texts(node.left), ...texts(node.right)];
  if (ts.isConditionalExpression(node)) return [...texts(node.whenTrue), ...texts(node.whenFalse)];
  if (ts.isParenthesizedExpression(node)) return texts(node.expression);
  return [];
}

const property = (node: ts.Node, name: string) => ts.isObjectLiteralExpression(node)
  ? node.properties.find((p): p is ts.PropertyAssignment => ts.isPropertyAssignment(p) && p.name.getText() === name)?.initializer
  : undefined;

/** Every message a file throws, including the ones it hands to assertCanActForChild to throw. */
function thrownMessages(source: string): string[] {
  const found: string[] = [];
  const visit = (node: ts.Node) => {
    if (ts.isThrowStatement(node) && node.expression && ts.isNewExpression(node.expression)) found.push(...(node.expression.arguments ?? []).flatMap(texts));
    if (ts.isCallExpression(node) && node.expression.getText() === "assertCanActForChild") {
      for (const argument of node.arguments) {
        const message = property(argument, "message");
        if (message) found.push(...texts(message));
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(ts.createSourceFile("library.ts", source, ts.ScriptTarget.Latest, true));
  return found;
}

/** The reasons in `{ ok: false, reason: "..." }`, which ride-waitlists.ts throws. */
function refusalReasons(source: string): string[] {
  const found: string[] = [];
  const visit = (node: ts.Node) => {
    const reason = property(node, "ok")?.kind === ts.SyntaxKind.FalseKeyword ? property(node, "reason") : undefined;
    if (reason) found.push(...texts(reason));
    ts.forEachChild(node, visit);
  };
  visit(ts.createSourceFile("library.ts", source, ts.ScriptTarget.Latest, true));
  return found;
}

const library = (name: string) => readFile(new URL(`../src/lib/${name}.ts`, import.meta.url), "utf8");

test("the scan reads every way the library writes a message", () => {
  assert.deepEqual(thrownMessages(`
    throw new Error("double"); throw new Error('single'); throw new Error(\`has \${a.join("; ")} blanks\`);
    throw new Error(reason || "fallback"); throw new Error(reason);
    await assertCanActForChild(a, b, 'request_rides', { organizationId, message: "handed over" });
  `), ["double", "single", "has 1 blanks", "fallback", "handed over"]);
  assert.deepEqual(refusalReasons(`return { ok: false, reason: "no" }; return { ok: true };`), ["no"]);
});

test("every message the ride library throws has a row in the table", async () => {
  for (const name of LIBRARY) {
    const messages = thrownMessages(await library(name));
    assert.ok(messages.length > 0, name);
    const missing = messages.filter((message) => !OURS.has(message) && !answer(message));
    assert.deepEqual(missing, [], `Add these messages from src/lib/${name}.ts to src/lib/api-v1/ride-errors.ts`);
  }
  const reasons = refusalReasons(await library("ride-waitlist-policy"));
  assert.ok(reasons.length > 10);
  assert.deepEqual(reasons.filter((reason) => !answer(reason)), []);
});

test("an ID that belongs to someone else answers like one that doesn't exist", () => {
  const missing = answer("Ride not found");
  assert.equal(missing?.code, "not_found");
  for (const message of [
    "Ride request not found", "Location not found", "Carpool not found", "Waitlist entry not found", "Trusted adult not found", "Trusted adult access not found", "Passenger not found",
    "This resource belongs to another BandWagon organization",
    "You are not a member of that organization",
    "Person is not an active member of this organization",
    "You cannot manage rides for that person",
    "Person is not authorized to update this ride",
    "Person is not authorized to accept an offer for this request",
    "Guardian is not authorized to approve this passenger's rides",
    "Not authorized to set ride locations",
    "You cannot change this waitlist entry",
    "You cannot respond to this standby offer",
    // The library says these before it checks whether the person has anything to do with the ride.
    "Only the assigned driver can update the driving status",
    "Only the driver can change the seats in this carpool",
    "Ride request is not open for offers",
    // Another community's event, or another request's offer.
    "Event is not available for ride coordination",
    "Offer is not available",
    // Covers another household's invitation too.
    "This invitation is no longer open",
  ]) assert.deepEqual(answer(message), missing, message);
});

test("known refusals say what to do in plain words", () => {
  assert.deepEqual(answer("Verified pickup is required before marking this rider picked up"), { code: "not_allowed", message: "This Pickup Needs to Be Checked First" });
  assert.deepEqual(answer("Verified pickup handshake is required before this rider can be marked picked up"), { code: "not_allowed", message: "This Pickup Needs to Be Checked First" });
  for (const message of [
    "Enable your driver profile for this organization before offering a ride",
    "Driver is not enabled for this organization",
    "Driver is not eligible for this organization", // from the database's own check
    "Driver is not eligible for this organization: Insurance is not verified; Driver license is expired",
  ]) assert.deepEqual(answer(message), { code: "not_allowed", message: "Finish Your Driver Setup on the Website First" }, message);
  assert.equal(answer("Invalid ride transition: confirmed -> completed")?.code, "bad_request");
  assert.equal(answer("This carpool already has 3 seats taken or offered")?.code, "bad_request");
});

test("nothing from the library's own text is passed on", () => {
  const invite = answer("This invitation was sent to p***@example.org. Sign in with that email to accept it.");
  assert.equal(invite?.code, "not_allowed");
  assert.doesNotMatch(invite!.message, /example/);
  assert.doesNotMatch(answer("Driver is not eligible for this organization: Insurance is expired")!.message, /insurance/i);
  assert.doesNotMatch(answer("Invalid ride transition: arrived -> completed")!.message, /arrived/);
});

test("anything that isn't exactly a known message is null", () => {
  for (const message of ["", "Something new", "ride not found", "Ride not found.", " Ride not found", "Ride not found\nselect 1", "constructor", "toString", "__proto__", "Database is not configured"]) {
    assert.equal(rideProblem(new Error(message)), null, JSON.stringify(message));
  }
  for (const thrown of [null, undefined, "Ride not found", { message: "Ride not found" }, 7]) assert.equal(rideProblem(thrown), null);
});

test("an unmapped error is reported and its words are never sent", () => {
  for (const thrown of [new Error("Something new about Riley"), new TypeError("x"), "text"]) {
    const problem = problemFromError(rideFailure(thrown));
    assert.deepEqual(problem, { code: "server_problem", message: "Something went wrong. Try again.", unexpected: true });
  }
  const cause = new Error("Something new");
  assert.equal((rideFailure(cause) as V1Problem).cause, cause);
});

test("an error that already names its v1 code passes through as it is", () => {
  const typed = Object.assign(new Error("Named"), { v1Code: "not_allowed" });
  for (const error of [new V1Problem("bad_request", "Check what you entered and try again."), new TooManyRequestsError("Slow down.", 5), typed]) assert.equal(rideFailure(error), error);
});

test("the words are Title Case, short and free of dashes", async () => {
  const seen = new Set<string>();
  for (const name of LIBRARY) for (const message of thrownMessages(await library(name))) if (answer(message)) seen.add(answer(message)!.message);
  for (const words of seen) {
    assert.doesNotMatch(words, /[\u2013\u2014]/, words);
    assert.ok(words.length <= 100, words);
    assert.match(words, /^[A-Z]/, words);
  }
});
