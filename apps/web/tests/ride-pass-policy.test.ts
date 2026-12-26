import assert from "node:assert/strict";
import test from "node:test";
import {
  checkInRefusal,
  codeUrl,
  parseRideCode,
  passWindow,
  passesAvailable,
  shouldMarkPickedUp,
} from "../src/lib/ride-pass-policy.ts";

const TOKEN = "A".repeat(43);
const now = new Date("2026-12-25T18:00:00Z");

test("a pass or badge code reads back from the link inside the QR", () => {
  assert.deepEqual(parseRideCode(codeUrl("https://flomogo.bandwagon.club", "pass", TOKEN)), { kind: "pass", token: TOKEN });
  assert.deepEqual(parseRideCode(codeUrl("https://bandwagon.club", "badge", TOKEN)), { kind: "badge", token: TOKEN });
  assert.deepEqual(parseRideCode(`#p=${TOKEN}`), { kind: "pass", token: TOKEN });
});

test("the code sits after the # so it never reaches server logs or analytics", () => {
  const url = new URL(codeUrl("https://bandwagon.club", "pass", TOKEN));
  assert.equal(url.search, "");
  assert.equal(url.pathname, "/app/rides/scan");
  assert.equal(url.hash, `#p=${TOKEN}`);
});

test("other QR codes and junk are ignored", () => {
  for (const value of ["", "https://example.com", "WIFI:S:x;;", `#p=${"A".repeat(42)}`, `#p=${"A".repeat(44)}`, `#x=${TOKEN}`, null, undefined, 42, "p=".repeat(5000)]) {
    assert.equal(parseRideCode(value as string), null, String(value).slice(0, 40));
  }
});

test("a pass works from 6 hours before pickup to 12 hours after", () => {
  const w = passWindow({ scheduledPickupAt: "2026-12-25T18:00:00Z" });
  assert.equal(w?.opensAt.toISOString(), "2026-12-25T12:00:00.000Z");
  assert.equal(w?.closesAt.toISOString(), "2026-12-26T06:00:00.000Z");
});

test("without a pickup time the event sets the window, including late rides home and all-day events", () => {
  const w = passWindow({ eventStartsAt: "2026-12-25T18:00:00Z", eventEndsAt: "2026-12-25T23:00:00Z" });
  assert.equal(w?.closesAt.toISOString(), "2026-12-26T11:00:00.000Z");
  const allDay = passWindow({ eventStartsAt: "2026-12-25T06:00:00Z", eventAllDay: true });
  assert.equal(allDay?.closesAt.toISOString(), "2026-12-26T18:00:00.000Z");
  assert.equal(passWindow({}), null);
});

test("check-in is refused for the right reasons", () => {
  const ok = { rideStatus: "arrived", method: "pass" as const, verifiedRequired: false, window: null, now };
  assert.equal(checkInRefusal(ok), null);
  assert.equal(checkInRefusal({ ...ok, rideStatus: "driver_en_route" }), null);
  // A carpool with several stops: the first rider is in, the next one still needs to check in.
  assert.equal(checkInRefusal({ ...ok, rideStatus: "picked_up" }), null);
  assert.equal(checkInRefusal({ ...ok, rideStatus: "confirmed" }), "not_started");
  for (const rideStatus of ["completed", "cancelled", "no_show"]) assert.equal(checkInRefusal({ ...ok, rideStatus }), "ride_over");
  const window = passWindow({ scheduledPickupAt: "2026-12-27T18:00:00Z" });
  assert.equal(checkInRefusal({ ...ok, window }), "wrong_day");
});

test("only a one-time pass counts when verified pickup is required", () => {
  const required = { rideStatus: "arrived", verifiedRequired: true, window: null, now };
  assert.equal(checkInRefusal({ ...required, method: "pass" }), null);
  assert.equal(checkInRefusal({ ...required, method: "badge" }), "needs_pass");
  assert.equal(checkInRefusal({ ...required, method: "list" }), "needs_pass");
});

test("the ride is picked up only when everyone is in", () => {
  assert.equal(shouldMarkPickedUp("arrived", 0), true);
  assert.equal(shouldMarkPickedUp("arrived", 1), false);
  assert.equal(shouldMarkPickedUp("picked_up", 0), false);
});

test("turning verification off hides passes unless a guardian asked for it", () => {
  assert.equal(passesAvailable("off", false), false);
  assert.equal(passesAvailable("off", true), true);
  assert.equal(passesAvailable("recommended", false), true);
});
