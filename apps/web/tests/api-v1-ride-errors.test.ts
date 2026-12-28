import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import test from "node:test";
import ts from "typescript";
import { problemFromError, V1Problem } from "../src/lib/api-v1/policy.ts";
import { isDriverNotCleared, isRequestClosed, pickupCheckChanged, rideFailure, rideProblem } from "../src/lib/api-v1/ride-errors.ts";
import { TooManyRequestsError } from "../src/lib/auth-policy.ts";

const answer = (message: string) => {
  const problem = rideProblem(new Error(message));
  return problem && { code: problem.code, message: problem.message };
};

/** Failures of ours that no one can act on. They stay unmapped on purpose, so they're reported. */
const OURS = new Set(["Database is not configured", "AUTH_SECRET or DATA_ENCRYPTION_KEY is required"]);

/** Library files whose refusals a ride route can meet. A new message in one needs a row in the table. */
const LIBRARY = [
  "product", "ride-lifecycle", "ride-waitlists", "household-delegates", "child-access", "driver-eligibility", "matching", "ride-passes", "pickup-handshake",
  // What those call for the same actions.
  "rides", "ride-policy", "location-privacy",
];

/**
 * Places that throw a message this test can't read, as `file function(argument)`.
 * Each one passes on words written somewhere else. A new one fails the test
 * until it's added here, with where its words are checked.
 */
const PASSED_ON = [
  // canJoinWaitlist and canAcceptOffer in ride-waitlist-policy.ts. The test below reads those reasons itself.
  "ride-waitlists joinWaitlist(check.reason)",
  "ride-waitlists acceptStandbyOffer(check.reason)",
  // The caller's message, which is read at the call. A call without one fails the test.
  "child-access assertCanActForChild(options.message)",
  "child-access assertCanActForChild(decision.reason)",
  // Words from household-delegate-policy.ts for accepting an invitation, which only happens on the website.
  "household-delegates acceptDelegateInvitation(acceptError)",
  "household-delegates acceptDelegateInvitation(eligibility.reason)",
  "household-delegates acceptDelegateInvitation(block)",
];

/** Places that throw what a function in household-delegate-policy.ts returned, with that function. A test below reads its words there. */
const RETURNED: Record<string, string> = {
  "household-delegates assertCanGrant(error)": "delegateGrantRightsError",
  "household-delegates createDelegateInvitation(inputError)": "delegateGrantInputError",
  "household-delegates createDelegateInvitation(limitError)": "delegateInviteRateLimitError",
  "household-delegates updateDelegate(inputError)": "delegateGrantInputError",
};

type Words = { texts: string[]; unreadable: string[] };

/** The text an expression can produce, and the parts that can't be read. A template's blanks are filled with 1. */
function wordsOf(node: ts.Expression): Words {
  const both = (a: ts.Expression, b: ts.Expression) => {
    const [first, second] = [wordsOf(a), wordsOf(b)];
    return { texts: [...first.texts, ...second.texts], unreadable: [...first.unreadable, ...second.unreadable] };
  };
  if (ts.isStringLiteralLike(node)) return { texts: [node.text], unreadable: [] };
  if (ts.isTemplateExpression(node)) return { texts: [node.head.text + node.templateSpans.map((span) => `1${span.literal.text}`).join("")], unreadable: [] };
  if (ts.isBinaryExpression(node) && [ts.SyntaxKind.BarBarToken, ts.SyntaxKind.QuestionQuestionToken].includes(node.operatorToken.kind)) return both(node.left, node.right);
  if (ts.isConditionalExpression(node)) return both(node.whenTrue, node.whenFalse);
  if (ts.isParenthesizedExpression(node)) return wordsOf(node.expression);
  return { texts: [], unreadable: [node.getText()] };
}

/** The name of the closest named function around a node. */
function functionAround(node: ts.Node): string {
  for (let at = node.parent; at; at = at.parent) {
    if (ts.isFunctionDeclaration(at) && at.name) return at.name.text;
    if (ts.isVariableDeclaration(at) && at.initializer && ts.isArrowFunction(at.initializer)) return at.name.getText();
  }
  return "";
}

/** Whether a throw only passes on what its own catch caught. */
function isRethrow(node: ts.ThrowStatement): boolean {
  for (let at: ts.Node = node.parent; at; at = at.parent) if (ts.isCatchClause(at)) return at.variableDeclaration?.name.getText() === node.expression.getText();
  return false;
}

const property = (node: ts.Node, name: string) => ts.isObjectLiteralExpression(node)
  ? node.properties.find((p): p is ts.PropertyAssignment => ts.isPropertyAssignment(p) && p.name.getText() === name)?.initializer
  : undefined;

/** Every message a file throws, including the ones it hands to assertCanActForChild to throw. */
function thrownWords(source: string): Words {
  const found: Words = { texts: [], unreadable: [] };
  const add = (node: ts.Node, words: Words) => {
    found.texts.push(...words.texts);
    found.unreadable.push(...words.unreadable.map((part) => `${functionAround(node)}(${part})`));
  };
  const visit = (node: ts.Node) => {
    if (ts.isThrowStatement(node) && !isRethrow(node)) {
      const message = ts.isNewExpression(node.expression) ? node.expression.arguments?.[0] : undefined;
      add(node, message ? wordsOf(message) : { texts: [], unreadable: [node.expression.getText()] });
    }
    if (ts.isCallExpression(node) && node.expression.getText() === "assertCanActForChild") {
      const message = node.arguments.map((argument) => property(argument, "message")).find(Boolean);
      add(node, message ? wordsOf(message) : { texts: [], unreadable: ["assertCanActForChild without a message"] });
    }
    ts.forEachChild(node, visit);
  };
  visit(ts.createSourceFile("library.ts", source, ts.ScriptTarget.Latest, true));
  return found;
}

const thrownMessages = (source: string) => thrownWords(source).texts;

/** The reasons in `{ ok: false, reason: "..." }`, which ride-waitlists.ts throws. */
function refusalReasons(source: string): string[] {
  const found: string[] = [];
  const visit = (node: ts.Node) => {
    const reason = property(node, "ok")?.kind === ts.SyntaxKind.FalseKeyword ? property(node, "reason") : undefined;
    if (reason) found.push(...wordsOf(reason).texts);
    ts.forEachChild(node, visit);
  };
  visit(ts.createSourceFile("library.ts", source, ts.ScriptTarget.Latest, true));
  return found;
}

/** Every message a function can return. Null means it found nothing wrong. */
function returnedWords(source: string, functionName: string): Words {
  const found: Words = { texts: [], unreadable: [] };
  const visit = (node: ts.Node) => {
    if (ts.isReturnStatement(node) && functionAround(node) === functionName) {
      const words = node.expression ? wordsOf(node.expression) : { texts: [], unreadable: ["return"] };
      found.texts.push(...words.texts);
      found.unreadable.push(...words.unreadable.filter((part) => part !== "null"));
    }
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

test("the scan says when it can't read a message", () => {
  assert.deepEqual(thrownWords(`
    function a() { throw new Error(reason); }
    async function b() { throw new Error(found.reason || "fallback"); }
    const c = () => { throw refusal(); };
    function d() { throw new Error("Start: " + name); }
    function e() { throw new Error(); }
    function f() { try { g(); } catch (error) { throw error; } }
    function g() { throw saved; }
    function h() { return assertCanActForChild(a, b, 'request_rides'); }
    function i() { return assertCanActForChild(a, b, 'request_rides', { message: words }); }
  `), {
    texts: ["fallback"],
    unreadable: ["a(reason)", "b(found.reason)", "c(refusal())", 'd("Start: " + name)', "e(new Error())", "g(saved)", "h(assertCanActForChild without a message)", "i(words)"],
  });
});

test("every message the library throws can be read, apart from the listed ones", async () => {
  const unreadable: string[] = [];
  for (const name of LIBRARY) unreadable.push(...thrownWords(await library(name)).unreadable.map((site) => `${name} ${site}`));
  // Sorted lists, so a second throw in a listed function fails too, and so does a line that's no longer needed.
  assert.deepEqual(unreadable.sort(), [...PASSED_ON, ...Object.keys(RETURNED)].sort());
});

test("every message about what a guardian chose has a row in the table", async () => {
  assert.deepEqual(returnedWords(`function a() { if (x) return "one"; return null; } function b() { return "two"; } function c() { return words; }`, "a"), { texts: ["one"], unreadable: [] });
  assert.deepEqual(returnedWords("function c() { return words; }", "c").unreadable, ["words"]);
  const source = await library("household-delegate-policy");
  for (const name of new Set(Object.values(RETURNED))) {
    const { texts, unreadable } = returnedWords(source, name);
    assert.ok(texts.length > 0, name);
    assert.deepEqual([unreadable, texts.filter((text) => !answer(text))], [[], []], name);
  }
  assert.equal(answer("Too many invitations sent recently. Try again later.")?.code, "too_many_requests");
  assert.equal(answer("You can only choose children in your household")?.code, "not_found");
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

test("no ride route holds the library's words, and the ones a route acts on are still thrown", async () => {
  const words = new Set<string>();
  for (const name of LIBRARY) for (const message of thrownMessages(await library(name))) words.add(message);
  const migrations = new URL("../database/migrations/", import.meta.url);
  const raised = (await Promise.all((await readdir(migrations)).filter((file) => file.endsWith(".sql")).map((file) => readFile(new URL(file, migrations), "utf8")))).join("\n");

  assert.ok([...words].some((message) => isRequestClosed(new Error(message))));
  assert.equal([...words].filter((message) => isRequestClosed(new Error(message))).every((message) => answer(message)), true);
  // Raised by the database when an offer or a ride is saved.
  const notCleared = [...raised.matchAll(/RAISE EXCEPTION '([^']+)'/gi)].map(([, message]) => message).filter((message) => isDriverNotCleared(new Error(message)));
  assert.ok(notCleared.length > 0);
  for (const message of notCleared) assert.ok(answer(message), message);

  const routes = new URL("../src/app/api/v1/", import.meta.url);
  for (const file of (await readdir(routes, { recursive: true })).filter((path) => path.endsWith("route.ts"))) {
    const source = await readFile(new URL(file, routes), "utf8");
    if (!source.includes("rideRoute(")) continue;
    assert.doesNotMatch(source, /error\.message/, file);
    for (const message of [...words, ...notCleared]) assert.ok(!source.includes(`"${message}"`), `${file} holds "${message}"`);
  }
});

test("the seats a v1 driver may choose are the ones the refusal names", () => {
  assert.equal(answer("Seats must be between 1 and 12")?.message, "Choose Between 1 and 12 Seats");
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
    // Support View is told nothing about a ride pass, not even that there is one.
    "Support View cannot open or use ride passes",
    // Covers another household's invitation too.
    "This invitation is no longer open",
    // The pickup check's ways of saying that a ride or a check isn't the caller's.
    "You are not authorized for this ride",
    "You are not authorized for this pickup verification",
    "This pickup verification is for another ride",
    "Pickup verification not found",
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
  for (const [message, words] of [
    ["Pickup verification becomes available when the driver is en route or has arrived", "A Pickup Check Only Works While the Driver Is On My Way or Has Arrived"],
    ["Pickup verification is disabled for this organization", "This Community Doesn't Use Pickup Checks"],
    ["Pickup verification has expired", "That Pickup Check Ran Out. Start a New One."],
    ["No active pickup verification", "There Is No Pickup Check to Confirm. Start One First."],
  ]) assert.deepEqual(answer(message), { code: "not_allowed", message: words }, message);
  assert.equal(answer("Invalid ride transition: confirmed -> completed")?.code, "bad_request");
  assert.equal(answer("This carpool already has 3 seats taken or offered")?.code, "bad_request");
});

test("a confirm for a check that isn't the newest says to look again", () => {
  assert.deepEqual(problemFromError(rideFailure(pickupCheckChanged())), {
    code: "bad_request", message: "This Pickup Check Has Changed. Look at the new color, word and icon, then confirm again.", unexpected: false,
  });
});

test("nothing from the library's own text is passed on", () => {
  const invite = answer("This invitation was sent to p***@example.org. Sign in with that email to accept it.");
  assert.equal(invite?.code, "not_allowed");
  assert.doesNotMatch(invite!.message, /example/);
  assert.doesNotMatch(answer("Driver is not eligible for this organization: Insurance is expired")!.message, /insurance/i);
  const rights = answer("You can only give permissions you have yourself: you cannot approve rides for Riley; you are not a guardian of Sam. Choose only those children or turn off that permission.");
  assert.equal(rights?.code, "not_allowed");
  assert.doesNotMatch(rights!.message, /Riley|Sam/);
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
  const policy = await library("household-delegate-policy");
  for (const name of Object.values(RETURNED)) for (const message of returnedWords(policy, name).texts) seen.add(answer(message)!.message);
  for (const words of seen) {
    assert.doesNotMatch(words, /[\u2013\u2014]/, words);
    assert.ok(words.length <= 100, words);
    assert.match(words, /^[A-Z]/, words);
  }
});
