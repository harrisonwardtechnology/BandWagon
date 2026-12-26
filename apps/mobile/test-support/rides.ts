// Made-up ride overviews, typed like the server's answer so a test can't drift from it.
import type { RideOverview } from "../src/api/types";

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
