// The OpenAPI 3.1 document for /api/v1, built from the schemas. It describes
// shapes only. Keep imports relative so unit tests can load this file.
import type { ZodTypeAny } from "zod";
import { zodToJsonSchema } from "zod-to-json-schema";
import {
  accountResponse, attestChallengeResponse, attestRegisterRequest, codeRequest, codeRequestResponse, codeVerifyRequest, codeVerifyResponse,
  dashboardResponse, deletionRequest, deletionResponse, devicesResponse, exportResponse, okResponse, openApiResponse, passkeyOptionsResponse, passkeyRegisterRequest,
  passkeyRegisterResponse, passkeyVerifyRequest, pingResponse, problem, sessionResponse,
} from "./schemas.ts";

type V1Route = {
  method: "GET" | "POST" | "DELETE";
  path: string;
  summary: string;
  auth: "none" | "session";
  organization: boolean;
  /** The app signs this request while the gate enforces App Attest. */
  signed?: true;
  request?: ZodTypeAny;
  response: ZodTypeAny;
};

export const v1Routes: V1Route[] = [
  { method: "POST", path: "/api/v1/attest/challenge", summary: "Get a challenge for this copy of the app to sign", auth: "none", organization: false, response: attestChallengeResponse },
  { method: "POST", path: "/api/v1/attest/register", summary: "Register this copy of the app's key", auth: "none", organization: false, request: attestRegisterRequest, response: okResponse },
  { method: "POST", path: "/api/v1/auth/code/request", summary: "Send a sign-in code", auth: "none", organization: false, signed: true, request: codeRequest, response: codeRequestResponse },
  { method: "POST", path: "/api/v1/auth/code/verify", summary: "Trade a sign-in code for an app session", auth: "none", organization: false, signed: true, request: codeVerifyRequest, response: codeVerifyResponse },
  { method: "POST", path: "/api/v1/auth/passkey/options", summary: "Start signing in with a passkey", auth: "none", organization: false, signed: true, response: passkeyOptionsResponse },
  { method: "POST", path: "/api/v1/auth/passkey/verify", summary: "Trade a passkey's answer for an app session", auth: "none", organization: false, signed: true, request: passkeyVerifyRequest, response: codeVerifyResponse },
  { method: "POST", path: "/api/v1/passkeys/options", summary: "Start adding a passkey to the account", auth: "session", organization: false, response: passkeyOptionsResponse },
  { method: "POST", path: "/api/v1/passkeys/verify", summary: "Finish adding a passkey", auth: "session", organization: false, request: passkeyRegisterRequest, response: passkeyRegisterResponse },
  { method: "GET", path: "/api/v1/session", summary: "Who is signed in and their communities", auth: "session", organization: false, response: sessionResponse },
  { method: "DELETE", path: "/api/v1/session", summary: "Sign this phone out", auth: "session", organization: false, response: okResponse },
  { method: "GET", path: "/api/v1/devices", summary: "List the phones signed in to the account", auth: "session", organization: false, response: devicesResponse },
  { method: "DELETE", path: "/api/v1/devices/{id}", summary: "Remove a phone and sign it out", auth: "session", organization: false, response: okResponse },
  { method: "GET", path: "/api/v1/account", summary: "Export and deletion requests, and what blocks deletion", auth: "session", organization: false, response: accountResponse },
  { method: "GET", path: "/api/v1/account/export", summary: "Download the account's data", auth: "session", organization: false, response: exportResponse },
  { method: "POST", path: "/api/v1/account/deletion", summary: "Schedule the account for deletion", auth: "session", organization: false, request: deletionRequest, response: deletionResponse },
  { method: "DELETE", path: "/api/v1/account/deletion/{id}", summary: "Cancel a scheduled deletion", auth: "session", organization: false, response: okResponse },
  { method: "GET", path: "/api/v1/dashboard", summary: "A family's rides in one community", auth: "session", organization: true, response: dashboardResponse },
  { method: "GET", path: "/api/v1/ping", summary: "Check a sign-in and a community", auth: "session", organization: true, response: pingResponse },
  { method: "GET", path: "/api/v1/openapi.json", summary: "This document", auth: "none", organization: false, response: openApiResponse },
];

function jsonSchema(schema: ZodTypeAny) {
  const { $schema: _dialect, ...rest } = zodToJsonSchema(schema, { $refStrategy: "none" }) as Record<string, unknown>;
  return rest;
}

const jsonContent = (schema: unknown) => ({ "application/json": { schema } });

const ATTEST_HEADERS = [
  ["X-BandWagon-Attest-Key", "The ID of the key this copy of the app registered, in base64."],
  ["X-BandWagon-Attest-Challenge", "A fresh challenge from POST /api/v1/attest/challenge, exactly as it was sent."],
  ["X-BandWagon-Attest-Assertion", "The key's signature for this request, in base64."],
].map(([name, description]) => ({ name, in: "header", required: false, description: `${description} Needed when the server checks the app.`, schema: { type: "string" } }));

function parameters(route: V1Route) {
  const inPath = [...route.path.matchAll(/\{(\w+)\}/g)].map(([, name]) => ({ name, in: "path", required: true, schema: { type: "string" } }));
  const known = [...inPath, ...(route.signed ? ATTEST_HEADERS : [])];
  if (!route.organization) return known;
  return [...known, {
    name: "X-BandWagon-Organization",
    in: "header",
    required: true,
    description: "The ID of a community the person belongs to.",
    schema: { type: "string", format: "uuid" },
  }];
}

function operation(route: V1Route) {
  return {
    summary: route.summary,
    security: route.auth === "session" ? [{ bearerAuth: [] }] : [],
    parameters: parameters(route),
    ...(route.request ? { requestBody: { required: true, content: jsonContent(jsonSchema(route.request)) } } : {}),
    responses: {
      "200": { description: "It worked.", content: jsonContent(jsonSchema(route.response)) },
      default: { description: "A problem. The code says what kind.", content: jsonContent({ $ref: "#/components/schemas/Problem" }) },
    },
  };
}

export function buildOpenApiDocument(): Record<string, unknown> {
  const paths: Record<string, Record<string, unknown>> = {};
  for (const route of v1Routes) {
    paths[route.path] = { ...paths[route.path], [route.method.toLowerCase()]: operation(route) };
  }
  return {
    openapi: "3.1.0",
    info: { title: "BandWagon API", version: "1" },
    paths,
    components: {
      securitySchemes: { bearerAuth: { type: "http", scheme: "bearer" } },
      schemas: { Problem: jsonSchema(problem) },
    },
  };
}
