// Made-up ride overviews and ride passes, typed like the server's answer so a test can't drift from it.
import type { PickupCheck, RideCheckInResponse, RideOverview, RidePassesResponse, RidePassesStatusResponse, RidePassRidersResponse } from "../src/api/types";

export type Part<K extends "people" | "events" | "requests" | "rides" | "openRequests"> = RideOverview[K][number];

export const overview = (more: Partial<RideOverview> = {}): RideOverview => ({
  people: [],
  events: [],
  requests: [],
  rides: [],
  waitlists: [],
  carpools: [],
  openRequests: [],
  driver: { ready: false, seatCapacity: null },
  ...more,
});

export const event = (title: string, startsAt: string | null, more: Partial<Part<"events">> = {}): Part<"events"> => ({
  id: title,
  title,
  locationName: null,
  startsAt,
  endsAt: null,
  allDay: false,
  ...more,
});

export const ride = (
  title: string,
  scheduledPickupAt: string | null,
  status: Part<"rides">["status"] = "confirmed",
  more: Partial<Part<"rides">> = {},
): Part<"rides"> => ({
  id: title,
  eventTitle: title,
  eventStartsAt: null,
  eventAllDay: false,
  scheduledPickupAt,
  status,
  role: "rider",
  driverName: "Test Driver",
  passengerNames: [],
  remainingSeats: 2,
  seatsTotal: null,
  pickupVerificationRequired: false,
  pickupLocationId: null,
  dropoffLocationId: null,
  nextStatuses: [],
  ...more,
});

export const request = (id: string, status: Part<"requests">["status"], more: Partial<Part<"requests">> = {}): Part<"requests"> => ({
  id,
  publicRef: `REF-${id}`,
  eventId: null,
  eventTitle: null,
  eventStartsAt: null,
  eventAllDay: false,
  passengerPersonId: "p",
  passengerName: "Test Child",
  direction: "to_event",
  seatsNeeded: 1,
  status,
  requestedPickupAt: null,
  pickupArea: null,
  dropoffArea: null,
  needsApproval: false,
  offers: [],
  ...more,
});

export const openRequest = (id: string, more: Partial<Part<"openRequests">> = {}): Part<"openRequests"> => ({
  id,
  publicRef: `REF-${id}`,
  eventTitle: "Away Game",
  eventStartsAt: null,
  eventAllDay: false,
  direction: "to_event",
  seatsNeeded: 1,
  requestedPickupAt: null,
  passengerName: null,
  pickupArea: "Test Town",
  myOffer: null,
  ...more,
});

export const carpool = (rideId: string, more: Partial<RideOverview["carpools"][number]> = {}): RideOverview["carpools"][number] => ({
  rideId,
  eventTitle: "Away Game",
  eventStartsAt: null,
  eventAllDay: false,
  direction: "to_event",
  departureAt: null,
  pickupArea: "Test Town",
  remainingSeats: 0,
  waitlistLength: 0,
  waitlistsEnabled: true,
  ...more,
});

/** One of the family's own places in line. */
export const place = (id: string, more: Partial<RideOverview["waitlists"][number]> = {}): RideOverview["waitlists"][number] => ({
  id,
  rideId: "c1",
  eventTitle: "Away Game",
  passengerPersonId: "kid",
  passengerName: "Test Child",
  direction: "to_event",
  departureAt: null,
  eventStartsAt: null,
  eventAllDay: false,
  position: 2,
  waitlistLength: 3,
  status: "waiting",
  awaitingApproval: false,
  endReason: null,
  standbyOfferExpiresAt: null,
  ...more,
});

type Pass = RidePassesResponse["passes"][number];

/** A pass that can be scanned. Its code and picture hold `name`, so a test can look for them anywhere. */
export const pass = (name: string, more: Partial<Pass> = {}): Pass => ({
  personId: name,
  name,
  code: `https://bandwagon.club/app/rides/scan#p=code-${name.replace(/ /g, "-")}`,
  qr: `data:image/png;base64,picture-${name.replace(/ /g, "-")}`,
  checkedInAt: null,
  ...more,
});

/** One that was used, which has no code or picture left. */
export const usedPass = (name: string): Pass => pass(name, { code: null, qr: null, checkedInAt: "2026-01-05T18:00:00.000Z" });

/** What GET /api/v1/rides/{id}/passes answers. */
export const ridePasses = (
  passes: Pass[],
  ride: Partial<RidePassesResponse["ride"]> = {},
  walletReady = false,
): RidePassesResponse => ({
  ride: {
    id: "r1",
    status: "driver_en_route",
    title: "Away Game",
    pickupAt: "2026-01-05T18:00:00.000Z",
    eventStartsAt: null,
    eventAllDay: false,
    driverName: "Dana Driver",
    vehicle: "Blue Test Van",
    opensAt: "2026-01-05T12:00:00.000Z",
    ...ride,
  },
  passes,
  walletReady,
});

/** What GET /api/v1/rides/{id}/passes/status answers when that is what's true. */
export const passesStatus = ({ ride, passes }: RidePassesResponse): RidePassesStatusResponse => ({
  ride: { id: ride.id, status: ride.status },
  passes: passes.map(({ personId, checkedInAt }) => ({ personId, checkedInAt })),
});

type Drive = RidePassRidersResponse["rides"][number];

/** One rider on the driver's list, not in yet. */
export const rider = (name: string, more: Partial<Drive["riders"][number]> = {}): Drive["riders"][number] => ({
  personId: name.replace(/ /g, "-"),
  name,
  checkedInAt: null,
  needsPass: false,
  ...more,
});

/** One ride the person drives now, as GET /api/v1/ride-passes/riders lists it. */
export const drive = (riders: Drive["riders"], more: Partial<Drive> = {}): Drive => ({
  rideId: "d1",
  status: "arrived",
  title: "Away Game",
  pickupAt: "2026-01-05T18:00:00.000Z",
  eventStartsAt: null,
  eventAllDay: false,
  riders,
  ...more,
});

/** What a scan and a check-in by name answer once the rider is in. */
export const checkIn = (name: string, more: Partial<RideCheckInResponse> = {}): RideCheckInResponse => ({
  result: "checked_in",
  message: `${name} is checked in.`,
  riderName: name,
  rideId: "d1",
  ridersLeft: 0,
  checkedInAt: "2026-01-05T18:00:00.000Z",
  ...more,
});

/** A pickup check that's open and that nobody has confirmed, as the driver's phone gets it. Null for none started. It's for Pat Sample, as rider() makes one. */
export const pickupCheck = (
  more: Partial<NonNullable<PickupCheck["check"]>> | null = {},
  whole: Partial<Omit<PickupCheck, "check">> = {},
): PickupCheck => ({
  required: true,
  mode: "required",
  riderPersonId: "Pat-Sample",
  ...whole,
  check: more && {
    id: "c1",
    color: "Blue",
    word: "Rocket",
    icon: "🚀",
    status: "pending",
    expiresAt: "2099-01-05T18:10:00.000Z",
    myRole: "driver",
    iConfirmed: false,
    theyConfirmed: false,
    ...more,
  },
});
