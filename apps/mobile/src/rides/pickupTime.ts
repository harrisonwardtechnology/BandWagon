// The pickup date and time a person types, on this phone's own clock.

const DATE = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/;
const TWELVE_HOUR = /^(\d{1,2})(?::(\d{2}))?\s*([ap])\.?m\.?$/i;
const TWENTY_FOUR_HOUR = /^(\d{1,2}):(\d{2})$/;

/** The hour and minute, or null when it isn't clear which time is meant. */
function readTime(text: string): [number, number] | null {
  const half = TWELVE_HOUR.exec(text);
  if (half) {
    const [hour, minute] = [Number(half[1]), Number(half[2] ?? 0)];
    if (hour < 1 || hour > 12 || minute > 59) return null;
    return [(hour % 12) + (half[3].toLowerCase() === "p" ? 12 : 0), minute];
  }
  const full = TWENTY_FOUR_HOUR.exec(text);
  if (!full) return null;
  const [hour, minute] = [Number(full[1]), Number(full[2])];
  // "5:30" could be either half of the day, so only an hour that can't be both is taken.
  return (hour === 0 || hour > 12) && hour < 24 && minute < 60 ? [hour, minute] : null;
}

/** A date like 3/5/2027 and a time like 5:30 PM as the server takes them, or null when either can't be read. */
export function readPickup(date: string, time: string): string | null {
  const day = DATE.exec(date.trim());
  const clock = readTime(time.trim());
  if (!day || !clock) return null;
  const [month, dayOfMonth, year] = [Number(day[1]), Number(day[2]), Number(day[3])];
  const at = new Date(year, month - 1, dayOfMonth, ...clock);
  // A date like 2/30 would roll over into the next month.
  return at.getMonth() === month - 1 && at.getDate() === dayOfMonth ? at.toISOString() : null;
}

/** A day written the way readPickup() takes it. */
export const pickupDate = (day: Date) => `${day.getMonth() + 1}/${day.getDate()}/${day.getFullYear()}`;
