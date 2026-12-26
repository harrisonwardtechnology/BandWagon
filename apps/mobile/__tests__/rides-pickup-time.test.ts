// The pickup date and time a person types.
import { pickupDate, readPickup } from "../src/rides/pickupTime";

const at = (year: number, month: number, day: number, hour: number, minute: number) =>
  new Date(year, month - 1, day, hour, minute).toISOString();

test.each([
  ["3/5/2027", "5:30 PM", at(2027, 3, 5, 17, 30)],
  [" 03/05/2027 ", "5 pm", at(2027, 3, 5, 17, 0)],
  ["3/5/2027", "12:00 a.m.", at(2027, 3, 5, 0, 0)],
  ["3/5/2027", "12:15PM", at(2027, 3, 5, 12, 15)],
  ["3/5/2027", "17:30", at(2027, 3, 5, 17, 30)],
])("%s at %s is read on this phone's clock", (date, time, expected) => {
  expect(readPickup(date, time)).toBe(expected);
});

test.each([
  ["", "5:30 PM"],
  ["3/5/2027", ""],
  ["2/30/2027", "5:30 PM"],
  ["3/5/27", "5:30 PM"],
  ["March 5", "5:30 PM"],
  // Morning or evening isn't said.
  ["3/5/2027", "5:30"],
  ["3/5/2027", "13:00 PM"],
  ["3/5/2027", "5:75 PM"],
  ["3/5/2027", "24:00"],
])("%s at %s isn't guessed at", (date, time) => {
  expect(readPickup(date, time)).toBeNull();
});

test("a day is written the way it's read", () => {
  expect(pickupDate(new Date(2027, 2, 5))).toBe("3/5/2027");
});
