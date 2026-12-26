// What Home shows of the ride overview, which src/rides/store.ts fetches and holds.
import { useMemo, useState } from "react";

import type { RideOverview } from "../api/types";
import { rideDay, rideDayAndTime } from "../rides/format";
import { useRides } from "../rides/store";
import { useSession } from "../session/SessionProvider";

type Event = RideOverview["events"][number];
type Ride = RideOverview["rides"][number];

const DAY = 24 * 60 * 60 * 1000;
// The statuses the website counts as "Active Ride Requests" on its product home,
// apps/web/src/app/app/page.tsx. Keep the two the same.
const STILL_OPEN: RideOverview["requests"][number]["status"][] = ["open", "pending_approval", "matched"];
const UNDER_WAY: Ride["status"][] = ["driver_en_route", "arrived", "picked_up"];

/** When a ride is: its pickup, or its event when nobody set a time. */
export const rideAt = (ride: Ride) => ride.scheduledPickupAt ?? ride.eventStartsAt;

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
export const eventWhen = ({ startsAt, allDay }: Event) =>
  startsAt === null ? null : allDay ? rideDay(eventDay(startsAt).toISOString()) : rideDayAndTime(startsAt);

/** The events that haven't started, the soonest first. An all-day one stays for its whole day. */
export function upcomingEvents(events: Event[], now = new Date()): Event[] {
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  return events
    .filter(
      (event) =>
        event.startsAt !== null &&
        (event.allDay ? eventDay(event.startsAt) >= today : new Date(event.startsAt) >= now),
    )
    .sort((a, b) => Date.parse(a.startsAt!) - Date.parse(b.startsAt!));
}

/** The next event, the next ride and how many of the family's requests are still open. */
export function summarize({ events, rides, requests }: RideOverview, now = new Date()) {
  const nextEvent = upcomingEvents(events, now)[0] ?? null;

  // A ride under way comes first. A day-old one was never marked finished.
  const rank = (ride: Ride) => (UNDER_WAY.includes(ride.status) ? 0 : 1);
  const nextRide =
    rides
      .filter((ride) => {
        const time = rideAt(ride);
        if (!time) return false;
        const at = Date.parse(time);
        if (UNDER_WAY.includes(ride.status)) return at >= now.getTime() - DAY;
        return ride.status === "confirmed" && at >= now.getTime();
      })
      .sort((a, b) => rank(a) - rank(b) || Date.parse(rideAt(a)!) - Date.parse(rideAt(b)!))[0] ?? null;

  const openRequests = requests.filter((request) => STILL_OPEN.includes(request.status)).length;
  return { nextEvent, nextRide, openRequests };
}

/** The summary of the shared ride overview, for the community on screen. */
export function useDashboard() {
  const { communityId } = useSession();
  const { overview, state, refresh: ask } = useRides();
  const summary = useMemo(() => (overview ? summarize(overview) : null), [overview]);

  // Kept by community, so a pull in one doesn't spin on in the next.
  const [pulled, setPulled] = useState<string | null>(null);
  const refresh = async () => {
    setPulled(communityId);
    await ask();
    setPulled((before) => (before === communityId ? null : before));
  };

  return { summary, state, refreshing: pulled !== null && pulled === communityId, refresh: () => void refresh() };
}
