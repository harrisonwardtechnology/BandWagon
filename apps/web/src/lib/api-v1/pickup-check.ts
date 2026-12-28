// Turns the website's two-sided pickup check into the pinned v1 one. Who may act
// on a check, when one can start and when it's verified are all decided in
// pickup-handshake.ts, and nothing here decides them again. Every field is picked
// by name, so a token or a code can't slip into an answer, and the only person's
// ID in one is the first rider's. Keep imports relative so tests can load this file.
import type { z } from "zod";
import type { getRidePickupHandshake } from "../pickup-handshake.ts";
import type { pickupCheckResponse } from "./schemas.ts";

type Found = Awaited<ReturnType<typeof getRidePickupHandshake>>;
type PickupCheck = z.infer<typeof pickupCheckResponse>["pickupCheck"];
type Status = NonNullable<PickupCheck["check"]>["status"];

const STATUSES: readonly string[] = ["pending", "driver_confirmed", "passenger_confirmed", "verified", "expired"] satisfies Status[];
const OPEN: readonly string[] = ["pending", "driver_confirmed", "passenger_confirmed"] satisfies Status[];

/** An open check whose time has passed is expired, whether or not the row has been swept yet. */
function statusNow(handshake: NonNullable<Found["handshake"]>, now: number): string {
  return OPEN.includes(handshake.status) && new Date(handshake.expiresAt).getTime() <= now ? "expired" : handshake.status;
}

/** `riderPersonId` is the rider from callersPickupRide. `report` hears about a status this file doesn't know, which is answered as expired. */
export async function pickupCheckAnswer({ required, mode, handshake }: Found, riderPersonId: string, report: (error: unknown) => Promise<void>, now = Date.now()): Promise<PickupCheck> {
  if (!handshake) return { required, mode, riderPersonId, check: null };
  let status = statusNow(handshake, now);
  if (!STATUSES.includes(status)) {
    await report(new Error(`Unknown pickup check status: ${status}`));
    status = "expired";
  }
  const driver = handshake.viewerRole === "driver";
  const [mine, theirs] = driver ? [handshake.driverConfirmedAt, handshake.passengerConfirmedAt] : [handshake.passengerConfirmedAt, handshake.driverConfirmedAt];
  return {
    required,
    mode,
    riderPersonId,
    check: {
      id: handshake.id,
      color: handshake.phraseColor,
      word: handshake.phraseWord,
      icon: handshake.phraseIcon,
      status: status as Status,
      expiresAt: new Date(handshake.expiresAt).toISOString(),
      myRole: driver ? "driver" : "rider",
      iConfirmed: Boolean(mine),
      theyConfirmed: Boolean(theirs),
    },
  };
}

/** The ID of the ride's check while it can still be confirmed. */
export function openCheckId({ handshake }: Found, now = Date.now()): string | null {
  return handshake && OPEN.includes(statusNow(handshake, now)) ? handshake.id : null;
}

export function hasConfirmed({ handshake }: Found): boolean {
  if (!handshake) return false;
  return Boolean(handshake.viewerRole === "driver" ? handshake.driverConfirmedAt : handshake.passengerConfirmedAt);
}

/** Whether a start lost to another at the same moment: the database keeps one open check for a ride. */
export function isSecondStart(error: unknown): boolean {
  const found = error as { code?: unknown; constraint?: unknown } | null | undefined;
  return found?.code === "23505" && found.constraint === "ride_pickup_handshake_one_active_idx";
}
