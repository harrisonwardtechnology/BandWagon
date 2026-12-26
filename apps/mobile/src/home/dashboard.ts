// What Home shows of the ride overview, which src/rides/store.ts fetches and holds.
import { useState } from "react";

import type { RideOverview } from "../api/types";
import { isWholeDay, rideInstant, rideWhen } from "../rides/format";
import { useRides } from "../rides/store";
import { useNow } from "../rides/useNow";
import { useSession } from "../session/SessionProvider";
import { t } from "../strings";

type Event = RideOverview["events"][number];
type Ride = RideOverview["rides"][number];

const DAY = 24 * 60 * 60 * 1000;
const UNDER_WAY: Ride["status"][] = ["driver_en_route", "arrived", "picked_up"];

/** Still waiting, for a driver or a guardian. A matched request is shown as its ride. */
export const isWaiting = ({ status }: RideOverview["requests"][number]) =>
  status === "open" || status === "pending_approval";

const timed = ({ startsAt, allDay }: Event) => ({ eventStartsAt: startsAt, eventAllDay: allDay });

/** The moment to sort an event by. Zero for one with no start, which is only ever sorted with its like. */
const eventAt = (event: Event) => rideInstant(timed(event))?.getTime() ?? 0;

/** Midnight this morning, on this phone. */
const startOfDay = (now: number) => new Date(now).setHours(0, 0, 0, 0);

/** An all-day event is still to come for its whole day. */
const hasStarted = (event: Event, now: number) =>
  event.startsAt !== null && eventAt(event) < (event.allDay ? startOfDay(now) : now);

/** When an event is, its day alone when it lasts all day, and that it has started once it has. */
export function eventWhen(event: Event, now: number): string {
  const when = rideWhen(timed(event));
  return hasStarted(event, now) ? t("eventStarted").replace("{when}", () => when) : when;
}

/** The events that haven't started, the soonest first. An all-day one stays for its whole day. */
export const upcomingEvents = (events: Event[], now: number): Event[] =>
  events
    .filter((event) => event.startsAt !== null && !hasStarted(event, now))
    .sort((a, b) => eventAt(a) - eventAt(b));

/**
 * Every event the server sent, since a ride home is asked for once one is under way:
 * the ones to come, then any with no start, then the started ones, the latest first.
 */
export const listedEvents = (events: Event[], now: number): Event[] => [
  ...upcomingEvents(events, now),
  ...events.filter((event) => event.startsAt === null),
  ...events.filter((event) => hasStarted(event, now)).sort((a, b) => eventAt(b) - eventAt(a)),
];

/** The next event, the next ride and how many of the family's requests are still open. */
export function summarize({ events, rides, requests }: RideOverview, now: number) {
  const nextEvent = upcomingEvents(events, now)[0] ?? null;

  // A ride under way comes first. A day-old one was never marked finished.
  const rank = (ride: Ride) => (UNDER_WAY.includes(ride.status) ? 0 : 1);
  const today = startOfDay(now);
  const nextRide =
    rides
      .filter((ride) => {
        const at = rideInstant(ride)?.getTime();
        if (at === undefined) return false;
        if (UNDER_WAY.includes(ride.status)) return at >= now - DAY;
        // With only an all-day event's day to go by, it's still to come all that day.
        return ride.status === "confirmed" && at >= (isWholeDay(ride) ? today : now);
      })
      .sort((a, b) => rank(a) - rank(b) || rideInstant(a)!.getTime() - rideInstant(b)!.getTime())[0] ?? null;

  const openRequests = requests.filter(isWaiting).length;
  return { nextEvent, nextRide, openRequests };
}

/** The summary of the shared ride overview, for the community on screen. */
export function useDashboard() {
  const { communityId } = useSession();
  const { overview, state, refresh: ask } = useRides();
  const now = useNow();
  const summary = overview ? summarize(overview, now) : null;

  // Kept by community, so a pull in one doesn't spin on in the next.
  const [pulled, setPulled] = useState<string | null>(null);
  const refresh = async () => {
    setPulled(communityId);
    await ask();
    setPulled((before) => (before === communityId ? null : before));
  };

  return { summary, now, state, refreshing: pulled !== null && pulled === communityId, refresh: () => void refresh() };
}
