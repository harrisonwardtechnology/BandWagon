// Every /api/v1 request and answer as a zod schema. openapi.ts turns these
// into the published document and the sign-in routes check bodies with the
// request ones. Keep imports relative so unit tests can load this file.
import { z } from "zod";
import { RIDE_STATUSES } from "../ride-policy.ts";
import { WAITLIST_STATUSES } from "../ride-waitlist-policy.ts";

const id = z.string().uuid();
const moment = z.string().datetime();

// ---- Requests. Unknown fields are refused. ----

export const codeRequest = z.object({
  identifier: z.string().min(1).max(254).regex(/^[^\u0000-\u001f\u007f-\u009f]*$/)
    .describe("The email address or mobile number to send a sign-in code to."),
}).strict();

// The server tidies both values, so neither is turned down for how it looks.
const device = z.object({
  label: z.string().nullish().describe("The phone's name. Cut to 60 characters."),
  appVersion: z.string().nullish().describe("Digits and dots, with an optional build number. Anything else isn't kept."),
}).strict().optional();

export const codeVerifyRequest = z.object({
  challengeId: id.describe("The challengeId from POST /api/v1/auth/code/request."),
  code: z.string().max(16).describe("The six digit code."),
  device,
}).strict();

// The passkey library checks what's inside a response, so its fields aren't pinned here.
const passkeyFlowId = z.string().max(64).describe("The flowId that came with the options. It works once.");
const passkeyAnswer = z.record(z.unknown()).describe("What the phone's passkey sheet gave back: the credential as WebAuthn JSON.");

export const passkeyVerifyRequest = z.object({ flowId: passkeyFlowId, response: passkeyAnswer, device }).strict();

export const passkeyRegisterRequest = z.object({ flowId: passkeyFlowId, response: passkeyAnswer }).strict();

const base64 = z.string().min(1).regex(/^[A-Za-z0-9+/]+={0,2}$/);

export const attestRegisterRequest = z.object({
  keyId: base64.max(64).describe("The key's ID, as the device gave it, in base64."),
  attestation: base64.describe("Apple's attestation for the key, in base64."),
  challenge: z.string().min(1).max(200).describe("The challenge from POST /api/v1/attest/challenge that was attested, exactly as it was sent."),
}).strict();

export const deletionRequest = z.object({
  confirmation: z.string().max(100).describe("The words DELETE MY ACCOUNT, typed by the person."),
}).strict();

/** Long text is cut, not refused. The route holds the whole body to 8 KB. */
export const clientErrorRequest = z.object({
  message: z.string().min(1).describe("What went wrong. Cut to 1,000 characters."),
  stack: z.string().nullish().describe("Where in the code. Cut to 6,000 characters."),
  screen: z.string().nullish().describe("The screen's route, without anything personal in it. Cut to 300 characters."),
  appVersion: z.string().describe("Digits and dots, with an optional build number."),
}).strict();

const direction = z.enum(["to_event", "from_event", "round_trip", "other"]);
/** Text a person typed: trimmed, one line, no control characters. */
const typed = (max: number) => z.string().trim().max(max).regex(/^[^\u0000-\u001f\u007f-\u009f]*$/);

export const rideRequestRequest = z.object({
  eventId: id.optional().describe("An event from the dashboard. Leave it out for a ride that isn't for one."),
  passengerPersonId: id.describe("Who the ride is for: one of the dashboard's people."),
  direction,
  seatsNeeded: z.number().int().min(1).max(8).optional().describe("1 when left out."),
  requestedPickupAt: moment.optional(),
  pickupNote: typed(500).optional(),
  dropoffNote: typed(500).optional(),
  pickupAddress: typed(300).optional().describe("Looked up and stored privately. No answer repeats it."),
  dropoffAddress: typed(300).optional().describe("Looked up and stored privately. No answer repeats it."),
}).strict();

export const rideApprovalRequest = z.object({ approve: z.boolean().describe("False declines the request and cancels it.") }).strict();

export const rideOfferRequest = z.object({
  seatsOffered: z.number().int().min(1).max(8).optional().describe("1 when left out."),
  note: typed(500).optional().describe("Kept with the offer. No answer repeats it."),
  proposedPickupAt: moment.optional(),
}).strict();

export const waitlistJoinRequest = z.object({ passengerPersonId: id.describe("Who the seat is for: one of the dashboard's people.") }).strict();

export const standbyAnswerRequest = z.object({ accept: z.boolean().describe("False passes the seat to the next in line.") }).strict();

export const rideStatusRequest = z.object({
  toStatus: z.enum(RIDE_STATUSES).exclude(["confirmed"]).describe("One of the ride's nextStatuses. The status it already has changes nothing."),
  reason: typed(300).optional().describe("Kept with the ride. No answer repeats it."),
}).strict();

export const rideSeatsRequest = z.object({
  seats: z.number().int().min(1).max(8).describe("Every seat for riders in the car, the taken ones included."),
}).strict();

export const locationViewRequest = z.object({
  rideId: id.optional().describe("The ride the place is for. A driver has to send it."),
}).strict();

// ---- Answers ----

export const pingResponse = z.object({ ok: z.literal(true), organizationId: id }).strict();

export const okResponse = z.object({ ok: z.literal(true) }).strict();

export const attestChallengeResponse = z.object({
  challenge: z.string().describe("Lasts 5 minutes and works once."),
}).strict();

export const codeRequestResponse = z.object({ challengeId: id }).strict();

export const passkeyOptionsResponse = z.object({
  flowId: z.string().describe("Send it back with the phone's answer. Lasts 5 minutes and works once."),
  options: z.object({ challenge: z.string() }).passthrough().describe("Hand this to the phone's passkey sheet as it is: WebAuthn options as JSON."),
}).strict();

export const passkeyRegisterResponse = z.object({
  passkey: z.object({ id, nickname: z.string(), rpId: z.string().describe("The site the passkey belongs to.") }).strict(),
}).strict();

const community = z.object({
  id,
  slug: z.string(),
  displayName: z.string(),
  primaryHostname: z.string().nullable(),
  branding: z.object({
    communityName: z.string().nullable(),
    tagline: z.string(),
    welcomeText: z.string().nullable(),
    logoUrl: z.string().nullable(),
    accentColor: z.string(),
  }).strict(),
}).strict();

export const sessionResponse = z.object({
  person: z.object({ id, displayName: z.string(), type: z.enum(["adult", "minor"]) }).strict(),
  householdId: id.nullable(),
  communities: z.array(community),
}).strict();

export const codeVerifyResponse = z.object({
  token: z.string().describe("Send as Authorization: Bearer. It's only ever sent here."),
  expiresAt: moment,
  session: sessionResponse,
}).strict();

export const devicesResponse = z.object({
  devices: z.array(z.object({
    id,
    label: z.string(),
    platform: z.enum(["ios", "android"]),
    appVersion: z.string().nullable(),
    createdAt: moment,
    lastSeenAt: moment,
    current: z.boolean(),
    signedIn: z.boolean().describe("False when the phone has no working session left."),
  }).strict()),
}).strict();

export const accountResponse = z.object({
  requests: z.array(z.object({
    id,
    type: z.enum(["export", "delete_account"]),
    status: z.enum(["requested", "processing", "ready", "scheduled", "blocked", "completed", "cancelled", "failed"]),
    scheduledFor: moment.nullable(),
    requestedAt: moment,
    completedAt: moment.nullable(),
    cancelledAt: moment.nullable(),
  }).strict()).describe("The newest 20 export and deletion requests."),
  deletionBlockers: z.array(z.object({
    key: z.string(),
    message: z.string(),
    count: z.number().int().optional(),
    items: z.array(z.string()).optional().describe("Names of what's in the way, such as communities or households."),
  }).strict()).describe("What has to be sorted out before the account can be deleted. Empty when nothing does."),
}).strict();

/** The website's data export file. Only its two header fields are pinned in this version. */
export const exportResponse = z.object({ schemaVersion: z.string(), generatedAt: moment }).passthrough();

export const deletionResponse = z.object({
  request: z.object({ id, status: z.literal("scheduled"), scheduledFor: moment, requestedAt: moment }).strict(),
}).strict();

const rideStatus = z.enum(RIDE_STATUSES);
const waitlistStatus = z.enum(WAITLIST_STATUSES);
const area = z.string().nullable().describe("A general area, never an address.");
const eventTitle = z.string().nullable();
/** Why a place in line ended. ride-waitlists.ts writes these. */
export const waitlistEndReason = z.enum([
  "accepted", "declined", "offer_expired", "left", "seated_elsewhere", "ride_cancelled", "ride_departed",
  "waitlists_disabled", "left_organization", "request_closed", "guardian_denied",
]);
const seats = z.number().int();

/** A family's rides in one community. ride-overview-map.ts fills it in. A field that isn't here is never sent. */
export const rideOverviewSchema = z.object({
  people: z.array(z.object({ id, displayName: z.string(), isSelf: z.boolean() }).strict())
    .describe("The people in this community the person may ask for a ride for."),
  events: z.array(z.object({
    id,
    title: z.string(),
    locationName: z.string().nullable().describe("The event's own venue, as its organizer or calendar wrote it. It can be a street address. Never a family's pickup or drop-off place."),
    startsAt: moment.nullable(),
    endsAt: moment.nullable(),
    allDay: z.boolean(),
  }).strict()),
  requests: z.array(z.object({
    id,
    publicRef: z.string(),
    eventId: id.nullable(),
    eventTitle,
    passengerPersonId: id,
    passengerName: z.string(),
    direction,
    seatsNeeded: seats,
    status: z.enum(["draft", "pending_approval", "open", "matched", "cancelled", "completed"]),
    requestedPickupAt: moment.nullable(),
    pickupArea: area,
    dropoffArea: area,
    needsApproval: z.boolean().describe("True when the request waits for approval and the person asking may give it."),
    offers: z.array(z.object({
      id,
      driverName: z.string(),
      status: z.enum(["offered", "accepted"]),
      seatsOffered: seats,
      proposedPickupAt: moment.nullable(),
    }).strict()).describe("Open offers and the accepted one. Offers that are over aren't sent."),
  }).strict()).describe("The family's own ride requests."),
  rides: z.array(z.object({
    id,
    eventTitle,
    eventStartsAt: moment.nullable(),
    status: rideStatus,
    role: z.enum(["driver", "rider"]),
    driverName: z.string(),
    passengerNames: z.array(z.string()).describe("Only the riders the website names to this person. Another family's rider in a shared carpool isn't one."),
    remainingSeats: seats,
    pickupVerificationRequired: z.boolean(),
    pickupLocationId: id.nullable(),
    dropoffLocationId: id.nullable(),
    nextStatuses: z.array(rideStatus).describe("The statuses this person may set next. Show a button for these and no others."),
    waitlist: z.array(z.object({ id, passengerName: z.string(), seatsNeeded: seats, position: seats, status: waitlistStatus, pickupArea: area }).strict())
      .optional().describe("Who is waiting for a seat. Only on rides the person drives."),
  }).strict()),
  waitlists: z.array(z.object({
    id,
    rideId: id,
    eventTitle,
    passengerPersonId: id,
    passengerName: z.string(),
    direction,
    departureAt: moment.nullable(),
    position: seats.nullable().describe("The place in line. Null when it's no longer waiting."),
    waitlistLength: seats.describe("How many are in that line."),
    status: waitlistStatus,
    awaitingApproval: z.boolean().describe("True while it's waiting and no seat can be offered until a guardian approves."),
    endReason: waitlistEndReason.nullable().describe("Why it ended. Null while it's waiting or offered."),
    standbyOfferExpiresAt: moment.nullable(),
  }).strict()).describe("The family's own places in line."),
  carpools: z.array(z.object({
    rideId: id,
    eventTitle,
    eventStartsAt: moment.nullable(),
    direction,
    departureAt: moment.nullable(),
    pickupArea: area,
    remainingSeats: seats,
    waitlistLength: seats,
    waitlistsEnabled: z.boolean().describe("Whether a full carpool here takes a waitlist."),
  }).strict())
    .describe("Upcoming carpools in the community. Who drives isn't said before a match."),
  openRequests: z.array(z.object({
    id,
    publicRef: z.string(),
    eventTitle,
    eventStartsAt: moment.nullable(),
    direction,
    seatsNeeded: seats,
    requestedPickupAt: moment.nullable(),
    passengerName: z.string().nullable().describe("Null today: a rider isn't named to a driver before a match."),
    pickupArea: area,
  }).strict()).describe("Other families' requests that need a driver."),
  driver: z.object({
    ready: z.boolean().describe("Whether the person may offer rides in this community."),
    setupUrl: z.string().url().optional().describe("Where to finish driver setup on the website. Only there when not ready."),
  }).strict(),
}).strict();

export const dashboardResponse = z.object({ dashboard: rideOverviewSchema }).strict();

/** The only ride answer that holds an exact address. Each view is recorded. */
export const locationViewResponse = z.object({
  location: z.object({
    label: z.string().nullable(),
    address: z.string().describe("The exact address. Show it when asked, and don't store or log it."),
  }).strict(),
}).strict();

export const openApiResponse = z.record(z.unknown());

export const problem = z.object({
  error: z.object({
    code: z.enum(["bad_request", "not_signed_in", "not_allowed", "not_found", "too_many_requests", "unavailable", "server_problem"]),
    message: z.string(),
  }).strict(),
}).strict();
