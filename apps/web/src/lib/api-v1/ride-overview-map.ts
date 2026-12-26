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
  /** The person may cancel for the ride's first rider now: as family, as a guardian, or as a trusted adult before the driver leaves. */
  managesPrimary: boolean;
  /** The ride's first rider is the person, or someone they manage. */
  primaryInFamily: boolean;
  /** Only the riders the website names to this person. */
  passengerNames: string[];
};

/**
 * A child of another family whom the person helps as an active trusted adult, with
 * the rows getDelegateOverview gives the household page for this community.
 */
export type HelpedChild = {
  id: string;
  name: string;
  mayDo: RideOverview["people"][number]["mayDo"];
  /** The rides this child's own request started, which are the only ones the adult can cancel. */
  startedRideIds: ReadonlySet<string>;
  requests: Row[];
  pendingApprovals: Row[];
  rides: Row[];
};

/** What the dashboard doesn't say. Anything missing means no. */
export type RideOverviewFacts = {
  personId: string;
  /** Which of the dashboard's people belong to this community. */
  memberIds: ReadonlySet<string>;
  /** The events this person may see, with when each starts. */
  visibleEvents: ReadonlyMap<string, Date | null>;
  /** The rides, requests and places in line here whose event is all day. */
  allDayIds: ReadonlySet<string>;
  /** The carpools and places in line whose ride has no time anyone set, so its departure is the event's start. */
  untimedIds: ReadonlySet<string>;
  /** The event of each place in line, by entry. */
  waitlistEventIds: ReadonlyMap<string, string>;
  /** The riders whose requests this person may approve. */
  approvablePassengerIds: ReadonlySet<string>;
  rides: ReadonlyMap<string, RideFacts>;
  driver: RideOverview["driver"];
  /** The person's own open offers, by request. */
  myOffers: ReadonlyMap<string, { id: string; seatsOffered: number }>;
  children: readonly HelpedChild[];
};

/** A time as the app reads it. PostgreSQL gives a Date for a column and text inside JSON. */
const moment = (value: Date | string | null | undefined) => (value == null ? null : new Date(value).toISOString());

/** An event's start as sent, and whether it's all day. Without a start, nothing is said about the event. */
function eventStart(value: Date | string | null | undefined, id: string, facts: RideOverviewFacts) {
  const eventStartsAt = moment(value);
  return { eventStartsAt, eventAllDay: eventStartsAt !== null && facts.allDayIds.has(id) };
}

/** When a carpool leaves. An all-day event's start isn't a time, so it never stands in for one. */
const departure = (value: Date | string | null, id: string, facts: RideOverviewFacts) =>
  facts.allDayIds.has(id) && facts.untimedIds.has(id) ? null : moment(value);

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
  ...eventStart(facts.visibleEvents.get(row.event_id), row.id, facts),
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

/** While a ride has one of these, its driver may ask for the exact places. Any other status sends the driver no ID for them. */
const DRIVER_NEEDS_PLACES = new Set(["confirmed", "driver_en_route", "arrived", "picked_up"]);

function mapRide(row: Row, facts: RideOverviewFacts): RideOverview["rides"][number] {
  const isDriver = row.driver_person_id === facts.personId;
  const known: RideFacts = facts.rides.get(row.id) ?? { managesPrimary: false, primaryInFamily: false, passengerNames: [] };
  // For a rider without a place of their own, the dashboard falls back to the
  // first rider's. In a shared carpool that's another family's.
  const location = (viewers: string | null, primary: string | null) => {
    const maySee = isDriver ? DRIVER_NEEDS_PLACES.has(row.status) : known.primaryInFamily || viewers !== primary;
    return maySee ? viewers : null;
  };
  return {
    id: row.id,
    eventTitle: row.event_title,
    ...eventStart(row.event_starts_at, row.id, facts),
    scheduledPickupAt: moment(row.scheduled_pickup_at),
    status: row.status,
    role: isDriver ? "driver" : "rider",
    driverName: row.driver_name,
    passengerNames: known.passengerNames,
    remainingSeats: row.remaining_seats,
    // The column the seats route changes. Only the driver can.
    seatsTotal: isDriver ? row.capacity_snapshot ?? null : null,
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

/** Whether a ride is still at the only step where the household page has its Cancel Ride button. */
export const trustedAdultMayCancel = (status: string) => status === "confirmed";

/** The offers as the household page draws them: a button with the driver's name. All of them are open. */
const helpedOffers = (row: Row) => row.offers.map((offer: Row) => ({
  id: offer.id,
  driverName: offer.driverName,
  status: "offered" as const,
  seatsOffered: null,
  proposedPickupAt: null,
}));

/**
 * A child's requests as the household page draws them: the ones the adult may see,
 * and the ones waiting for their answer. A matched one is left to its ride, unless
 * the short view of the adult's own request is all they have.
 *
 * getDelegateOverview hands the page more than it draws, so only what's drawn is sent:
 * the event, the status and the offers, and for a request waiting for the adult's
 * answer also the pickup time and general area. The rest is null.
 */
function mapHelpedRequests(child: HelpedChild): RideOverview["requests"] {
  const waiting = new Map(child.pendingApprovals.map((row) => [row.id, row]));
  const shown = new Map(child.requests.filter((row) => row.status !== "matched" || row.limitedView).map((row) => [row.id, row]));
  return [...new Map([...waiting, ...shown]).values()].map((row) => ({
    id: row.id,
    publicRef: null,
    eventId: null,
    eventStartsAt: null,
    eventAllDay: false,
    direction: null,
    seatsNeeded: null,
    dropoffArea: null,
    eventTitle: row.event_title,
    passengerPersonId: child.id,
    passengerName: child.name,
    status: row.status,
    requestedPickupAt: moment(waiting.get(row.id)?.requested_pickup_at),
    pickupArea: waiting.get(row.id)?.pickup_area ?? null,
    needsApproval: waiting.has(row.id),
    offers: shown.has(row.id) ? helpedOffers(row) : [],
  }));
}

/** The rides of the children a person helps, each once. A ride that's also in the dashboard is mapped from there. */
function mapHelpedRides(facts: RideOverviewFacts, alreadyMapped: ReadonlySet<string>): RideOverview["rides"] {
  const rides = new Map<string, RideOverview["rides"][number]>();
  for (const child of facts.children) for (const row of child.rides) {
    if (alreadyMapped.has(row.id)) continue;
    const ride: RideOverview["rides"][number] = rides.get(row.id) ?? {
      id: row.id,
      eventTitle: row.event_title,
      ...eventStart(row.event_starts_at, row.id, facts),
      scheduledPickupAt: moment(row.scheduled_pickup_at),
      status: row.status,
      role: "rider",
      driverName: row.driver_name,
      passengerNames: [],
      // The page doesn't say these, or show a button for the exact places.
      remainingSeats: null,
      seatsTotal: null,
      pickupVerificationRequired: null,
      pickupLocationId: null,
      dropoffLocationId: null,
      nextStatuses: [],
    };
    ride.passengerNames.push(child.name);
    if (row.canManage && trustedAdultMayCancel(row.status) && child.startedRideIds.has(row.id)) ride.nextStatuses = ["cancelled"];
    rides.set(row.id, ride);
  }
  return [...rides.values()];
}

export function mapRideOverview(dashboard: DashboardRows, facts: RideOverviewFacts): RideOverview {
  // A carpool or open request names its event, so it goes when the event may not be seen.
  const mayShow = (row: Row) => row.event_id === null || facts.visibleEvents.has(row.event_id);
  const myOffer = (requestId: string) => {
    const offer = facts.myOffers.get(requestId);
    return offer ? { id: offer.id, seatsOffered: offer.seatsOffered } : null;
  };
  return {
    people: [
      ...dashboard.people.filter((row) => facts.memberIds.has(row.id)).map((row) => ({
        id: row.id,
        displayName: row.preferred_name || row.display_name,
        isSelf: row.id === facts.personId,
        actingFor: false,
        mayDo: [],
      })),
      ...facts.children.map((child) => ({ id: child.id, displayName: child.name, isSelf: false, actingFor: true, mayDo: child.mayDo })),
    ],
    events: dashboard.events.filter((row) => facts.visibleEvents.has(row.id)).map((row) => ({
      id: row.id,
      title: row.title,
      locationName: row.location_name,
      startsAt: moment(row.starts_at),
      endsAt: moment(row.ends_at),
      allDay: row.all_day,
    })),
    requests: [...dashboard.requests.map((row) => mapRequest(row, facts)), ...facts.children.flatMap(mapHelpedRequests)],
    rides: [...dashboard.rides.map((row) => mapRide(row, facts)), ...mapHelpedRides(facts, new Set(dashboard.rides.map((row) => row.id)))],
    waitlists: dashboard.waitlists.map((row) => ({
      id: row.id,
      rideId: row.ride_id,
      eventTitle: row.event_title,
      passengerPersonId: row.passenger_person_id,
      passengerName: row.passenger_name,
      direction: row.direction,
      departureAt: departure(row.departure_at, row.id, facts),
      ...eventStart(facts.visibleEvents.get(facts.waitlistEventIds.get(row.id) ?? ""), row.id, facts),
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
      ...eventStart(facts.visibleEvents.get(row.event_id), row.id, facts),
      direction: row.direction,
      departureAt: departure(row.departure_at, row.id, facts),
      pickupArea: row.pickup_area,
      remainingSeats: row.open_seats,
      waitlistLength: row.waitlist_count,
      waitlistsEnabled: row.waitlists_enabled === true,
    })),
    // Only for someone who may offer. Nobody else needs to know who is looking for a ride.
    openRequests: !facts.driver.ready ? [] : dashboard.openRequests.filter(mayShow).map((row) => ({
      id: row.id,
      publicRef: row.public_ref,
      eventTitle: row.event_title,
      ...eventStart(row.event_starts_at, row.id, facts),
      direction: row.direction,
      seatsNeeded: row.seats_needed,
      requestedPickupAt: moment(row.requested_pickup_at),
      // The website's driver page doesn't name the rider before a match, so this doesn't either.
      passengerName: null,
      pickupArea: row.pickup_area,
      myOffer: myOffer(row.id),
    })),
    driver: facts.driver,
  };
}
