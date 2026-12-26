// Which events are still to come, for Home, and every one a ride can be asked for, for Rides.
import { eventWhen, listedEvents, summarize, upcomingEvents } from "../src/home/dashboard";
import { rideDayAndTime } from "../src/rides/format";
import { event, overview } from "../test-support/rides";

jest.mock("expo-router", () => ({ useIsFocused: () => true, useSegments: () => [] }));
jest.mock("expo-secure-store", () => ({}));
jest.mock("react-native-passkeys", () => ({}));

const at = (day: number, hour: number) => new Date(2027, 2, day, hour).toISOString();
/** An all-day event in March, as the server stores it: midnight UTC, which here is the evening before. */
const allDay = (title: string, day: number) => event(title, new Date(Date.UTC(2027, 2, day)).toISOString(), { allDay: true });
const NOW = new Date(2027, 2, 9, 17).getTime();
const titles = (events: { title: string }[]) => events.map(({ title }) => title);

const TONIGHT = event("Tonight", at(9, 20));
const TOMORROW = allDay("Tomorrow", 10);
const TODAY = allDay("Today", 9);
const UNDER_WAY = event("Under Way", at(9, 16));
const YESTERDAY = event("Yesterday", at(8, 18));
const UNDATED = event("Undated", null);
const SENT = [YESTERDAY, UNDATED, TOMORROW, UNDER_WAY, TONIGHT, TODAY];

test("tomorrow's all-day event comes after tonight's", () => {
  expect(titles(upcomingEvents([TOMORROW, TONIGHT], NOW))).toEqual(["Tonight", "Tomorrow"]);
  expect(summarize(overview({ events: [TOMORROW, TONIGHT] }), NOW).nextEvent).toBe(TONIGHT);
});

test("Home's next event is never one that has started or has no start", () => {
  expect(titles(upcomingEvents(SENT, NOW))).toEqual(["Today", "Tonight", "Tomorrow"]);
  expect(summarize(overview({ events: [YESTERDAY, UNDER_WAY, UNDATED] }), NOW).nextEvent).toBeNull();
});

test("Rides lists every event the server sent, and the started ones last", () => {
  expect(titles(listedEvents(SENT, NOW))).toEqual(["Today", "Tonight", "Tomorrow", "Undated", "Under Way", "Yesterday"]);
});

test("each says when it is, and that it has started once it has", () => {
  expect(eventWhen(TONIGHT, NOW)).toBe(rideDayAndTime(TONIGHT.startsAt!));
  expect(eventWhen(UNDER_WAY, NOW)).toBe(`Started ${rideDayAndTime(UNDER_WAY.startsAt!)}`);
  expect(eventWhen(TODAY, NOW)).not.toContain("Started");
  expect(eventWhen(UNDATED, NOW)).toBe("Time Not Set");
});
