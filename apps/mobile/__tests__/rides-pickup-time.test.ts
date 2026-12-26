// Where the pickup picker starts, and the time it sends.
import { pickupIso, startingPickup } from "../src/rides/pickupTime";
import { event } from "../test-support/rides";

const NOW = new Date(2027, 2, 5, 14, 20, 33, 500);

test("an event's own start, when it has one", () => {
  const at = new Date(2027, 2, 9, 18, 30);
  expect(startingPickup(event("Game", at.toISOString()), NOW)).toEqual(at);
});

test("noon on the day of an all-day event", () => {
  const stored = new Date(Date.UTC(2027, 2, 9)).toISOString();
  expect(startingPickup(event("Contest", stored, { allDay: true }), NOW)).toEqual(new Date(2027, 2, 9, 12));
});

test("the next full hour with no event", () => {
  expect(startingPickup(undefined, NOW)).toEqual(new Date(2027, 2, 5, 15));
  expect(startingPickup(event("Sometime", null), NOW)).toEqual(new Date(2027, 2, 5, 15));
});

test("from now, on the next five minutes, when the start has passed", () => {
  const today = new Date(Date.UTC(2027, 2, 5)).toISOString();
  expect(startingPickup(event("Contest", today, { allDay: true }), NOW)).toEqual(new Date(2027, 2, 5, 14, 25));
});

test("the time is sent to the minute, as it's shown", () => {
  const at = new Date(2027, 2, 5, 17, 30, 42, 123);
  expect(pickupIso(at)).toBe(new Date(2027, 2, 5, 17, 30).toISOString());
  // The picker's own value is left alone.
  expect(at.getSeconds()).toBe(42);
});
