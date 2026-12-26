// Which fields of a family's rides reach a phone. The website's dashboard holds
// whole database rows, so every field here is picked by name and nothing is
// spread. Pure functions only. Keep imports relative so tests can load this file.
import type { z } from "zod";
import { canActorTransitionRide, canTransitionRide, RIDE_STATUSES, type RideStatus } from "../ride-policy.ts";
import { waitlistEndReason, type rideOverviewSchema } from "./schemas.ts";

export type RideOverview = z.infer<typeof rideOverviewSchema>;

type Row = Record<string, any>;
/** The parts of getProductDashboard's answer that are read. */
export type DashboardRows = Record<"people" | "events" | "requests" | "rides" | "waitlists" | "carpools" | "openRequests", Row[]>;

export type RideFacts = {
  /** The person asked for the ride's first request, or may act on it as a guardian or trusted adult. */
  managesPrimary: boolean;
  /** The ride's first rider is the person, or someone they manage. */
  primaryInFamily: boolean;
  /** Only the riders the website names to this person. */
  passengerNames: string[];
};

/** What the dashboard doesn't say. Anything missing means no. */
export type RideOverviewFacts = {
  personId: string;
  /** Which of the dashboard's people belong to this community. */
  memberIds: ReadonlySet<string>;
  /** The events this person may see, with when each starts. */
  visibleEvents: ReadonlyMap<string, Date | null>;
  /** The riders whose requests this person may approve. */
  approvablePassengerIds: ReadonlySet<string>;
  rides: ReadonlyMap<string, RideFacts>;
  driver: RideOverview["driver"];
};

/** A time as the app reads it. PostgreSQL gives a Date for a column and text inside JSON. */
const moment = (value: Date | string | null | undefined) => (value == null ? null : new Date(value).toISOString());

/** Where a ride may go next when this person is the one asking. transitionRide decides the same way. */
export function nextStatusesFor(status: string, actor: { isDriver: boolean; managesPrimary: boolean }): RideStatus[] {
  return RIDE_STATUSES.filter((toStatus) => canTransitionRide(status, toStatus)
    && canActorTransitionRide({ actorIsDriver: actor.isDriver, actorManagesPrimary: actor.managesPrimary, toStatus }));
}

/**
 * The offers that may name their driver. The website draws only open ones, and an
 * accepted driver is named on the ride. Whoever declined, withdrew or ran out of
 * time isn't named.
 */
const NAMED_OFFERS = new Set(["offered", "accepted"]);

const mapRequest = (row: Row, facts: RideOverviewFacts): RideOverview["requests"][number] => ({
  id: row.id,
  publicRef: row.public_ref,
  eventId: row.event_id,
  eventTitle: row.event_title,
  passengerPersonId: row.passenger_person_id,
  passengerName: row.passenger_name,
  direction: row.direction,
  seatsNeeded: row.seats_needed,
  status: row.status,
  requestedPickupAt: moment(row.requested_pickup_at),
  pickupArea: row.pickup_area,
  dropoffArea: row.dropoff_area,
  needsApproval: row.status === "pending_approval" && facts.approvablePassengerIds.has(row.passenger_person_id),
  offers: row.offers.filter((offer: Row) => NAMED_OFFERS.has(offer.status)).map((offer: Row) => ({
    id: offer.id,
    driverName: offer.driverName,
    status: offer.status,
    seatsOffered: offer.seatsOffered,
    proposedPickupAt: moment(offer.proposedPickupAt),
  })),
});

function mapRide(row: Row, facts: RideOverviewFacts): RideOverview["rides"][number] {
  const isDriver = row.driver_person_id === facts.personId;
  const known: RideFacts = facts.rides.get(row.id) ?? { managesPrimary: false, primaryInFamily: false, passengerNames: [] };
  // For a rider without a place of their own, the dashboard falls back to the
  // first rider's. In a shared carpool that's another family's.
  const location = (viewers: string | null, primary: string | null) => (isDriver || known.primaryInFamily || viewers !== primary ? viewers : null);
  return {
    id: row.id,
    eventTitle: row.event_title,
    eventStartsAt: moment(row.event_starts_at),
    status: row.status,
    role: isDriver ? "driver" : "rider",
    driverName: row.driver_name,
    passengerNames: known.passengerNames,
    remainingSeats: row.remaining_seats,
    pickupVerificationRequired: row.pickup_verification_required,
    pickupLocationId: location(row.viewer_pickup_location_id, row.primary_pickup_location_id),
    dropoffLocationId: location(row.viewer_dropoff_location_id, row.primary_dropoff_location_id),
    nextStatuses: nextStatusesFor(row.status, { isDriver, managesPrimary: known.managesPrimary }),
    ...(isDriver ? {
      waitlist: (row.waitlist ?? []).map((entry: Row) => ({
        id: entry.id,
        passengerName: entry.passenger_name,
        seatsNeeded: entry.seats_needed,
        position: entry.position,
        status: entry.status,
        pickupArea: entry.pickup_area,
      })),
    } : {}),
  };
}

export function mapRideOverview(dashboard: DashboardRows, facts: RideOverviewFacts): RideOverview {
  // A carpool or open request names its event, so it goes when the event may not be seen.
  const mayShow = (row: Row) => row.event_id === null || facts.visibleEvents.has(row.event_id);
  return {
    people: dashboard.people.filter((row) => facts.memberIds.has(row.id)).map((row) => ({
      id: row.id,
      displayName: row.preferred_name || row.display_name,
      isSelf: row.id === facts.personId,
    })),
    events: dashboard.events.filter((row) => facts.visibleEvents.has(row.id)).map((row) => ({
      id: row.id,
      title: row.title,
      locationName: row.location_name,
      startsAt: moment(row.starts_at),
      endsAt: moment(row.ends_at),
      allDay: row.all_day,
    })),
    requests: dashboard.requests.map((row) => mapRequest(row, facts)),
    rides: dashboard.rides.map((row) => mapRide(row, facts)),
    waitlists: dashboard.waitlists.map((row) => ({
      id: row.id,
      rideId: row.ride_id,
      eventTitle: row.event_title,
      passengerPersonId: row.passenger_person_id,
      passengerName: row.passenger_name,
      direction: row.direction,
      departureAt: moment(row.departure_at),
      position: row.position,
      waitlistLength: row.waitlist_count,
      status: row.status,
      awaitingApproval: row.status === "waiting" && (row.request_status === "pending_approval" || row.guardian_approval_status === "pending"),
      endReason: waitlistEndReason.safeParse(row.end_reason).data ?? null,
      standbyOfferExpiresAt: row.status === "offered" ? moment(row.offer_expires_at) : null,
    })),
    // No driver here: the website doesn't say who drives a carpool before someone has a seat in it.
    carpools: dashboard.carpools.filter(mayShow).map((row) => ({
      rideId: row.id,
      eventTitle: row.event_title,
      eventStartsAt: moment(facts.visibleEvents.get(row.event_id)),
      direction: row.direction,
      departureAt: moment(row.departure_at),
      pickupArea: row.pickup_area,
      remainingSeats: row.open_seats,
      waitlistLength: row.waitlist_count,
      waitlistsEnabled: row.waitlists_enabled === true,
    })),
    openRequests: dashboard.openRequests.filter(mayShow).map((row) => ({
      id: row.id,
      publicRef: row.public_ref,
      eventTitle: row.event_title,
      eventStartsAt: moment(row.event_starts_at),
      direction: row.direction,
      seatsNeeded: row.seats_needed,
      requestedPickupAt: moment(row.requested_pickup_at),
      // The website's driver page doesn't name the rider before a match, so this doesn't either.
      passengerName: null,
      pickupArea: row.pickup_area,
    })),
    driver: facts.driver,
  };
}
