// When a ride, a request, a carpool or a place in line happens.
import {
  directionLabel,
  mayDoLabel,
  offerStatusLabel,
  rideDay,
  rideDayAndTime,
  rideInstant,
  rideWhen,
  statusLabel,
  trustedStatusLabel,
  waitlistEndLabel,
  waitlistStatusLabel,
} from "../src/rides/format";

const SET = "2027-03-09T23:30:00.000Z";
const EVENT = "2027-03-09T18:00:00.000Z";
/** An all-day event on March 9th, as the server stores it. */
const ALL_DAY = "2027-03-09T00:00:00.000Z";

test("these tests run in a US time zone, where midnight UTC is the day before", () => {
  expect(new Date(ALL_DAY).getDate()).toBe(8);
});

test.each(["scheduledPickupAt", "requestedPickupAt", "departureAt"] as const)("a set %s wins over the event", (field) => {
  const item = { [field]: SET, eventStartsAt: ALL_DAY, eventAllDay: true };
  expect(rideWhen(item)).toBe(rideDayAndTime(SET));
  expect(rideInstant(item)).toEqual(new Date(SET));
});

test("a timed event's day and time, with no set time", () => {
  const item = { scheduledPickupAt: null, eventStartsAt: EVENT, eventAllDay: false };
  expect(rideWhen(item)).toBe(rideDayAndTime(EVENT));
  expect(rideInstant(item)).toEqual(new Date(EVENT));
});

test("an all-day event's own day and no time, with no set time", () => {
  const item = { departureAt: null, eventStartsAt: ALL_DAY, eventAllDay: true };
  expect(rideWhen(item)).toBe(rideDay(new Date(2027, 2, 9).toISOString()));
  expect(rideWhen(item)).toContain("9");
  expect(rideInstant(item)).toEqual(new Date(2027, 2, 9));
});

test("plain words when there's nothing at all", () => {
  const item = { scheduledPickupAt: null, eventStartsAt: null, eventAllDay: false };
  expect(rideWhen(item)).toBe("Time Not Set");
  expect(rideInstant(item)).toBeNull();
});

test.each([
  ["a ride or request status", statusLabel],
  ["a waitlist status", waitlistStatusLabel],
  ["a waitlist end reason", waitlistEndLabel],
  ["an offer status", offerStatusLabel],
  ["a trusted adult status", trustedStatusLabel],
  ["a permission", mayDoLabel],
] as [string, (value: never) => string | null][])("%s this app doesn't know has plain words", (_name, label) => {
  expect(label("made_up" as never)).toBe("Something Else Set on the Website");
});

test("a direction this app doesn't know has plain words", () => {
  expect(directionLabel("made_up" as never)).toBe("Direction Not Listed");
});
