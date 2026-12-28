// types.ts is written by hand. This turns the saved OpenAPI document back into
// TypeScript and has the compiler check that the two still say the same thing.
// apps/mobile/README.md says how to refresh the saved copy.
import { join } from "node:path";
import ts from "typescript";

import openapi from "./fixtures/openapi.json";

type Schema = {
  type?: string | string[];
  anyOf?: Schema[];
  enum?: string[];
  const?: string | boolean;
  items?: Schema;
  properties?: Record<string, Schema>;
  required?: string[];
  additionalProperties?: boolean | Schema;
};

function typeOf(schema: Schema): string {
  if (schema.anyOf) return schema.anyOf.map(typeOf).join(" | ");
  if (schema.const !== undefined) return JSON.stringify(schema.const);
  if (schema.enum) return schema.enum.map((value) => JSON.stringify(value)).join(" | ");
  if (Array.isArray(schema.type)) return schema.type.map((type) => typeOf({ ...schema, type })).join(" | ");
  if (schema.type === "string") return "string";
  if (schema.type === "boolean") return "boolean";
  if (schema.type === "number" || schema.type === "integer") return "number";
  if (schema.type === "null") return "null";
  if (schema.type === "array") return `Array<${typeOf(schema.items!)}>`;
  if (schema.type === "object") {
    if (!schema.properties) return "Record<string, unknown>";
    const fields = Object.entries(schema.properties).map(
      ([key, value]) => `${key}${schema.required?.includes(key) ? "" : "?"}: ${typeOf(value)};`,
    );
    if (schema.additionalProperties !== false) fields.push("[key: string]: unknown;");
    return `{ ${fields.join(" ")} }`;
  }
  throw new Error(`Unreadable schema: ${JSON.stringify(schema)}`);
}

const answers = [
  ["SessionResponse", "/api/v1/session", "get"],
  ["DevicesResponse", "/api/v1/devices", "get"],
  ["DeviceResponse", "/api/v1/devices/current/push-token", "put"],
  ["DeviceResponse", "/api/v1/devices/current/push-token", "delete"],
  ["DashboardResponse", "/api/v1/dashboard", "get"],
  ["AccountResponse", "/api/v1/account", "get"],
  ["AlertSettingsResponse", "/api/v1/alert-settings", "get"],
  ["AlertSettingsResponse", "/api/v1/alert-settings", "put"],
  ["TestAlertResponse", "/api/v1/alert-settings/test", "post"],
  ["CodeRequestResponse", "/api/v1/auth/code/request", "post"],
  ["CodeVerifyResponse", "/api/v1/auth/code/verify", "post"],
  ["CodeVerifyResponse", "/api/v1/auth/passkey/verify", "post"],
  ["PasskeyOptionsResponse", "/api/v1/auth/passkey/options", "post"],
  ["AttestChallengeResponse", "/api/v1/attest/challenge", "post"],
  ["TrustedAdultsResponse", "/api/v1/trusted-adults", "get"],
  ["TrustedAdultInviteResponse", "/api/v1/trusted-adults", "post"],
  ["RidePassesResponse", "/api/v1/rides/{id}/passes", "get"],
  ["RidePassesStatusResponse", "/api/v1/rides/{id}/passes/status", "get"],
  ["WalletLinkResponse", "/api/v1/rides/{id}/passes/{personId}/wallet-link", "post"],
  ["RidePassRidersResponse", "/api/v1/ride-passes/riders", "get"],
  ["RideCheckInResponse", "/api/v1/ride-passes/scan", "post"],
  ["RideCheckInResponse", "/api/v1/rides/{id}/riders/{personId}/check-in", "post"],
  ["PickupCheckResponse", "/api/v1/rides/{id}/pickup-check", "get"],
  ["PickupCheckResponse", "/api/v1/rides/{id}/pickup-check", "post"],
  ["PickupCheckConfirmResponse", "/api/v1/rides/{id}/pickup-check/confirm", "post"],
  ["LocationViewResponse", "/api/v1/locations/{id}/view", "post"],
] as const;

/** The names that no longer match, checked by compiling one small file next to types.ts. */
function mismatches(checks: { name: string; fromDocument: string }[]): string[] {
  const file = join(__dirname, "__generated__.ts");
  const source = [
    'import type * as api from "../src/api/types";',
    "type Same<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;",
    ...checks.map(({ name, fromDocument }, i) => `export const check${i}: Same<api.${name}, ${fromDocument}> = true;`),
  ].join("\n");
  const options: ts.CompilerOptions = { strict: true, noEmit: true, types: [], skipLibCheck: true, target: ts.ScriptTarget.ES2022 };
  const host = ts.createCompilerHost(options);
  const readReal = host.getSourceFile.bind(host);
  host.getSourceFile = (name, version, ...rest) =>
    name === file ? ts.createSourceFile(name, source, version, true) : readReal(name, version, ...rest);
  return ts.getPreEmitDiagnostics(ts.createProgram([file], options, host)).map((diagnostic) => {
    const line = diagnostic.file?.getLineAndCharacterOfPosition(diagnostic.start ?? 0).line;
    const check = line === undefined ? undefined : checks[line - 2];
    return `${check?.name ?? "?"}: ${ts.flattenDiagnosticMessageText(diagnostic.messageText, " ")}`;
  });
}

const paths = openapi.paths as unknown as Record<string, Record<string, { responses: { "200": { content: { "application/json": { schema: Schema } } } } }>>;

test("the hand written types match the saved API document", () => {
  const checks = answers.map(([name, path, method]) => ({
    name,
    fromDocument: typeOf(paths[path][method].responses["200"].content["application/json"].schema),
  }));
  expect(mismatches(checks)).toEqual([]);
});

test("the check notices a type that has drifted", () => {
  expect(mismatches([{ name: "CodeRequestResponse", fromDocument: "{ challengeId: number; }" }])).toHaveLength(1);
  expect(mismatches([{ name: "CodeRequestResponse", fromDocument: "{ challengeId: string; extra?: string; }" }])).toHaveLength(1);
});
