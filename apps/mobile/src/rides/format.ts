// How a ride's times, direction and status read on screen.
import type { RideOverview, TrustedAdultsResponse } from "../api/types";
import { t, type StringKey } from "../strings";

type Direction = RideOverview["carpools"][number]["direction"];
type Status = RideOverview["rides"][number]["status"] | RideOverview["requests"][number]["status"];

const DIRECTIONS: Record<Direction, StringKey> = {
  to_event: "directionToEvent",
  from_event: "directionFromEvent",
  round_trip: "directionRoundTrip",
  other: "directionOther",
};

const STATUSES: Record<Status, StringKey> = {
  confirmed: "statusConfirmed",
  driver_en_route: "statusOnTheWay",
  arrived: "statusArrived",
  picked_up: "statusPickedUp",
  completed: "statusCompleted",
  cancelled: "statusCancelled",
  no_show: "statusNoShow",
  draft: "statusDraft",
  pending_approval: "statusPendingApproval",
  open: "statusOpen",
  matched: "statusMatched",
};

type Entry = RideOverview["waitlists"][number];

const OVER: Status[] = ["completed", "cancelled", "no_show"];

/** For a ride, wherever its status came from. */
export const isOver = ({ status }: { status: Status }) => OVER.includes(status);

const WAITLIST_STATUSES: Record<Entry["status"], StringKey> = {
  waiting: "waitlistWaiting",
  offered: "waitlistOffered",
  accepted: "waitlistAccepted",
  declined: "waitlistDeclined",
  expired: "waitlistExpired",
  left: "waitlistLeft",
  removed: "waitlistRemoved",
  cancelled: "waitlistCancelled",
};

const WAITLIST_ENDS: Record<NonNullable<Entry["endReason"]>, StringKey> = {
  accepted: "endedAccepted",
  declined: "endedDeclined",
  offer_expired: "endedOfferExpired",
  left: "endedLeft",
  seated_elsewhere: "endedSeatedElsewhere",
  ride_cancelled: "endedRideCancelled",
  ride_departed: "endedRideDeparted",
  waitlists_disabled: "endedWaitlistsOff",
  left_organization: "endedLeftCommunity",
  request_closed: "endedRequestClosed",
  guardian_denied: "endedGuardianDenied",
};

const DAY = { weekday: "short", month: "short", day: "numeric" } as const;
const TIME = { hour: "numeric", minute: "2-digit" } as const;

/** The time of day, in the phone's own language and time zone. */
export const rideTime = (iso: string) =>
  new Date(iso).toLocaleTimeString(undefined, TIME);

/** The day, in the phone's own language and time zone. */
export const rideDay = (iso: string) =>
  new Date(iso).toLocaleDateString(undefined, DAY);

/** The time alone when it's today by `now`, and the day with it when it isn't. */
export const rideTimeFrom = (iso: string, now: number) =>
  new Date(iso).toDateString() === new Date(now).toDateString() ? rideTime(iso) : rideDayAndTime(iso);

/** Both, joined the way the phone's language joins them. */
export const rideDayAndTime = (iso: string) => new Date(iso).toLocaleString(undefined, { ...DAY, ...TIME });

/** With the year, for an end that may be far off. */
export const dateAndTime = (iso: string) =>
  new Date(iso).toLocaleString(undefined, { ...DAY, ...TIME, year: "numeric" });

/**
 * The calendar day of an all-day event, at midnight on this phone. Calendars store
 * it as midnight UTC, which in America would otherwise read as the day before.
 */
export function eventDay(startsAt: string): Date {
  const at = new Date(startsAt);
  return at.getUTCHours() === 0 && at.getUTCMinutes() === 0
    ? new Date(at.getUTCFullYear(), at.getUTCMonth(), at.getUTCDate())
    : new Date(at.getFullYear(), at.getMonth(), at.getDate());
}

/** When an event is: its day alone when it lasts all day. */
export const eventTime = (startsAt: string, allDay: boolean) =>
  allDay ? rideDay(eventDay(startsAt).toISOString()) : rideDayAndTime(startsAt);

/** What says when a ride, a request, a carpool or a place in line happens. Each has some of these. */
export type Timed = {
  scheduledPickupAt?: string | null;
  requestedPickupAt?: string | null;
  departureAt?: string | null;
  eventStartsAt?: string | null;
  eventAllDay?: boolean;
};

const setTime = (item: Timed) => item.scheduledPickupAt ?? item.requestedPickupAt ?? item.departureAt ?? null;

/** True when all that's known is the day of an all-day event. */
export const isWholeDay = (item: Timed) => setTime(item) === null && Boolean(item.eventStartsAt && item.eventAllDay);

/** The moment to sort by: a set time, or else the event's start, or its day's midnight when it lasts all day. */
export function rideInstant(item: Timed): Date | null {
  const set = setTime(item);
  if (set) return new Date(set);
  if (!item.eventStartsAt) return null;
  return item.eventAllDay ? eventDay(item.eventStartsAt) : new Date(item.eventStartsAt);
}

/** The words for when it happens: a set time if there is one, otherwise the event's. */
export function rideWhen(item: Timed): string {
  const set = setTime(item);
  if (set) return rideDayAndTime(set);
  return item.eventStartsAt ? eventTime(item.eventStartsAt, Boolean(item.eventAllDay)) : t("timeNotSet");
}

/** A carpool may one day go a way this app doesn't know, and its card still has to draw. */
export const directionLabel = (direction: Direction) => t(DIRECTIONS[direction] ?? "directionNotListed");

const SPOKEN_RIDES: Record<Direction, StringKey> = {
  to_event: "rideTo",
  from_event: "rideHomeFrom",
  round_trip: "roundTripFor",
  other: "rideFor",
};

/** For VoiceOver, so the ride there and the ride home for one event don't sound the same. */
export const spokenRide = (direction: Direction, eventTitle: string | null) =>
  t(SPOKEN_RIDES[direction] ?? "rideFor").replace("{event}", () => eventTitle ?? t("theEvent"));

// The server may one day send a value this app doesn't know. It still gets words,
// since t() throws without a key and that would replace the whole app.

/** For a ride or for a request. */
export const statusLabel = (status: Status) => t(STATUSES[status] ?? "notListed");
/** For a place in line. */
export const waitlistStatusLabel = (status: Entry["status"]) => t(WAITLIST_STATUSES[status] ?? "notListed");
export const waitlistEndLabel = (reason: NonNullable<Entry["endReason"]>) => t(WAITLIST_ENDS[reason] ?? "notListed");

type Offer = RideOverview["requests"][number]["offers"][number];

/** Null for an offer that's still open, which its Accept button says. */
export const offerStatusLabel = (status: Offer["status"]) =>
  status === "offered" ? null : t(status === "accepted" ? "offerAccepted" : "notListed");

type Trusted = TrustedAdultsResponse["trustedAdults"][number];

const MAY_DO: Record<Trusted["mayDo"][number], StringKey> = {
  request_rides: "mayRequestRides",
  approve_rides: "mayApproveRides",
  view_ride_details: "mayViewRideDetails",
  receive_notifications: "mayReceiveAlerts",
};

const TRUSTED_STATUSES: Record<Trusted["status"], StringKey> = {
  active: "trustedActive",
  paused: "trustedPaused",
  not_started: "trustedNotStarted",
  expired: "trustedExpired",
};

/** A permission this app doesn't know is still said to be there, never left out. */
export const mayDoLabel = (scope: Trusted["mayDo"][number]) => t(MAY_DO[scope] ?? "notListed");
export const trustedStatusLabel = (status: Trusted["status"]) => t(TRUSTED_STATUSES[status] ?? "notListed");
export const mayDoLine = (mayDo: Trusted["mayDo"]) => t("mayLine").replace("{list}", () => mayDo.map(mayDoLabel).join(", "));
export const accessEndLine = (endsAt: string | null) =>
  endsAt ? t("accessEnds").replace("{when}", () => dateAndTime(endsAt)) : t("noEndDate");
