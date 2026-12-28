// The answers the screens use, written by hand from /api/v1/openapi.json.
// __tests__/api-types.test.ts fails when they stop matching the saved copy.

export type Community = {
  id: string;
  slug: string;
  displayName: string;
  primaryHostname: string | null;
  branding: {
    communityName: string | null;
    tagline: string;
    welcomeText: string | null;
    logoUrl: string | null;
    accentColor: string;
  };
};

/** GET /api/v1/session */
export type SessionResponse = {
  person: { id: string; displayName: string; type: "adult" | "minor" };
  householdId: string | null;
  communities: Community[];
};

/** The signed-in person. */
export type Account = SessionResponse["person"];

/** GET /api/v1/devices */
export type DevicesResponse = {
  devices: {
    id: string;
    label: string;
    platform: "ios" | "android";
    appVersion: string | null;
    createdAt: string;
    lastSeenAt: string;
    current: boolean;
    signedIn: boolean;
    alertsOn: boolean;
  }[];
};

/** PUT and DELETE /api/v1/devices/current/push-token */
export type DeviceResponse = { device: DevicesResponse["devices"][number] };

/** GET and PUT /api/v1/alert-settings */
export type AlertSettingsResponse = {
  /** The person's switches for the community in the header. */
  settings: {
    push: boolean;
    email: boolean;
    text: boolean;
    textCriticalOnly: boolean;
    reminderPush: boolean;
    reminderEmail: boolean;
    reminderText: boolean;
  };
  thisPhone: { alertsOn: boolean };
  /** False while the server can't send alerts to iPhones. */
  serverReady: boolean;
  /** The person's own, newest first, from every community. */
  recent: { type: string; channel: "push" | "email" | "sms" | "rcs"; status: string; at: string }[];
};

/** What PUT /api/v1/alert-settings takes: the switches to change, at least one. */
export type AlertSettingsBody = Partial<AlertSettingsResponse["settings"]>;

/** POST /api/v1/alert-settings/test */
export type TestAlertResponse = { sent: true };

/** Which of Apple's push services gave out the token. */
export type PushEnvironment = "production" | "sandbox";

/** What PUT /api/v1/devices/current/push-token takes. The token is 64 to 200 lowercase hex characters. */
export type PushTokenBody = { token: string; environment: PushEnvironment };

type Direction = "to_event" | "from_event" | "round_trip" | "other";
type RideStatus = "confirmed" | "driver_en_route" | "arrived" | "picked_up" | "completed" | "cancelled" | "no_show";
type WaitlistStatus = "waiting" | "offered" | "accepted" | "declined" | "expired" | "left" | "removed" | "cancelled";

/**
 * A family's rides in one community. "Null for a helped child" means a child of
 * another family whom the person helps as a trusted adult. Every area is general,
 * never an address. apps/web/src/lib/api-v1/schemas.ts says more about each field.
 */
export type RideOverview = {
  /** The person and their children here, then the children they help. */
  people: {
    id: string;
    displayName: string;
    isSelf: boolean;
    /** True for a helped child. */
    actingFor: boolean;
    /** What a trusted adult may do for a helped child. Empty for the person's own family. */
    mayDo: ("request_rides" | "approve_rides" | "view_ride_details" | "receive_notifications")[];
  }[];
  events: {
    id: string;
    title: string;
    locationName: string | null;
    startsAt: string | null;
    endsAt: string | null;
    allDay: boolean;
  }[];
  /** The family's own requests, and those of helped children. */
  requests: {
    id: string;
    /** Null for a helped child. */
    publicRef: string | null;
    /** Null for a helped child, and for a ride that isn't for an event. */
    eventId: string | null;
    eventTitle: string | null;
    /** Null without an event, for one the person may not see, and for a helped child. */
    eventStartsAt: string | null;
    eventAllDay: boolean;
    passengerPersonId: string;
    passengerName: string;
    /** Null for a helped child. */
    direction: Direction | null;
    /** Null for a helped child. */
    seatsNeeded: number | null;
    status: "draft" | "pending_approval" | "open" | "matched" | "cancelled" | "completed";
    requestedPickupAt: string | null;
    pickupArea: string | null;
    dropoffArea: string | null;
    /** It waits for approval, and this person may give it. */
    needsApproval: boolean;
    offers: {
      id: string;
      driverName: string;
      status: "offered" | "accepted";
      /** Null for a helped child. */
      seatsOffered: number | null;
      proposedPickupAt: string | null;
    }[];
  }[];
  /** Rides the person drives, or that carry someone in their family or a helped child. */
  rides: {
    id: string;
    eventTitle: string | null;
    eventStartsAt: string | null;
    eventAllDay: boolean;
    /** Null when nobody set a time. */
    scheduledPickupAt: string | null;
    status: RideStatus;
    role: "driver" | "rider";
    driverName: string;
    passengerNames: string[];
    /** Null for a helped child. */
    remainingSeats: number | null;
    /** Every seat for riders, the taken ones included. Null on a ride the person doesn't drive. */
    seatsTotal: number | null;
    /** Null for a helped child. */
    pickupVerificationRequired: boolean | null;
    /** What to send to see the exact address. Null when this person can't. */
    pickupLocationId: string | null;
    dropoffLocationId: string | null;
    /** The only statuses this person may set next. */
    nextStatuses: RideStatus[];
    /** Only on rides the person drives. */
    waitlist?: {
      id: string;
      passengerName: string;
      seatsNeeded: number;
      position: number;
      status: WaitlistStatus;
      pickupArea: string | null;
    }[];
  }[];
  /** The family's own places in line. */
  waitlists: {
    id: string;
    rideId: string;
    eventTitle: string | null;
    passengerPersonId: string;
    passengerName: string;
    direction: Direction;
    /** Null when nobody set a time and there's no event, or the event is all day. */
    departureAt: string | null;
    eventStartsAt: string | null;
    eventAllDay: boolean;
    /** Null when it's no longer waiting. */
    position: number | null;
    waitlistLength: number;
    status: WaitlistStatus;
    awaitingApproval: boolean;
    endReason:
      | "accepted"
      | "declined"
      | "offer_expired"
      | "left"
      | "seated_elsewhere"
      | "ride_cancelled"
      | "ride_departed"
      | "waitlists_disabled"
      | "left_organization"
      | "request_closed"
      | "guardian_denied"
      | null;
    standbyOfferExpiresAt: string | null;
  }[];
  /** Upcoming carpools. Who drives isn't said before a match. */
  carpools: {
    rideId: string;
    eventTitle: string | null;
    eventStartsAt: string | null;
    eventAllDay: boolean;
    direction: Direction;
    departureAt: string | null;
    pickupArea: string | null;
    remainingSeats: number;
    waitlistLength: number;
    waitlistsEnabled: boolean;
  }[];
  /** Other families' requests that need a driver. Empty when driver.ready is false. */
  openRequests: {
    id: string;
    publicRef: string;
    eventTitle: string | null;
    eventStartsAt: string | null;
    eventAllDay: boolean;
    direction: Direction;
    seatsNeeded: number;
    requestedPickupAt: string | null;
    /** Null today: a rider isn't named before a match. */
    passengerName: string | null;
    pickupArea: string | null;
    /** This person's own open offer. */
    myOffer: { id: string; seatsOffered: number } | null;
  }[];
  driver: {
    ready: boolean;
    /** Null without a driver profile here. */
    seatCapacity: number | null;
    /** Where to finish driver setup. Only there when not ready. */
    setupUrl?: string;
  };
};

/** GET /api/v1/dashboard, and what every ride write answers. */
export type DashboardResponse = { dashboard: RideOverview };

/** One object type out of two, which the drift check can compare. */
type Flat<T> = { [K in keyof T]: T[K] };

type TrustedStatus = "active" | "paused" | "not_started" | "expired";
type MayDo = "request_rides" | "approve_rides" | "view_ride_details" | "receive_notifications";

/** GET /api/v1/trusted-adults, and what every trusted adult write answers. */
export type TrustedAdultsResponse = {
  /** Whether the person manages a household. */
  canManage: boolean;
  trustedAdults: {
    id: string;
    name: string;
    relationshipLabel: string | null;
    status: TrustedStatus;
    mayDo: MayDo[];
    allChildren: boolean;
    childNames: string[];
    endsAt: string | null;
  }[];
  invitations: {
    id: string;
    contactHint: string | null;
    relationshipLabel: string | null;
    sentAt: string;
    expiresAt: string;
  }[];
  /** The families the person helps. */
  familiesHelped: { id: string; householdName: string; status: TrustedStatus; mayDo: MayDo[]; endsAt: string | null }[];
};

/** POST /api/v1/trusted-adults */
export type TrustedAdultInviteResponse = Flat<
  TrustedAdultsResponse & {
    emailSent: boolean;
    /** The `id` in `invitations` of the one this call made. Not in there once it's no longer waiting, and null when it isn't known. */
    invitationId: string | null;
  }
>;

/** POST /api/v1/locations/{id}/view. Show the address when asked, and don't store or log it. */
export type LocationViewResponse = { location: { label: string | null; address: string } };

/** GET /api/v1/rides/{id}/passes. A code or its picture gets a rider checked in, so show it and don't store or log it. Read it once, then watch RidePassesStatusResponse. */
export type RidePassesResponse = {
  ride: {
    id: string;
    status: RideStatus;
    title: string;
    /** Null when nobody set a time and there's no event, or the event is all day. */
    pickupAt: string | null;
    eventStartsAt: string | null;
    eventAllDay: boolean;
    driverName: string;
    vehicle: string | null;
    /** The earliest a driver can scan. Null when the ride has no time. */
    opensAt: string | null;
  };
  /** Only the riders this person may show a pass for. */
  passes: {
    personId: string;
    name: string;
    /** The exact text inside the QR. Null once it's used or the ride is over. */
    code: string | null;
    /** The same text as a square PNG, in a data URL. Null with `code`. */
    qr: string | null;
    checkedInAt: string | null;
  }[];
  /** Whether the server can make a pass for Apple Wallet. */
  walletReady: boolean;
};

/** GET /api/v1/rides/{id}/passes/status: who is in, for the same riders as RidePassesResponse in the same order. This is the one to read again while a pass is on screen. */
export type RidePassesStatusResponse = {
  ride: { id: string; status: RideStatus };
  passes: { personId: string; checkedInAt: string | null }[];
};

/** POST /api/v1/rides/{id}/passes/{personId}/wallet-link. Whoever opens `url` gets the pass, once, so open it at once and don't store or log it. */
export type WalletLinkResponse = { url: string; expiresAt: string };

/** GET /api/v1/ride-passes/riders: the rides this person drives that are happening now. */
export type RidePassRidersResponse = {
  rides: {
    rideId: string;
    status: RideStatus;
    title: string;
    /** Null when nobody set a time and there's no event, or the event is all day. */
    pickupAt: string | null;
    eventStartsAt: string | null;
    eventAllDay: boolean;
    riders: {
      personId: string;
      name: string;
      checkedInAt: string | null;
      /** Only the rider's pass will do, and not a badge or their name. */
      needsPass: boolean;
    }[];
  }[];
};

/** POST /api/v1/ride-passes/scan and /api/v1/rides/{id}/riders/{personId}/check-in. A refusal has `message` and nothing about the rider. */
export type RideCheckInResponse = {
  result: "checked_in" | "already" | "refused";
  message: string;
  riderName?: string;
  rideId?: string;
  ridersLeft?: number;
  checkedInAt?: string;
};

/** The two-sided pickup check of one ride. Both phones show the same color, word and icon, and each side confirms. */
export type PickupCheck = {
  required: boolean;
  mode: "off" | "optional" | "recommended" | "required";
  /** The ride's first rider, the only one the check vouches for. Offer the check beside this rider only. */
  riderPersonId: string;
  /** The ride's newest check. Null when none was ever started. */
  check: {
    id: string;
    color: string;
    word: string;
    icon: string;
    status: "pending" | "driver_confirmed" | "passenger_confirmed" | "verified" | "expired";
    expiresAt: string;
    /** The side the caller confirms for. */
    myRole: "driver" | "rider";
    iConfirmed: boolean;
    theyConfirmed: boolean;
  } | null;
};

/** GET and POST /api/v1/rides/{id}/pickup-check */
export type PickupCheckResponse = { pickupCheck: PickupCheck };

/** POST /api/v1/rides/{id}/pickup-check/confirm. A verified check can move the ride, so the overview comes too. */
export type PickupCheckConfirmResponse = { pickupCheck: PickupCheck; dashboard: DashboardResponse["dashboard"] };

/** GET /api/v1/account */
export type AccountResponse = {
  requests: {
    id: string;
    type: "export" | "delete_account";
    status: "requested" | "processing" | "ready" | "scheduled" | "blocked" | "completed" | "cancelled" | "failed";
    scheduledFor: string | null;
    requestedAt: string;
    completedAt: string | null;
    cancelledAt: string | null;
  }[];
  deletionBlockers: { key: string; message: string; count?: number; items?: string[] }[];
};

/** POST /api/v1/auth/code/request */
export type CodeRequestResponse = { challengeId: string };

/** POST /api/v1/auth/code/verify and /api/v1/auth/passkey/verify */
export type CodeVerifyResponse = { token: string; expiresAt: string; session: SessionResponse };

/** POST /api/v1/auth/passkey/options */
export type PasskeyOptionsResponse = {
  flowId: string;
  options: { challenge: string; [key: string]: unknown };
};

/** POST /api/v1/attest/challenge */
export type AttestChallengeResponse = { challenge: string };
