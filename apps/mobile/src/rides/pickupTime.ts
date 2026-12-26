// Where the pickup picker starts, and the time it sends.
import type { RideOverview } from "../api/types";
import { eventDay } from "../home/dashboard";

const FIVE_MINUTES = 5 * 60 * 1000;

/** The event's start, or noon on its day when it lasts all day. */
function eventStart({ startsAt, allDay }: { startsAt: string; allDay: boolean }): Date {
  if (!allDay) return new Date(startsAt);
  const day = eventDay(startsAt);
  day.setHours(12);
  return day;
}

/**
 * Where the picker starts: the event, or the next full hour with no event. A start
 * that has passed becomes now, on the next five minutes so there's time to ask.
 */
export function startingPickup(
  event: Pick<RideOverview["events"][number], "startsAt" | "allDay"> | undefined,
  now = new Date(),
): Date {
  if (event?.startsAt) {
    const start = eventStart({ startsAt: event.startsAt, allDay: event.allDay });
    return start > now ? start : new Date(Math.ceil((now.getTime() + 1) / FIVE_MINUTES) * FIVE_MINUTES);
  }
  const next = new Date(now);
  next.setHours(now.getHours() + 1, 0, 0, 0);
  return next;
}

/** To the minute, which is all that's shown. */
export function pickupIso(at: Date): string {
  const minute = new Date(at);
  minute.setSeconds(0, 0);
  return minute.toISOString();
}
