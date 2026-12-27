// Turns the website's ride pass answers into the pinned v1 ones. Who may show a
// pass, who may scan it and what a refusal says are all decided in ride-passes.ts
// and ride-pass-policy.ts. The one check made here is drivesRide, which a check-in
// by name goes through before the library makes its own. Every field is
// picked by name, so one the library adds later isn't sent. A code or its picture
// must never reach an error, a log or a report. Keep imports relative so tests can
// load this file.
import QRCode from "qrcode";
import type { z } from "zod";
import { TooManyRequestsError } from "../auth-policy.ts";
import { getDb } from "../db.ts";
import { codeUrl, REFUSAL_TEXT } from "../ride-pass-policy.ts";
import type { getDriverRoster, getRidePasses, getRidePassesStatus, ScanResult } from "../ride-passes.ts";
import { redisConfigured, walletMode } from "../wallet/config.ts";
import { createAccountLimit } from "./rate-limit.ts";
import { rideFailure } from "./ride-errors.ts";
import type { rideCheckInResponse, ridePassesResponse, ridePassesStatusResponse, ridePassRidersResponse } from "./schemas.ts";

type FoundPasses = Awaited<ReturnType<typeof getRidePasses>>;
type FoundStatus = Awaited<ReturnType<typeof getRidePassesStatus>>;
type FoundRiders = Awaited<ReturnType<typeof getDriverRoster>>;

const CHECK_INS_PER_MINUTE = 60;
const takeCheckInToken = createAccountLimit();

/** How wide and tall the picture is. A phone shows it smaller than this, so it stays sharp. */
const QR_PIXELS = 600;

const time = (value: Date | string | null | undefined) => (value ? new Date(value).toISOString() : null);

/** When the ride is, as the overview says it: an all-day event's start is a day and not a time, so it's never the pickup's. */
export const rideTimes = (ride: Pick<FoundRiders[number], "scheduledPickupAt" | "eventStartsAt" | "eventAllDay">) => ({
  pickupAt: time(ride.scheduledPickupAt ?? (ride.eventAllDay ? null : ride.eventStartsAt)),
  eventStartsAt: time(ride.eventStartsAt),
  eventAllDay: ride.eventAllDay,
});

/** A code as a PNG data URL, with the website's error correction and quiet zone. */
export const passQr = (code: string): Promise<string> =>
  QRCode.toDataURL(code, { type: "image/png", errorCorrectionLevel: "M", margin: 4, width: QR_PIXELS, color: { dark: "#000000ff", light: "#ffffffff" } });

/** `origin` is the website whose scan page the code opens in a normal phone camera. */
export async function passesToShow(found: FoundPasses, origin: string): Promise<z.infer<typeof ridePassesResponse>> {
  return {
    ride: {
      id: found.rideId,
      status: found.status,
      title: found.title,
      ...rideTimes(found),
      driverName: found.driverName,
      vehicle: found.vehicle,
      opensAt: time(found.opensAt),
    },
    passes: await Promise.all(found.passes.map(async (pass) => {
      const code = pass.token ? codeUrl(origin, "pass", pass.token) : null;
      return { personId: pass.personId, name: pass.name, code, qr: code && (await passQr(code)), checkedInAt: time(pass.checkedInAt) };
    })),
    walletReady: walletMode() === "on" && redisConfigured(),
  };
}

/** Which of those passes have been used. */
export const passesStatus = (found: FoundStatus): z.infer<typeof ridePassesStatusResponse> => ({
  ride: { id: found.rideId, status: found.status },
  passes: found.passes.map((pass) => ({ personId: pass.personId, checkedInAt: time(pass.checkedInAt) })),
});

export function driverRiders(found: FoundRiders): z.infer<typeof ridePassRidersResponse> {
  return {
    rides: found.map((ride) => ({
      rideId: ride.rideId,
      status: ride.status,
      title: ride.title,
      ...rideTimes(ride),
      riders: ride.riders.map((rider) => ({ personId: rider.personId, name: rider.name, checkedInAt: time(rider.checkedInAt), needsPass: rider.needsPass })),
    })),
  };
}

/** Only a check-in, new or repeated, says who. Anything else is the library's words, and not even the ride's ID. */
export function checkInAnswer(found: ScanResult): z.infer<typeof rideCheckInResponse> {
  const { result, message } = found;
  if (result !== "checked_in" && result !== "already") return { result, message };
  return { result, message, riderName: found.riderName, rideId: found.rideId, ridersLeft: found.ridersLeft, checkedInAt: time(found.checkedInAt) ?? undefined };
}

/** Whether this person is the ride's driver, in this community. The library decides the rest. */
export async function drivesRide(personId: string, rideId: string, organizationId: string): Promise<boolean> {
  const db = getDb();
  if (!db) throw new Error("Database is not configured");
  return Boolean((await db.query("select 1 from rides where id=$1 and driver_person_id=$2 and organization_id=$3", [rideId, personId, organizationId])).rowCount);
}

/** The library's own refusal for a ride that isn't the caller's. */
export const notTheirRide = () => checkInAnswer({ result: "refused", message: REFUSAL_TEXT.wrong_ride });

/** What a scan or a check-in by name answers. An error from the library gets the ride routes' words. */
export async function checkInFromLibrary(work: Promise<ScanResult>) {
  try {
    return checkInAnswer(await work);
  } catch (error) {
    throw rideFailure(error);
  }
}

/** Counts a scan or a check-in by name. They share one count for each account, apart from the other ride writes. */
export async function countCheckIn(userAccountId: string, report: (error: unknown) => Promise<void>) {
  const { allowed, retryAfterSeconds } = await takeCheckInToken(`ride-check-in:${userAccountId}`, CHECK_INS_PER_MINUTE, 60, report);
  if (!allowed) throw new TooManyRequestsError("You're going a little fast. Wait a moment and try again.", retryAfterSeconds);
}
