import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import test from "node:test";
import ts from "typescript";
import { buildOpenApiDocument, v1Routes } from "../src/lib/api-v1/openapi.ts";
import { matchV1Route, v1Methods } from "../src/lib/api-v1/route-methods.ts";
import { clientErrorRequest, codeRequest, codeVerifyRequest, passkeyRegisterRequest, passkeyVerifyRequest, locationViewRequest, locationViewResponse, pickupCheckConfirmRequest, rideApprovalRequest, rideRequestRequest, rideSeatsRequest, rideStatusRequest } from "../src/lib/api-v1/schemas.ts";

const api = new URL("../src/app/api/v1/", import.meta.url);
/** Answers every path that isn't a route, so it isn't in the document. */
const CATCH_ALL = "/[...rest]";

async function routeFiles(dir: URL, prefix = ""): Promise<string[]> {
  const out: string[] = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) out.push(...await routeFiles(new URL(`${entry.name}/`, dir), `${prefix}/${entry.name}`));
    else if (entry.name === "route.ts") out.push(prefix || "/");
  }
  return out;
}

test("every v1 route file is in the document, and nothing extra", async () => {
  const files = (await routeFiles(api)).filter((folder) => folder !== CATCH_ALL).map((p) => `/api/v1${p.replace(/\[(\w+)\]/g, "{$1}")}`).sort();
  const documented = [...new Set(v1Routes.map((r) => r.path))].sort();
  assert.deepEqual(documented, files);
});

test("each route's methods, sign-in and community header match its file", async () => {
  const inFiles: string[] = [];
  for (const folder of await routeFiles(api)) {
    if (folder === CATCH_ALL) continue;
    const source = await readFile(new URL(`.${folder}/route.ts`, api), "utf8");
    for (const [, method, auth, organization] of source.matchAll(/export const (\w+) = (?:v1|rideRoute)\(\{ auth: "(\w+)", organization: (\w+)/g)) {
      inFiles.push(`${method} /api/v1${folder.replace(/\[(\w+)\]/g, "{$1}")} ${auth} ${organization}`);
    }
  }
  assert.deepEqual(v1Routes.map((r) => `${r.method} ${r.path} ${r.auth} ${r.organization}`).sort(), inFiles.sort());
});

const ROUTE_SETTINGS = new Set(["runtime", "dynamic"]);
const HTTP_METHODS = new Set(["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"]);

/** v1() and rideRoute(), which is v1() with the ride write limit and the ride error words. */
const WRAPPERS = new Set(["v1", "rideRoute"]);

/** The first line of every export that isn't a route setting or a method wrapped in one of those. */
function unwrappedExports(source: string): string[] {
  const file = ts.createSourceFile("route.ts", source, ts.ScriptTarget.Latest, true);
  return file.statements.filter((statement) => {
    // export { handler as POST }, export * from, export default
    if (ts.isExportDeclaration(statement) || ts.isExportAssignment(statement)) return true;
    if (!ts.canHaveModifiers(statement) || !ts.getModifiers(statement)?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword)) return false;
    if (!ts.isVariableStatement(statement)) return true;
    return !statement.declarationList.declarations.every(({ name, initializer }) => {
      if (ROUTE_SETTINGS.has(name.getText())) return true;
      return HTTP_METHODS.has(name.getText()) && initializer !== undefined && ts.isCallExpression(initializer) && WRAPPERS.has(initializer.expression.getText());
    });
  }).map((statement) => statement.getText().split("\n")[0]);
}

test("no v1 route file exports a handler that skips the wrapper", async () => {
  for (const folder of await routeFiles(api)) {
    const source = await readFile(new URL(`.${folder}/route.ts`, api), "utf8");
    assert.deepEqual(unwrappedExports(source), [], `/api/v1${folder === "/" ? "" : folder}/route.ts`);
  }
});

test("the list of methods the middleware uses matches the document", () => {
  const documented: Record<string, string[]> = {};
  for (const { method, path } of v1Routes) (documented[path.replace(/\{(\w+)\}/g, "[$1]")] ??= []).push(method);
  const sorted = (table: Record<string, readonly string[]>) => Object.fromEntries(Object.entries(table).sort().map(([path, methods]) => [path, [...methods].sort()]));
  assert.deepEqual(sorted(v1Methods), sorted(documented));
});

test("a path is matched to its route's template, and an unknown one to nothing", () => {
  assert.deepEqual(matchV1Route("/api/v1/session"), { template: "/api/v1/session", methods: ["GET", "DELETE"] });
  assert.equal(matchV1Route("/api/v1/devices/0b0c")?.template, "/api/v1/devices/[id]");
  assert.equal(matchV1Route("/api/v1/account/deletion/0b0c")?.template, "/api/v1/account/deletion/[id]");
  for (const path of ["/api/v1", "/api/v1/", "/api/v1/nope", "/api/v1/devices/", "/api/v1/devices/a/b", "/api/v1/openapiXjson", "/api/v1/session/x", "/x/api/v1/session"]) assert.equal(matchV1Route(path), null, path);
});

test("the document declares bearer sign-in, the community header and the problem shape", () => {
  const doc = buildOpenApiDocument() as any;
  assert.equal(doc.openapi, "3.1.0");
  assert.equal(doc.components.securitySchemes.bearerAuth.scheme, "bearer");
  assert.deepEqual(doc.components.schemas.Problem.properties.error.required, ["code", "message"]);
  assert.ok(doc.paths["/api/v1/dashboard"].get.parameters.some((p: any) => p.name === "X-BandWagon-Organization" && p.required));
  assert.equal(doc.paths["/api/v1/auth/code/request"].post.security.length, 0);
});

test("every operation carries the problem shape, and bodies and answers are described", () => {
  const doc = buildOpenApiDocument() as any;
  for (const route of v1Routes) {
    const operation = doc.paths[route.path][route.method.toLowerCase()];
    const name = `${route.method} ${route.path}`;
    assert.equal(operation.responses.default.content["application/json"].schema.$ref, "#/components/schemas/Problem", name);
    assert.equal(operation.responses["200"].content["application/json"].schema.type, "object", name);
    const security = route.optionalSignIn ? [{ bearerAuth: [] }, {}] : route.auth === "session" ? [{ bearerAuth: [] }] : [];
    assert.deepEqual(operation.security, security, name);
    assert.equal(Boolean(operation.requestBody), Boolean(route.request), name);
  }
  assert.equal(doc.paths["/api/v1/devices/{id}"].delete.parameters[0].in, "path");
});

test("every operation has an ID of its own that a client generator can use as a name", () => {
  const doc = buildOpenApiDocument() as any;
  const operationIds = v1Routes.map((route) => doc.paths[route.path][route.method.toLowerCase()].operationId);
  for (const operationId of operationIds) assert.match(operationId, /^[a-z][A-Za-z]+$/);
  assert.equal(new Set(operationIds).size, v1Routes.length);
});

test("IDs are marked as UUIDs", () => {
  const doc = buildOpenApiDocument() as any;
  const code = doc.paths["/api/v1/auth/code/verify"].post.requestBody.content["application/json"].schema;
  assert.equal(code.properties.challengeId.format, "uuid");
  assert.equal(doc.paths["/api/v1/auth/code/request"].post.responses["200"].content["application/json"].schema.properties.challengeId.format, "uuid");
  const inPath = v1Routes.filter((route) => route.path.includes("{id}"));
  assert.equal(inPath.length, 21);
  for (const route of inPath) {
    const parameters = doc.paths[route.path][route.method.toLowerCase()].parameters.filter((p: any) => p.in === "path");
    const names = ["id", ...["offerId", "personId"].filter((name) => route.path.includes(`{${name}}`))];
    assert.deepEqual(parameters, names.map((name) => ({ name, in: "path", required: true, schema: { type: "string", format: "uuid" } })));
  }
});

test("every 429 declares retry-after", () => {
  const doc = buildOpenApiDocument() as any;
  for (const route of v1Routes) {
    const answer = doc.paths[route.path][route.method.toLowerCase()].responses["429"];
    assert.equal(answer.headers["retry-after"].schema.type, "integer", route.path);
    assert.equal(answer.headers["retry-after"].required, true, route.path);
    assert.equal(answer.content["application/json"].schema.$ref, "#/components/schemas/Problem", route.path);
  }
});

test("the sign-in routes describe the three App Attest headers, and problem reports only the key", () => {
  const doc = buildOpenApiDocument() as any;
  for (const route of v1Routes) {
    const headers = doc.paths[route.path][route.method.toLowerCase()].parameters.map((p: any) => p.name).filter((name?: string) => name?.includes("Attest"));
    const expected = route.path.startsWith("/api/v1/auth/") ? ["X-BandWagon-Attest-Key", "X-BandWagon-Attest-Challenge", "X-BandWagon-Attest-Assertion"]
      : route.path === "/api/v1/client-errors" ? ["X-BandWagon-Attest-Key"] : [];
    assert.deepEqual(headers, expected, route.path);
  }
});

test("every ride write, and nothing else, takes an Idempotency-Key", async () => {
  const doc = buildOpenApiDocument() as any;
  const shared = { $ref: "#/components/parameters/IdempotencyKey" };
  assert.deepEqual(doc.components.parameters.IdempotencyKey.schema, { type: "string", pattern: "^[A-Za-z0-9_-]{16,64}$" });
  assert.deepEqual([doc.components.parameters.IdempotencyKey.name, doc.components.parameters.IdempotencyKey.in, doc.components.parameters.IdempotencyKey.required], ["Idempotency-Key", "header", false]);
  for (const route of v1Routes) {
    const file = new URL(`.${route.path.replace("/api/v1", "").replace(/\{(\w+)\}/g, "[$1]")}/route.ts`, api);
    const takesKey = (await readFile(file, "utf8")).includes(`export const ${route.method} = rideRoute(`) && route.method !== "GET";
    const parameters = doc.paths[route.path][route.method.toLowerCase()].parameters;
    assert.equal(parameters.some((p: any) => p.$ref === shared.$ref), takesKey, `${route.method} ${route.path}`);
  }
});

test("ride routes go through v1() too", async () => {
  const source = await readFile(new URL("../src/lib/api-v1/ride-route.ts", import.meta.url), "utf8");
  assert.match(source, /export function rideRoute\([^\n]*\{\n  return v1\(options, /);
});

test("the dashboard is a closed list of fields, all the way down", () => {
  const doc = buildOpenApiDocument() as any;
  const schema = doc.paths["/api/v1/dashboard"].get.responses["200"].content["application/json"].schema;
  assert.deepEqual(Object.keys(schema.properties.dashboard.properties), ["people", "events", "requests", "rides", "waitlists", "carpools", "openRequests", "driver"]);
  let objects = 0;
  const visit = (node: any) => {
    if (!node || typeof node !== "object") return;
    if (node.type === "object") { objects++; assert.equal(node.additionalProperties, false, JSON.stringify(Object.keys(node.properties ?? {}))); }
    Object.values(node).forEach(visit);
  };
  visit(schema);
  assert.equal(objects, 13);
});

test("the document shows shapes only, never example values", () => {
  const text = JSON.stringify(buildOpenApiDocument());
  assert.doesNotMatch(text, /"(example|examples|default_value)":/);
  assert.doesNotMatch(text, /@|[0-9a-f]{8}-[0-9a-f]{4}-/i);
});

test("request schemas reject unknown and oversized input", () => {
  const challengeId = "00000000-0000-4000-8000-000000000000";
  assert.equal(codeVerifyRequest.safeParse({ challengeId: "x", code: "123456" }).success, false);
  assert.equal(codeVerifyRequest.safeParse({ challengeId, code: "123456", device: { label: "iPhone", appVersion: "1.0.0" } }).success, true);
  assert.equal(codeVerifyRequest.safeParse({ challengeId, code: "1".repeat(50), device: {} }).success, false);
  assert.equal(codeVerifyRequest.safeParse({ challengeId, code: "123456", device: { label: "iPhone", appVersion: "1.0.0" }, admin: true }).success, false);
  assert.equal(codeVerifyRequest.safeParse({ challengeId, code: "123456", device: { admin: true } }).success, false);
});

test("a sign-in identifier is at most 254 characters with no control characters", () => {
  const accepts = (identifier: string) => codeRequest.safeParse({ identifier }).success;
  assert.equal(accepts("person@example.org"), true);
  assert.equal(accepts("(972) 555-0142"), true);
  assert.equal(accepts("a".repeat(254)), true);
  assert.equal(accepts("a".repeat(255)), false);
  assert.equal(accepts("person\u0000@example.org"), false);
  assert.equal(accepts("person@example.org\n"), false);
  assert.equal(accepts(""), false);
  assert.equal(codeRequest.safeParse({ identifier: "person@example.org", admin: true }).success, false);
});

test("passkey requests take a flow ID and a response, and refuse unknown fields", () => {
  const sent = { flowId: "a".repeat(43), response: { id: "x", clientExtensionResults: {} } };
  assert.equal(passkeyVerifyRequest.safeParse({ ...sent, device: { label: "iPhone", appVersion: "1.0.0" } }).success, true);
  assert.equal(passkeyRegisterRequest.safeParse(sent).success, true);
  for (const schema of [passkeyVerifyRequest, passkeyRegisterRequest]) {
    assert.equal(schema.safeParse({ ...sent, admin: true }).success, false);
    assert.equal(schema.safeParse({ ...sent, flowId: "a".repeat(65) }).success, false);
    assert.equal(schema.safeParse({ ...sent, response: "x" }).success, false);
  }
});

test("a problem report needs a message and an app version, and refuses unknown fields", () => {
  const sent = { message: "x is undefined", appVersion: "1.0.0" };
  const accepts = (value: unknown) => clientErrorRequest.safeParse(value).success;
  assert.equal(accepts(sent), true);
  assert.equal(accepts({ ...sent, stack: "Error: x", screen: "/rides" }), true);
  assert.equal(accepts({ ...sent, stack: null, screen: null }), true);
  for (const wrong of [{ message: "x" }, { appVersion: "1.0.0" }, { ...sent, message: "" }, { ...sent, stack: 7 }, { ...sent, email: "x" }, null]) assert.equal(accepts(wrong), false, JSON.stringify(wrong));
});

test("asking for a ride takes only the listed fields, within their limits", () => {
  const sent = { passengerPersonId: "00000000-0000-4000-8000-000000000000", direction: "to_event" };
  const accepts = (more: Record<string, unknown>) => rideRequestRequest.safeParse({ ...sent, ...more }).success;
  assert.equal(accepts({}), true);
  assert.equal(accepts({
    eventId: sent.passengerPersonId, seatsNeeded: 8, requestedPickupAt: "2027-01-02T17:30:00.000Z",
    pickupNote: "a".repeat(500), dropoffNote: "a".repeat(500), pickupAddress: "a".repeat(300), dropoffAddress: "a".repeat(300),
  }), true);
  for (const wrong of [
    { organizationId: sent.passengerPersonId }, { organizationScopeId: sent.passengerPersonId }, { direction: "sideways" }, { passengerPersonId: "x" }, { eventId: "x" },
    { seatsNeeded: 0 }, { seatsNeeded: 9 }, { seatsNeeded: 1.5 }, { seatsNeeded: "2" },
    { requestedPickupAt: "tomorrow" }, { requestedPickupAt: "2027-01-02" }, { requestedPickupAt: "2027-02-30T17:30:00Z" },
    { pickupNote: "a".repeat(501) }, { dropoffNote: "a".repeat(501) }, { pickupAddress: "a".repeat(301) }, { dropoffAddress: "a".repeat(301) },
    { pickupNote: "one\ntwo" }, { dropoffNote: "nul\u0000" }, { pickupAddress: "1 Test\u007f Way" }, { dropoffAddress: "1 Test\u0085Way" },
  ]) assert.equal(accepts(wrong), false, JSON.stringify(wrong));
  assert.equal(rideRequestRequest.parse({ ...sent, pickupNote: "  Side Door  " }).pickupNote, "Side Door");
});

test("approving a ride takes a yes or no and nothing else", () => {
  const accepts = (value: unknown) => rideApprovalRequest.safeParse(value).success;
  assert.equal(accepts({ approve: true }), true);
  assert.equal(accepts({ approve: false }), true);
  for (const wrong of [{}, null, { approve: "true" }, { approve: true, rideRequestId: "x" }]) assert.equal(accepts(wrong), false, JSON.stringify(wrong));
});

test("a ride day change takes only the listed fields, within their limits", () => {
  const status = (value: unknown) => rideStatusRequest.safeParse(value).success;
  for (const toStatus of ["driver_en_route", "arrived", "picked_up", "completed", "cancelled", "no_show"]) assert.equal(status({ toStatus, reason: "a".repeat(300) }), true, toStatus);
  for (const wrong of [null, {}, { toStatus: "confirmed" }, { toStatus: "arrived", reason: "a".repeat(301) }, { toStatus: "arrived", reason: "one\ntwo" }, { toStatus: "arrived", rideId: "x" }]) {
    assert.equal(status(wrong), false, JSON.stringify(wrong));
  }
  const seats = (value: unknown) => rideSeatsRequest.safeParse(value).success;
  for (const count of [1, 8, 10, 12]) assert.equal(seats({ seats: count }), true);
  for (const wrong of [null, {}, { seats: 0 }, { seats: 13 }, { seats: 1.5 }, { seats: "2" }, { seats: 2, rideId: "x" }]) assert.equal(seats(wrong), false, JSON.stringify(wrong));
});

test("confirming a pickup check takes the ID of the check on screen and nothing else", () => {
  const checkId = "00000000-0000-4000-8000-000000000000";
  const accepts = (value: unknown) => pickupCheckConfirmRequest.safeParse(value).success;
  assert.equal(accepts({ checkId }), true);
  for (const wrong of [null, {}, { checkId: "x" }, { checkId: null }, { checkId: [checkId] }, { checkId, rideId: checkId }]) assert.equal(accepts(wrong), false, JSON.stringify(wrong));
  const doc = buildOpenApiDocument() as any;
  assert.deepEqual(doc.paths["/api/v1/rides/{id}/pickup-check/confirm"].post.requestBody.content["application/json"].schema.required, ["checkId"]);
});

test("only the location view's answer has a place for an address, and none has one for coordinates", () => {
  const rideId = "00000000-0000-4000-8000-000000000000";
  assert.equal(locationViewRequest.safeParse({}).success, true);
  assert.equal(locationViewRequest.safeParse({ rideId }).success, true);
  for (const wrong of [null, { rideId: "x" }, { rideId, actorPersonId: rideId }]) assert.equal(locationViewRequest.safeParse(wrong).success, false);

  const location = { label: "Pickup", address: "1 Test Way" };
  assert.equal(locationViewResponse.safeParse({ location }).success, true);
  for (const more of [{ latitude: 33 }, { longitude: -97 }, { generalizedArea: "Flower Mound, TX" }]) assert.equal(locationViewResponse.safeParse({ location: { ...location, ...more } }).success, false, JSON.stringify(more));

  const doc = buildOpenApiDocument() as any;
  const withField = (field: RegExp) => v1Routes.filter((route) => field.test(JSON.stringify(doc.paths[route.path][route.method.toLowerCase()].responses["200"]))).map((route) => route.path);
  assert.deepEqual(withField(/"address":/), ["/api/v1/locations/{id}/view"]);
  assert.deepEqual(withField(/"(latitude|longitude)":/), []);
});

test("only the passes answer has a place for a pass's code or picture, and a refused scan needs none of the rider's fields", () => {
  const doc = buildOpenApiDocument() as any;
  const answerOf = (route: (typeof v1Routes)[number]) => doc.paths[route.path][route.method.toLowerCase()].responses["200"].content["application/json"].schema;
  assert.deepEqual(v1Routes.filter((route) => /"(code|qr|token)":/.test(JSON.stringify(answerOf(route)))).map((route) => route.path), ["/api/v1/auth/code/verify", "/api/v1/auth/passkey/verify", "/api/v1/rides/{id}/passes"]);
  for (const path of ["/api/v1/ride-passes/scan", "/api/v1/rides/{id}/riders/{personId}/check-in"]) assert.deepEqual(doc.paths[path].post.responses["200"].content["application/json"].schema.required, ["result", "message"], path);
});
