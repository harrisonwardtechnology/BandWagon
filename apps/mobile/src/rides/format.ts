// How a ride's times, direction and status read on screen.
import type { RideOverview } from "../api/types";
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

const DAY = { weekday: "short", month: "short", day: "numeric" } as const;
const TIME = { hour: "numeric", minute: "2-digit" } as const;

/** The time of day, in the phone's own language and time zone. */
export const rideTime = (iso: string) =>
  new Date(iso).toLocaleTimeString(undefined, TIME);

/** The day, in the phone's own language and time zone. */
export const rideDay = (iso: string) =>
  new Date(iso).toLocaleDateString(undefined, DAY);

/** Both, joined the way the phone's language joins them. */
export const rideDayAndTime = (iso: string) => new Date(iso).toLocaleString(undefined, { ...DAY, ...TIME });

export const directionLabel = (direction: Direction) => t(DIRECTIONS[direction]);

/** For a ride or for a request. */
export const statusLabel = (status: Status) => t(STATUSES[status]);
