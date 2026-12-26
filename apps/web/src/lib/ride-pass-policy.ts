// Pure rules for ride passes and rider badges. No imports, so node --test can
// load this file directly. Database work lives in ride-passes.ts.

export type CodeKind = "pass" | "badge";
/** pass = one-time ride pass, badge = printed badge, list = the driver tapped the name. */
export type CheckInMethod = "pass" | "badge" | "list";
export type CheckInRefusal = "not_started" | "ride_over" | "wrong_day" | "needs_pass";

const HOUR = 3_600_000;
const CODE = /^(?:[^#\s]{0,300})#(p|b)=([A-Za-z0-9_-]{43})$/;

/**
 * The link inside the QR. The code goes after the "#", which browsers never
 * send to a server, so it cannot end up in access logs or page analytics.
 * Opening it with the normal phone camera lands on the driver's scan page.
 */
export function codeUrl(origin: string, kind: CodeKind, token: string) {
  return `${origin}/app/rides/scan#${kind === "pass" ? "p" : "b"}=${token}`;
}

export function parseRideCode(value: unknown): { kind: CodeKind; token: string } | null {
  if (typeof value !== "string" || value.length > 400) return null;
  const match = value.trim().match(CODE);
  return match ? { kind: match[1] === "p" ? "pass" : "badge", token: match[2] } : null;
}

export type PassWindow = { opensAt: Date; closesAt: Date };
type When = Date | string | null | undefined;

function ms(value: When) {
  if (!value) return null;
  const time = new Date(value).getTime();
  return Number.isFinite(time) ? time : null;
}

/** When a pass can be scanned. null means the ride has no time set, so only its status limits it. */
export function passWindow(input: { scheduledPickupAt?: When; eventStartsAt?: When; eventEndsAt?: When; eventAllDay?: boolean | null }): PassWindow | null {
  const pickup = ms(input.scheduledPickupAt);
  if (pickup !== null) return { opensAt: new Date(pickup - 6 * HOUR), closesAt: new Date(pickup + 12 * HOUR) };
  const start = ms(input.eventStartsAt);
  if (start === null) return null;
  const end = Math.max(start, ms(input.eventEndsAt) ?? start);
  // An all-day event starts at midnight, so leave room for the whole day and the ride home.
  return { opensAt: new Date(start - 6 * HOUR), closesAt: new Date(end + (input.eventAllDay ? 36 : 12) * HOUR) };
}

export function checkInRefusal(input: {
  rideStatus: string;
  method: CheckInMethod;
  verifiedRequired: boolean;
  window: PassWindow | null;
  now: Date;
}): CheckInRefusal | null {
  if (input.rideStatus === "confirmed") return "not_started";
  if (!["driver_en_route", "arrived", "picked_up"].includes(input.rideStatus)) return "ride_over";
  if (input.window && (input.now < input.window.opensAt || input.now > input.window.closesAt)) return "wrong_day";
  // A printed badge can be photographed and a name can be tapped by mistake, so
  // neither is proof for a family or organization that requires verified pickup.
  if (input.verifiedRequired && input.method !== "pass") return "needs_pass";
  return null;
}

export function shouldMarkPickedUp(rideStatus: string, ridersLeft: number) {
  return rideStatus === "arrived" && ridersLeft === 0;
}

export function passesAvailable(organizationMode: string, verifiedRequired: boolean) {
  return organizationMode !== "off" || verifiedRequired;
}

export const REFUSAL_TEXT: Record<CheckInRefusal | "invalid" | "wrong_ride", string> = {
  not_started: "Tap On My Way for this ride first, then scan again.",
  ride_over: "This ride is already finished or cancelled.",
  wrong_day: "This pass is for a different day or time.",
  needs_pass: "This rider needs Verified Pickup. Scan their ride pass, or use Verify Pickup on the Rides page.",
  invalid: "This isn't a BandWagon pass we recognize.",
  wrong_ride: "This rider isn't on your ride. Please don't leave with them.",
};
