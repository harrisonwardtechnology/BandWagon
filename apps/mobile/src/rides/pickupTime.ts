// Where the pickup picker starts, and the time it sends.
import type { RideOverview } from "../api/types";
import { eventDay } from "../home/dashboard";

/** The event's start, or noon on its day when it lasts all day. With no event, the next full hour. */
export function startingPickup(event: RideOverview["events"][number] | undefined, now = new Date()): Date {
  if (event?.startsAt) {
    if (!event.allDay) return new Date(event.startsAt);
    const day = eventDay(event.startsAt);
    day.setHours(12);
    return day;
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
