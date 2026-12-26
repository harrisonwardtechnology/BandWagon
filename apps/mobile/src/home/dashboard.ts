// What Home shows of the ride overview, which src/rides/store.ts fetches and holds.
import { useMemo, useState } from "react";

import type { RideOverview } from "../api/types";
import { eventDay, eventTime, isWholeDay, rideInstant } from "../rides/format";
import { useRides } from "../rides/store";
import { useSession } from "../session/SessionProvider";

type Event = RideOverview["events"][number];
type Ride = RideOverview["rides"][number];

const DAY = 24 * 60 * 60 * 1000;
const UNDER_WAY: Ride["status"][] = ["driver_en_route", "arrived", "picked_up"];

/** Still waiting, for a driver or a guardian. A matched request is shown as its ride. */
export const isWaiting = ({ status }: RideOverview["requests"][number]) =>
  status === "open" || status === "pending_approval";

/** When an event is: its day alone when it lasts all day. */
export const eventWhen = ({ startsAt, allDay }: Event) => (startsAt === null ? null : eventTime(startsAt, allDay));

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
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const nextRide =
    rides
      .filter((ride) => {
        const at = rideInstant(ride)?.getTime();
        if (at === undefined) return false;
        if (UNDER_WAY.includes(ride.status)) return at >= now.getTime() - DAY;
        // With only an all-day event's day to go by, it's still to come all that day.
        return ride.status === "confirmed" && at >= (isWholeDay(ride) ? today : now.getTime());
      })
      .sort((a, b) => rank(a) - rank(b) || rideInstant(a)!.getTime() - rideInstant(b)!.getTime())[0] ?? null;

  const openRequests = requests.filter(isWaiting).length;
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
