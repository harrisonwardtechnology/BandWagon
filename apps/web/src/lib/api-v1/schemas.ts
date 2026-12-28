// Every /api/v1 request and answer as a zod schema. openapi.ts turns these
// into the published document and the sign-in routes check bodies with the
// request ones. Keep imports relative so unit tests can load this file.
import { z } from "zod";
import { DELEGATE_SCOPES } from "../household-delegate-policy.ts";
import { PUSH_TOKEN_RULE } from "../push-token-rule.ts";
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

export const pushTokenRequest = z.object({
  token: z.string().min(PUSH_TOKEN_RULE.minLength).max(PUSH_TOKEN_RULE.maxLength).regex(PUSH_TOKEN_RULE.hex).describe("The phone's Apple push token, in lowercase hex. It's never sent back."),
  environment: z.enum(["production", "sandbox"]).describe("Which of Apple's push services gave out the token."),
}).strict();

const alertSwitch = (what: string) => z.boolean().optional().describe(`${what} Left as it is when left out.`);

export const alertSettingsRequest = z.object({
  push: alertSwitch("Push alerts."),
  email: alertSwitch("Email."),
  text: alertSwitch("Text messages."),
  textCriticalOnly: alertSwitch("Texts for critical alerts only."),
  reminderPush: alertSwitch("Ride reminders by push."),
  reminderEmail: alertSwitch("Ride reminders by email."),
  reminderText: alertSwitch("Ride reminders by text."),
}).strict().refine((sent) => Object.values(sent).some((value) => value !== undefined), "Send at least one switch.");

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
  seats: z.number().int().min(1).max(12).describe("Every seat for riders in the car, the taken ones included."),
}).strict();

export const locationViewRequest = z.object({
  rideId: id.optional().describe("The ride the place is for. A driver has to send it."),
}).strict();

/** Anything that isn't a pass is refused in the answer, so only the length and type are checked here. */
export const rideScanRequest = z.object({
  code: z.string().max(400).describe("The exact text the camera read. It's never kept or logged."),
}).strict();

/** The route only compares the ID with the ride's newest check. It never looks a check up by it. */
export const pickupCheckConfirmRequest = z.object({
  checkId: id.describe("The id of the check on the screen, whose color, word and icon the person compared."),
}).strict();

/** The fields of the website's invite form. The route refuses a phone number first, in words of its own. */
export const trustedAdultInviteRequest = z.object({
  contactType: z.enum(["email"]).describe("Inviting by phone number is only on the website."),
  contact: typed(320).min(1).describe("Their email address. No answer repeats it in full."),
  relationshipLabel: typed(80).optional().describe("Like Grandma or Nanny."),
  scopes: z.object({
    requestRides: z.boolean().optional(),
    approveRides: z.boolean().optional(),
    viewRideDetails: z.boolean().optional(),
    receiveNotifications: z.boolean().optional(),
  }).strict().describe("What they may do. At least one has to be true."),
  childScope: z.enum(["all", "selected"]).describe("All of the household's children, or only the ones in childIds."),
  childIds: z.array(id).max(50).optional().describe("The person's own children from the dashboard's people. Needed when childScope is selected."),
  endsAt: moment.optional().describe("When their access ends by itself. It doesn't when left out."),
}).strict();

export const trustedAdultStatusRequest = z.object({
  status: z.enum(["active", "paused", "revoked"]).describe("Revoked removes them for good. The status they already have changes nothing."),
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

const deviceOnAccount = z.object({
  id,
  label: z.string(),
  platform: z.enum(["ios", "android"]),
  appVersion: z.string().nullable(),
  createdAt: moment,
  lastSeenAt: moment,
  current: z.boolean(),
  signedIn: z.boolean().describe("False when the phone has no working session left."),
  alertsOn: z.boolean().describe("True when the phone is signed in, has alerts on and has registered a push token."),
}).strict();

export const devicesResponse = z.object({ devices: z.array(deviceOnAccount) }).strict();

export const deviceResponse = z.object({ device: deviceOnAccount.describe("The phone that's asking.") }).strict();

export const testAlertResponse = z.object({ sent: z.literal(true).describe("Apple accepted the alert for the phone that's asking.") }).strict();

export const alertSettingsResponse = z.object({
  settings: z.object({
    push: z.boolean(),
    email: z.boolean(),
    text: z.boolean(),
    textCriticalOnly: z.boolean(),
    reminderPush: z.boolean(),
    reminderEmail: z.boolean(),
    reminderText: z.boolean(),
  }).strict().describe("The person's switches for the community in the header."),
  thisPhone: z.object({ alertsOn: z.boolean().describe("The same as alertsOn for this phone in the list of phones.") }).strict(),
  serverReady: z.boolean().describe("Whether this server can send alerts to iPhones."),
  recent: z.array(z.object({
    type: z.string().describe("Which kind of alert, like ride_matched."),
    channel: z.enum(["push", "email", "sms", "rcs"]),
    status: z.string().describe("What became of it, as recorded, like accepted or failed."),
    at: moment,
  }).strict()).max(20).describe("The person's own alerts from every community, newest first."),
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
const mayDo = z.array(z.enum(DELEGATE_SCOPES));
const departureAt = moment.nullable().describe("When it leaves. Null when nobody set a time and there is no event or the event is all day. For an all-day event, show the event's day.");
const eventAllDay = z.boolean().describe("True when the event lasts all day, so eventStartsAt is a date and not a time. False without an event or its start.");

/** A family's rides in one community. ride-overview-map.ts fills it in. A field that isn't here is never sent. */
export const rideOverviewSchema = z.object({
  people: z.array(z.object({
    id,
    displayName: z.string(),
    isSelf: z.boolean(),
    actingFor: z.boolean().describe("True for another family's child whom the person helps as a trusted adult."),
    mayDo: mayDo.describe("What a trusted adult may do for this child here. Empty for the person's own family."),
  }).strict())
    .describe("The person and their children in this community, then the children they help as a trusted adult."),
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
    publicRef: z.string().nullable().describe("Null for a child the person helps."),
    eventId: id.nullable().describe("Null for a ride that isn't for an event, and always null for a child the person helps."),
    eventTitle,
    eventStartsAt: moment.nullable().describe("When the event starts. Null without an event, for one the person may not see, and for a child the person helps."),
    eventAllDay,
    passengerPersonId: id,
    passengerName: z.string(),
    direction: direction.nullable().describe("Null for a child the person helps."),
    seatsNeeded: seats.nullable().describe("Null for a child the person helps."),
    status: z.enum(["draft", "pending_approval", "open", "matched", "cancelled", "completed"]),
    requestedPickupAt: moment.nullable().describe("For a child the person helps, only while the request waits for their answer."),
    pickupArea: area.describe("A general area, never an address. For a child the person helps, only while the request waits for their answer."),
    dropoffArea: area,
    needsApproval: z.boolean().describe("True when the request waits for approval and the person asking may give it."),
    offers: z.array(z.object({
      id,
      driverName: z.string(),
      status: z.enum(["offered", "accepted"]),
      seatsOffered: seats.nullable().describe("Null for a child the person helps."),
      proposedPickupAt: moment.nullable(),
    }).strict()).describe("Open offers and the accepted one. Offers that are over aren't sent."),
  }).strict()).describe("The family's own ride requests, and what a trusted adult may see of the ones for children they help."),
  rides: z.array(z.object({
    id,
    eventTitle,
    eventStartsAt: moment.nullable(),
    eventAllDay,
    scheduledPickupAt: moment.nullable().describe("When the pickup is. For a ride home it's after the event starts. Null when nobody set a time."),
    status: rideStatus,
    role: z.enum(["driver", "rider"]),
    driverName: z.string(),
    passengerNames: z.array(z.string()).describe("Only the riders the website names to this person. Another family's rider in a shared carpool isn't one."),
    remainingSeats: seats.nullable().describe("Null on a ride that's only there for a child the person helps."),
    seatsTotal: seats.nullable().describe("Every seat for riders in the car, the taken ones included. What to start a seat change from. Only on rides the person drives."),
    pickupVerificationRequired: z.boolean().nullable().describe("Null on a ride that's only there for a child the person helps."),
    pickupLocationId: id.nullable().describe("What to send to see the exact address. Null when the place is another family's, and for the driver once the ride is over."),
    dropoffLocationId: id.nullable().describe("The same for the drop-off place."),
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
    departureAt,
    eventStartsAt: moment.nullable().describe("When the event starts. Null without an event, or for one the person may not see."),
    eventAllDay,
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
    eventAllDay,
    direction,
    departureAt,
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
    eventAllDay,
    direction,
    seatsNeeded: seats,
    requestedPickupAt: moment.nullable(),
    passengerName: z.string().nullable().describe("Null today: a rider isn't named to a driver before a match."),
    pickupArea: area,
    myOffer: z.object({ id, seatsOffered: seats }).strict().nullable().describe("The person's own open offer on this request. Another driver's is never sent."),
  }).strict()).describe("Other families' requests that need a driver. Empty when driver.ready is false."),
  driver: z.object({
    ready: z.boolean().describe("Whether the person may offer rides in this community."),
    seatCapacity: seats.nullable().describe("How many seats the person's driver profile for this community says they have, at most 8. What an offer form starts from. Null without a profile."),
    setupUrl: z.string().url().optional().describe("Where to finish driver setup on the website. Only there when not ready."),
  }).strict(),
}).strict();

export const dashboardResponse = z.object({ dashboard: rideOverviewSchema }).strict();

/** What the website's household page shows about trusted adults. trusted-adults-map.ts fills it in. */
export const trustedAdultsResponse = z.object({
  canManage: z.boolean().describe("Whether the person manages a household. When false, the first two lists are empty and an invitation is refused."),
  trustedAdults: z.array(z.object({
    id,
    name: z.string(),
    relationshipLabel: z.string().nullable(),
    status: z.enum(["active", "paused", "not_started", "expired"]),
    mayDo,
    allChildren: z.boolean().describe("True when it covers every child in the household, new ones included."),
    childNames: z.array(z.string()),
    endsAt: moment.nullable(),
  }).strict()).describe("The adults the household trusts. Removed ones aren't sent."),
  invitations: z.array(z.object({
    id,
    contactHint: z.string().nullable().describe("The address or number with most of it hidden, as the website shows it."),
    relationshipLabel: z.string().nullable(),
    sentAt: moment,
    expiresAt: moment,
  }).strict()).describe("Invitations still waiting to be accepted. Their links are never sent."),
  familiesHelped: z.array(z.object({
    id: id.describe("What to send to leave this family."),
    householdName: z.string(),
    status: z.enum(["active", "paused", "not_started", "expired"]),
    mayDo,
    endsAt: moment.nullable(),
  }).strict()).describe("The families the person helps as a trusted adult."),
}).strict();

export const trustedAdultInviteResponse = trustedAdultsResponse.extend({
  emailSent: z.boolean().describe("False when the email couldn't be sent, so nobody has been told. The website can make a link to share."),
  invitationId: id.nullable().describe("The ID of the invitation this call made, as in invitations. A repeat with the same Idempotency-Key gives the same ID. When it isn't in invitations, it's no longer waiting. Null when the ID isn't known."),
}).strict();

/** The only ride answer that holds an exact address. Each view is recorded. */
export const locationViewResponse = z.object({
  location: z.object({
    label: z.string().nullable(),
    address: z.string().describe("The exact address. Show it when asked, and don't store or log it."),
  }).strict(),
}).strict();

/** When a ride pass's ride is. */
const passTimes = {
  pickupAt: moment.nullable().describe("When somebody set the pickup for, or the event's start when nobody did. Null when nobody set a time and there is no event or the event is all day. For an all-day event, show the event's day."),
  eventStartsAt: moment.nullable().describe("When the event starts. Null without an event."),
  eventAllDay,
};

/** The passes this person may show for one ride. ride-pass.ts fills it in. */
export const ridePassesResponse = z.object({
  ride: z.object({
    id,
    status: rideStatus,
    title: z.string().describe("The event's title, or a general one."),
    ...passTimes,
    driverName: z.string(),
    vehicle: z.string().nullable(),
    opensAt: moment.nullable().describe("The earliest a driver can scan. Null when the ride has no time."),
  }).strict(),
  passes: z.array(z.object({
    personId: id,
    name: z.string(),
    code: z.string().nullable().describe("The exact text inside the QR. Whoever holds it can be checked in, so show it and don't store or log it. Null once it's used or the ride is over."),
    qr: z.string().nullable().describe("The same text as a square PNG, in a data URL: dark on white with its quiet zone. Null with code."),
    checkedInAt: moment.nullable(),
  }).strict()).describe("Only the riders this person may show a pass for. Empty when the community doesn't use passes."),
  walletReady: z.boolean().describe("Whether this server can make a pass for Apple Wallet and a link to it."),
}).strict();

/** What to watch while a pass is on screen. It has no code, picture or name. */
export const ridePassesStatusResponse = z.object({
  ride: z.object({ id, status: rideStatus }).strict(),
  passes: z.array(z.object({
    personId: id,
    checkedInAt: moment.nullable().describe("Null until the rider is in."),
  }).strict()).describe("The same riders as the passes answer, in the same order."),
}).strict();

/** Where to get one pass for Apple Wallet, once. wallet-link.ts fills it in. */
export const walletLinkResponse = z.object({
  url: z.string().url().describe("Open this in the phone's browser, which shows Apple's add sheet. It works once, and whoever opens it gets the pass, so don't store, log or share it."),
  expiresAt: moment.describe("A minute after it was made. After that, ask for a new one."),
}).strict();

export const ridePassRidersResponse = z.object({
  rides: z.array(z.object({
    rideId: id,
    status: rideStatus,
    title: z.string(),
    ...passTimes,
    riders: z.array(z.object({
      personId: id,
      name: z.string(),
      checkedInAt: moment.nullable(),
      needsPass: z.boolean().describe("True when only the rider's pass will do, and not a badge or their name."),
    }).strict()),
  }).strict()).describe("The rides this person drives that are happening now."),
}).strict();

/** What a scan and a check-in by name both answer. */
export const rideCheckInResponse = z.object({
  result: z.enum(["checked_in", "already", "refused"]),
  message: z.string().describe("Words to show the driver."),
  riderName: z.string().optional().describe("Never there when refused, and neither is anything below it."),
  rideId: id.optional(),
  ridersLeft: seats.optional().describe("How many riders still aren't in."),
  checkedInAt: moment.optional(),
}).strict();

const pickupCheck = z.object({
  required: z.boolean().describe("Whether this rider can only be marked picked up after a check or a scan of their pass."),
  mode: z.enum(["off", "optional", "recommended", "required"]).describe("The community's setting."),
  // Everyone who can reach the pickup check routes may already see this rider on the ride, so the ID tells no one a new person.
  riderPersonId: id.describe("The ride's first rider, the only one the check vouches for."),
  check: z.object({
    id,
    color: z.string(),
    word: z.string(),
    icon: z.string().describe("An emoji. Both phones show the same color, word and icon."),
    status: z.enum(["pending", "driver_confirmed", "passenger_confirmed", "verified", "expired"]),
    expiresAt: moment,
    myRole: z.enum(["driver", "rider"]).describe("The side the caller confirms for."),
    iConfirmed: z.boolean(),
    theyConfirmed: z.boolean(),
  }).strict().nullable().describe("The ride's newest check. Null when none was ever started."),
}).strict();

/** The two-sided pickup check for one ride. pickup-check.ts fills it in. */
export const pickupCheckResponse = z.object({ pickupCheck }).strict();

export const pickupCheckConfirmResponse = z.object({ pickupCheck, dashboard: rideOverviewSchema }).strict();

export const openApiResponse = z.record(z.unknown());

export const problem = z.object({
  error: z.object({
    code: z.enum(["bad_request", "not_signed_in", "not_allowed", "not_found", "too_many_requests", "unavailable", "server_problem"]),
    message: z.string(),
  }).strict(),
}).strict();
