// The OpenAPI 3.1 document for /api/v1, built from the schemas. It describes
// shapes only. Keep imports relative so unit tests can load this file.
import type { ZodTypeAny } from "zod";
import { zodToJsonSchema } from "zod-to-json-schema";
import type { V1Method } from "./route-methods.ts";
import {
  accountResponse, alertSettingsRequest, alertSettingsResponse, attestChallengeResponse, attestRegisterRequest, clientErrorRequest, codeRequest, codeRequestResponse, codeVerifyRequest, codeVerifyResponse,
  dashboardResponse, deletionRequest, deletionResponse, deviceResponse, devicesResponse, exportResponse, locationViewRequest, locationViewResponse, okResponse, openApiResponse, passkeyOptionsResponse, passkeyRegisterRequest,
  passkeyRegisterResponse, passkeyVerifyRequest, pickupCheckConfirmRequest, pickupCheckConfirmResponse, pickupCheckResponse, pingResponse, problem, pushTokenRequest, rideApprovalRequest, rideCheckInResponse, rideOfferRequest, ridePassesResponse, ridePassesStatusResponse, ridePassRidersResponse, rideRequestRequest, rideScanRequest, rideSeatsRequest, rideStatusRequest, standbyAnswerRequest, testAlertResponse, trustedAdultInviteRequest, trustedAdultInviteResponse, trustedAdultsResponse, trustedAdultStatusRequest, waitlistJoinRequest, walletLinkResponse, sessionResponse,
} from "./schemas.ts";

/** The one parameter that many routes share. */
const IDEMPOTENCY_KEY = {
  name: "Idempotency-Key",
  in: "header",
  required: false,
  description: "Makes a write safe to send again. Make up a new one for each tap, and send the same one when trying that tap again. A repeat within 15 minutes changes nothing and gets a fresh answer.",
  schema: { type: "string", pattern: "^[A-Za-z0-9_-]{16,64}$" },
};

type V1Route = {
  method: V1Method;
  path: string;
  /** What a generated client calls it. Renaming one breaks the app's build. */
  operationId: string;
  summary: string;
  auth: "none" | "session";
  organization: boolean;
  /** The app signs this request while the gate enforces App Attest. */
  signed?: true;
  /** Works without a sign-in, but takes one, or the ID of the app's key, when there is one. */
  optionalSignIn?: true;
  /** A write made with rideRoute, which takes an Idempotency-Key. */
  repeatable?: true;
  request?: ZodTypeAny;
  response: ZodTypeAny;
};

export const v1Routes: V1Route[] = [
  { method: "POST", path: "/api/v1/attest/challenge", operationId: "createAttestChallenge", summary: "Get a challenge for this copy of the app to sign", auth: "none", organization: false, response: attestChallengeResponse },
  { method: "POST", path: "/api/v1/attest/register", operationId: "registerAttestKey", summary: "Register this copy of the app's key", auth: "none", organization: false, request: attestRegisterRequest, response: okResponse },
  { method: "POST", path: "/api/v1/auth/code/request", operationId: "requestSignInCode", summary: "Send a sign-in code", auth: "none", organization: false, signed: true, request: codeRequest, response: codeRequestResponse },
  { method: "POST", path: "/api/v1/auth/code/verify", operationId: "verifySignInCode", summary: "Trade a sign-in code for an app session", auth: "none", organization: false, signed: true, request: codeVerifyRequest, response: codeVerifyResponse },
  { method: "POST", path: "/api/v1/auth/passkey/options", operationId: "startPasskeySignIn", summary: "Start signing in with a passkey", auth: "none", organization: false, signed: true, response: passkeyOptionsResponse },
  { method: "POST", path: "/api/v1/auth/passkey/verify", operationId: "finishPasskeySignIn", summary: "Trade a passkey's answer for an app session", auth: "none", organization: false, signed: true, request: passkeyVerifyRequest, response: codeVerifyResponse },
  { method: "POST", path: "/api/v1/passkeys/options", operationId: "startAddingPasskey", summary: "Start adding a passkey to the account", auth: "session", organization: false, response: passkeyOptionsResponse },
  { method: "POST", path: "/api/v1/passkeys/verify", operationId: "finishAddingPasskey", summary: "Finish adding a passkey", auth: "session", organization: false, request: passkeyRegisterRequest, response: passkeyRegisterResponse },
  { method: "GET", path: "/api/v1/session", operationId: "getSession", summary: "Who is signed in and their communities", auth: "session", organization: false, response: sessionResponse },
  { method: "DELETE", path: "/api/v1/session", operationId: "signOut", summary: "Sign this phone out", auth: "session", organization: false, response: okResponse },
  { method: "GET", path: "/api/v1/devices", operationId: "listDevices", summary: "List the phones signed in to the account", auth: "session", organization: false, response: devicesResponse },
  { method: "DELETE", path: "/api/v1/devices/{id}", operationId: "removeDevice", summary: "Remove a phone and sign it out", auth: "session", organization: false, response: okResponse },
  { method: "PUT", path: "/api/v1/devices/current/push-token", operationId: "setPushToken", summary: "Turn alerts on for this phone", auth: "session", organization: false, request: pushTokenRequest, response: deviceResponse },
  { method: "DELETE", path: "/api/v1/devices/current/push-token", operationId: "clearPushToken", summary: "Turn alerts off for this phone and forget its push token", auth: "session", organization: false, response: deviceResponse },
  { method: "GET", path: "/api/v1/alert-settings", operationId: "getAlertSettings", summary: "The person's alert switches, this phone's alerts and recent alerts", auth: "session", organization: true, response: alertSettingsResponse },
  { method: "PUT", path: "/api/v1/alert-settings", operationId: "setAlertSettings", summary: "Change the person's alert switches", auth: "session", organization: true, request: alertSettingsRequest, response: alertSettingsResponse },
  { method: "POST", path: "/api/v1/alert-settings/test", operationId: "sendTestAlert", summary: "Send a test alert to this phone", auth: "session", organization: false, response: testAlertResponse },
  { method: "GET", path: "/api/v1/account", operationId: "getAccount", summary: "Export and deletion requests, and what blocks deletion", auth: "session", organization: false, response: accountResponse },
  { method: "GET", path: "/api/v1/account/export", operationId: "exportAccountData", summary: "Download the account's data", auth: "session", organization: false, response: exportResponse },
  { method: "POST", path: "/api/v1/account/deletion", operationId: "scheduleAccountDeletion", summary: "Schedule the account for deletion", auth: "session", organization: false, request: deletionRequest, response: deletionResponse },
  { method: "DELETE", path: "/api/v1/account/deletion/{id}", operationId: "cancelAccountDeletion", summary: "Cancel a scheduled deletion", auth: "session", organization: false, response: okResponse },
  { method: "GET", path: "/api/v1/dashboard", operationId: "getDashboard", summary: "A family's rides in one community", auth: "session", organization: true, response: dashboardResponse },
  { method: "POST", path: "/api/v1/ride-requests", operationId: "createRideRequest", summary: "Ask for a ride", auth: "session", organization: true, repeatable: true, request: rideRequestRequest, response: dashboardResponse },
  { method: "POST", path: "/api/v1/ride-requests/{id}/approval", operationId: "approveRideRequest", summary: "Approve or decline a ride request that is waiting", auth: "session", organization: true, repeatable: true, request: rideApprovalRequest, response: dashboardResponse },
  { method: "POST", path: "/api/v1/ride-requests/{id}/offers", operationId: "offerRide", summary: "Offer seats on another family's ride request", auth: "session", organization: true, repeatable: true, request: rideOfferRequest, response: dashboardResponse },
  { method: "POST", path: "/api/v1/ride-requests/{id}/offers/{offerId}/accept", operationId: "acceptRideOffer", summary: "Accept a driver's offer", auth: "session", organization: true, repeatable: true, response: dashboardResponse },
  { method: "POST", path: "/api/v1/rides/{id}/status", operationId: "setRideStatus", summary: "Move a ride to its next status, or cancel it", auth: "session", organization: true, repeatable: true, request: rideStatusRequest, response: dashboardResponse },
  { method: "PUT", path: "/api/v1/rides/{id}/seats", operationId: "setRideSeats", summary: "Change how many seats a driver's ride has", auth: "session", organization: true, repeatable: true, request: rideSeatsRequest, response: dashboardResponse },
  { method: "POST", path: "/api/v1/rides/{id}/waitlist", operationId: "joinWaitlist", summary: "Put a rider in line for a full carpool", auth: "session", organization: true, repeatable: true, request: waitlistJoinRequest, response: dashboardResponse },
  { method: "DELETE", path: "/api/v1/waitlist-entries/{id}", operationId: "leaveWaitlist", summary: "Give up a place in line", auth: "session", organization: true, repeatable: true, response: dashboardResponse },
  { method: "POST", path: "/api/v1/waitlist-entries/{id}/standby", operationId: "answerStandbyOffer", summary: "Take or pass on a seat that opened", auth: "session", organization: true, repeatable: true, request: standbyAnswerRequest, response: dashboardResponse },
  { method: "POST", path: "/api/v1/locations/{id}/view", operationId: "viewLocation", summary: "See the exact address of a ride's pickup or drop-off place, which is recorded", auth: "session", organization: true, repeatable: true, request: locationViewRequest, response: locationViewResponse },
  { method: "GET", path: "/api/v1/rides/{id}/passes", operationId: "getRidePasses", summary: "The passes the person may show for a ride", auth: "session", organization: true, response: ridePassesResponse },
  { method: "GET", path: "/api/v1/rides/{id}/passes/status", operationId: "getRidePassesStatus", summary: "Who is in, for the passes the person may show for a ride", auth: "session", organization: true, response: ridePassesStatusResponse },
  { method: "POST", path: "/api/v1/rides/{id}/passes/{personId}/wallet-link", operationId: "createWalletLink", summary: "Make a link that adds one rider's pass to Apple Wallet, once", auth: "session", organization: true, response: walletLinkResponse },
  { method: "GET", path: "/api/v1/ride-passes/riders", operationId: "listRidersToCheckIn", summary: "The riders on a driver's own rides that are happening now", auth: "session", organization: true, response: ridePassRidersResponse },
  { method: "POST", path: "/api/v1/ride-passes/scan", operationId: "scanRidePass", summary: "Check in the rider whose pass or badge was scanned", auth: "session", organization: true, request: rideScanRequest, response: rideCheckInResponse },
  { method: "POST", path: "/api/v1/rides/{id}/riders/{personId}/check-in", operationId: "checkInRider", summary: "Check in a rider by name, when they don't need a pass", auth: "session", organization: true, response: rideCheckInResponse },
  { method: "GET", path: "/api/v1/rides/{id}/pickup-check", operationId: "getPickupCheck", summary: "The two-sided pickup check for a ride", auth: "session", organization: true, response: pickupCheckResponse },
  { method: "POST", path: "/api/v1/rides/{id}/pickup-check", operationId: "startPickupCheck", summary: "Start a pickup check, or get the open or verified one", auth: "session", organization: true, repeatable: true, response: pickupCheckResponse },
  { method: "POST", path: "/api/v1/rides/{id}/pickup-check/confirm", operationId: "confirmPickupCheck", summary: "Confirm the caller's side of the pickup check on their screen", auth: "session", organization: true, repeatable: true, request: pickupCheckConfirmRequest, response: pickupCheckConfirmResponse },
  { method: "GET", path: "/api/v1/trusted-adults", operationId: "listTrustedAdults", summary: "The household's trusted adults and invitations, and the families the person helps", auth: "session", organization: true, response: trustedAdultsResponse },
  { method: "POST", path: "/api/v1/trusted-adults", operationId: "inviteTrustedAdult", summary: "Invite a trusted adult", auth: "session", organization: true, repeatable: true, request: trustedAdultInviteRequest, response: trustedAdultInviteResponse },
  { method: "POST", path: "/api/v1/trusted-adults/{id}/status", operationId: "setTrustedAdultStatus", summary: "Pause, resume or remove a trusted adult", auth: "session", organization: true, repeatable: true, request: trustedAdultStatusRequest, response: trustedAdultsResponse },
  { method: "POST", path: "/api/v1/trusted-adults/{id}/leave", operationId: "leaveTrustedAdultRole", summary: "Stop helping a family", auth: "session", organization: true, repeatable: true, response: trustedAdultsResponse },
  { method: "DELETE", path: "/api/v1/trusted-adults/invitations/{id}", operationId: "cancelTrustedAdultInvitation", summary: "Cancel an invitation", auth: "session", organization: true, repeatable: true, response: trustedAdultsResponse },
  { method: "GET", path: "/api/v1/ping", operationId: "ping", summary: "Check a sign-in and a community", auth: "session", organization: true, response: pingResponse },
  { method: "POST", path: "/api/v1/client-errors", operationId: "reportProblem", summary: "Report a problem in the app", auth: "none", organization: false, optionalSignIn: true, request: clientErrorRequest, response: okResponse },
  { method: "GET", path: "/api/v1/openapi.json", operationId: "getOpenApiDocument", summary: "This document", auth: "none", organization: false, response: openApiResponse },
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

const [KEY_HEADER] = ATTEST_HEADERS;

function parameters(route: V1Route) {
  const inPath = [...route.path.matchAll(/\{(\w+)\}/g)].map(([, name]) => ({ name, in: "path", required: true, schema: { type: "string", format: "uuid" } }));
  const known = [...inPath, ...(route.signed ? ATTEST_HEADERS : []), ...(route.optionalSignIn ? [KEY_HEADER] : [])];
  if (!route.organization) return known;
  return [...known, ...(route.repeatable ? [{ $ref: "#/components/parameters/IdempotencyKey" }] : []), {
    name: "X-BandWagon-Organization",
    in: "header",
    required: true,
    description: "The ID of a community the person belongs to.",
    schema: { type: "string", format: "uuid" },
  }];
}

const problemContent = jsonContent({ $ref: "#/components/schemas/Problem" });

function security(route: V1Route) {
  if (route.optionalSignIn) return [{ bearerAuth: [] }, {}];
  return route.auth === "session" ? [{ bearerAuth: [] }] : [];
}

function operation(route: V1Route) {
  return {
    operationId: route.operationId,
    summary: route.summary,
    security: security(route),
    parameters: parameters(route),
    ...(route.request ? { requestBody: { required: true, content: jsonContent(jsonSchema(route.request)) } } : {}),
    responses: {
      "200": { description: "It worked.", content: jsonContent(jsonSchema(route.response)) },
      "429": {
        description: "Too many requests.",
        headers: { "retry-after": { description: "How many seconds to wait.", required: true, schema: { type: "integer" } } },
        content: problemContent,
      },
      default: { description: "A problem. The code says what kind.", content: problemContent },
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
      parameters: { IdempotencyKey: IDEMPOTENCY_KEY },
      schemas: { Problem: jsonSchema(problem) },
    },
  };
}
