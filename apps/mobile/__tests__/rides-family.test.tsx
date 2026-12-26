// A family asks for a ride, looks at the offers and accepts one.
import { act, fireEvent, renderRouter, screen, waitFor, within } from "expo-router/testing-library";
import { router } from "expo-router";
import { AccessibilityInfo, Alert, AppState } from "react-native";

import type { RideOverview } from "../src/api/types";
import { rideDay, rideDayAndTime } from "../src/rides/format";
import { refreshRides } from "../src/rides/store";
import { t } from "../src/strings";
import { event, overview, request, ride, type Part } from "../test-support/rides";

const mockStore = new Map<string, string>();
jest.mock("expo-secure-store", () => ({
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: 6,
  getItemAsync: jest.fn(async (key: string) => mockStore.get(key) ?? null),
  setItemAsync: jest.fn(async (key: string, value: string) => void mockStore.set(key, value)),
  deleteItemAsync: jest.fn(async (key: string) => void mockStore.delete(key)),
}));
jest.mock("../src/session/freshInstall", () => ({ clearIfFreshInstall: async () => {} }));
jest.mock("../src/config", () => ({ apiBaseUrl: () => "https://bandwagon.club" }));
jest.mock("react-native-passkeys", () => ({}));
jest.mock("expo-local-authentication", () => ({ authenticateAsync: jest.fn(async () => ({ success: true })) }));
jest.mock("@expo/app-integrity", () => ({ isSupported: true }));
jest.mock("expo-status-bar", () => ({ StatusBar: () => null }));
// The iPhone's own picker. The tests read its value and answer for it.
jest.mock("@react-native-community/datetimepicker", () => {
  const { View } = jest.requireActual("react-native");
  return { __esModule: true, default: (props: object) => <View testID="pickup-picker" {...props} /> };
});

const person = (id: string, displayName: string, more: Partial<Part<"people">> = {}): Part<"people"> => ({
  id,
  displayName,
  isSelf: false,
  actingFor: false,
  mayDo: [],
  ...more,
});
const PARENT = person("me", "Test Parent", { isSelf: true });
const CHILD = person("kid", "Test Child");
const HELPED = person("helped", "Helped Child", { actingFor: true, mayDo: ["request_rides"] });
const WATCHED = person("watched", "Watched Child", { actingFor: true, mayDo: ["approve_rides", "view_ride_details"] });

/** Noon, some days from now, on this phone's clock. */
const noon = (days: number) => {
  const now = new Date();
  return new Date(now.getFullYear(), now.getMonth(), now.getDate() + days, 12);
};
const EVENT_AT = noon(3);
const PRACTICE = event("Band Practice", EVENT_AT.toISOString(), { id: "practice" });

const offer = (id: string, driverName: string, more: Partial<Part<"requests">["offers"][number]> = {}) => ({
  id,
  driverName,
  status: "offered" as const,
  seatsOffered: 2,
  proposedPickupAt: noon(3).toISOString(),
  ...more,
});

type Sent = { path: string; method: string; body: unknown; key?: string };
type Reply = { status: number; body: unknown };
let sent: Sent[] = [];
let now: RideOverview;
/** What a write does to the server's overview, and what it answers. */
let write: (call: Sent) => Reply | Promise<Reply>;
let read: () => Reply | Promise<Reply>;

const ok = (dashboard: RideOverview): Reply => ({ status: 200, body: { dashboard } });
const answer = (next: Partial<RideOverview>) => () => ok((now = { ...now, ...next }));
const refused = (message: string) => (): Reply => ({ status: 403, body: { error: { code: "not_allowed", message } } });

beforeEach(() => {
  jest.restoreAllMocks();
  mockStore.clear();
  mockStore.set("bandwagon.sessionToken", "token-1");
  sent = [];
  now = overview({ people: [PARENT, CHILD], events: [PRACTICE] });
  write = answer({});
  read = () => ok(now);
  global.fetch = jest.fn(async (url: string, init: { method: string; headers: Record<string, string>; body?: string }) => {
    const path = url.replace("https://bandwagon.club", "");
    let reply: Reply;
    if (path === "/api/v1/session") {
      const community = {
        id: "north",
        slug: "north",
        displayName: "North Band",
        primaryHostname: null,
        branding: { communityName: null, tagline: "", welcomeText: null, logoUrl: null, accentColor: "#5b1a8a" },
      };
      reply = { status: 200, body: { person: { id: "me", displayName: "Test Parent", type: "adult" }, householdId: null, communities: [community] } };
    } else if (path === "/api/v1/dashboard") reply = await read();
    else {
      const call = { path, method: init.method, body: init.body && JSON.parse(init.body), key: init.headers["idempotency-key"] };
      sent.push(call);
      reply = await write(call);
    }
    return { ok: reply.status < 400, status: reply.status, headers: { get: () => null }, text: async () => JSON.stringify(reply.body) };
  }) as unknown as typeof fetch;
});

const picker = () => screen.getByTestId("pickup-picker");
const pick = (at: Date) => act(async () => picker().props.onValueChange({}, at));
/** A time on the event's day. */
const eventDayAt = (hour: number, minute: number, second = 0) =>
  new Date(EVENT_AT.getFullYear(), EVENT_AT.getMonth(), EVENT_AT.getDate(), hour, minute, second);

const button = (name: string | RegExp) => screen.getByRole("button", { name });
const press = (name: string | RegExp) => fireEvent.press(button(name));
const type = (label: string, text: string) => fireEvent.changeText(screen.getByLabelText(label), text);
const choose = (group: string, name: string | RegExp) =>
  fireEvent.press(within(screen.getByTestId(`choices-${group}`)).getByRole("button", { name }));
const asking = () => button(t("askForRide")).props.accessibilityState;
const picked = (group: string) =>
  within(screen.getByTestId(`choices-${group}`)).queryAllByRole("button", { selected: true });
/** The Rides list itself, since Home stays drawn behind it. */
const list = () => within(screen.getByTestId("rides-scroll"));
const go = (path: string) => act(async () => router.navigate(path as never));

/** The Rides tab, with the overview in. */
async function rides() {
  const app = await renderRouter("./src/app");
  await screen.findByTestId("home-scroll");
  await go("/rides");
  await screen.findByRole("header", { name: t("upcomingEvents") });
  return app;
}

/** The ask form, opened from the list. */
async function askForm(from: string | RegExp = t("askForRide")) {
  const app = await rides();
  await press(from);
  await screen.findByLabelText(t("pickupAddress"));
  return app;
}

describe("My Rides", () => {
  test("says so when there are no events, requests or rides", async () => {
    now = overview();
    await rides();
    expect(list().getByText(t("noEvents"))).toBeTruthy();
    expect(list().getByText(t("noRequests"))).toBeTruthy();
    expect(list().getByText(t("noRides"))).toBeTruthy();
  });

  test("lists upcoming events, open requests and each ride with its time, status and driver", async () => {
    const pickup = noon(2).toISOString();
    now = overview({
      events: [PRACTICE],
      requests: [
        request("q1", "open", { eventTitle: "Open Night", offers: [offer("o1", "Dana Driver")] }),
        request("q2", "cancelled", { eventTitle: "Cancelled Night" }),
        request("q3", "matched", { eventTitle: "Matched Night" }),
        request("q4", "draft", { eventTitle: "Draft Night" }),
      ],
      rides: [
        ride("Done Ride", noon(-2).toISOString(), "completed"),
        ride("Pickup Ride", pickup, "driver_en_route", { driverName: "Sam Driver" }),
        ride("No Time Ride", null, "confirmed", { eventStartsAt: noon(5).toISOString() }),
      ],
    });
    await rides();
    expect(screen.getByRole("button", { name: /Band Practice/ })).toBeTruthy();
    expect(screen.getByRole("button", { name: /Open Night/ })).toBeTruthy();
    expect(list().getByText("Offer From Dana Driver")).toBeTruthy();
    expect(list().queryByText("Cancelled Night")).toBeNull();
    // A matched request is a ride by now.
    expect(list().queryByText("Matched Night")).toBeNull();
    expect(list().queryByText("Draft Night")).toBeNull();
    expect(list().getByText(rideDayAndTime(pickup))).toBeTruthy();
    expect(list().getByText(rideDayAndTime(noon(5).toISOString()))).toBeTruthy();
    expect(list().getByText(t("statusOnTheWay"))).toBeTruthy();
    expect(list().getByText("Driver: Sam Driver")).toBeTruthy();
    // What's still to come is listed before what's over.
    const titles = list().getAllByText(/^(Pickup|No Time|Done) Ride$/).map((one) => one.props.children);
    expect(titles).toEqual(["Pickup Ride", "No Time Ride", "Done Ride"]);
  });

  test("lists a practice under way after the ones to come, and one with no time, and asks for a ride home from it", async () => {
    const started = new Date(Date.now() - 60 * 60 * 1000).toISOString();
    now = overview({
      people: [PARENT],
      events: [event("Under Way", started, { id: "started" }), event("Sometime", null), PRACTICE],
    });
    await rides();
    const events = list().getAllByRole("button", { name: /^(Under Way|Sometime|Band Practice)/ });
    expect(events.map((one) => one.props.accessibilityLabel)).toEqual([
      `Band Practice, ${rideDayAndTime(PRACTICE.startsAt!)}`,
      "Sometime, Time Not Set",
      `Under Way, Started ${rideDayAndTime(started)}`,
    ]);
    await press(/^Under Way/);
    await screen.findByLabelText(t("pickupAddress"));
    expect(picked("event").map((one) => one.props.accessibilityLabel)).toEqual([expect.stringMatching(/^Under Way/)]);
    await choose("direction", t("directionFromEvent"));
    await press(t("askForRide"));
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0].body).toMatchObject({ eventId: "started", direction: "from_event" });
  });

  test("says when each ride and request is, an all-day one by its own day", async () => {
    const day = noon(4);
    const stored = new Date(Date.UTC(day.getFullYear(), day.getMonth(), day.getDate())).toISOString();
    now = overview({
      people: [PARENT],
      // The contest isn't among the events, so the request's own day has to do.
      requests: [
        request("q1", "open", { eventId: "contest", eventTitle: "Contest Day", eventStartsAt: stored, eventAllDay: true }),
        request("q4", "open", { eventId: "gone", eventTitle: "Past Night", eventStartsAt: noon(-1).toISOString() }),
        request("q2", "open"),
        // Not this person's to see: the event and its time are left out.
        request("q3", "open", { publicRef: null, eventTitle: "Their Night" }),
      ],
      rides: [
        ride("Contest Ride", null, "confirmed", { eventStartsAt: stored, eventAllDay: true }),
        ride("Loose Ride", null),
      ],
    });
    await rides();
    const card = (title: RegExp) => list().getByRole("button", { name: title }).props.accessibilityLabel as string;
    expect(card(/^Contest Day, Test Child/)).toContain(rideDay(day.toISOString()));
    expect(card(/^Past Night/)).toContain(rideDayAndTime(noon(-1).toISOString()));
    expect(card(/^Ride, /)).toContain("Time Not Set");
    expect(card(/^Their Night/)).not.toContain("Time Not Set");
    // The contest ride's day and its request's.
    expect(list().getAllByText(rideDay(day.toISOString())).length).toBeGreaterThan(1);
    // The loose ride and the request with no event.
    expect(list().getAllByText("Time Not Set")).toHaveLength(2);
    await fireEvent.press(list().getByRole("button", { name: /^Contest Day, Test Child/ }));
    expect(within(await screen.findByTestId("request-scroll")).getByText(rideDay(day.toISOString()))).toBeTruthy();
  });

  test("shows a helped child's matched request with the rides, when that's all there is of it", async () => {
    now = overview({
      people: [PARENT, HELPED],
      requests: [request("q1", "matched", { eventTitle: "Helped Night", passengerPersonId: "helped" })],
    });
    await rides();
    expect(list().getByText(t("noRequests"))).toBeTruthy();
    expect(list().queryByText(t("noRides"))).toBeNull();
    expect(list().getByRole("button", { name: /Helped Night/ })).toBeTruthy();
  });

  test("has a Drive view beside it", async () => {
    await rides();
    expect(button(t("myRides")).props.accessibilityState).toMatchObject({ selected: true });
    await press(t("drive"));
    expect(list().getByRole("header", { name: t("driverSetupTitle") })).toBeTruthy();
    expect(screen.queryByRole("header", { name: t("upcomingEvents") })).toBeNull();
    await press(t("myRides"));
    expect(screen.getByRole("header", { name: t("upcomingEvents") })).toBeTruthy();
  });

  test("shows that the server can't be reached, and asks again", async () => {
    read = () => {
      throw new TypeError("Network request failed");
    };
    await renderRouter("./src/app");
    await screen.findByTestId("home-scroll");
    await go("/rides");
    await waitFor(() => expect(list().getByRole("header", { name: t("youAreOffline") })).toBeTruthy());
    read = () => ok(now);
    await fireEvent.press(list().getByRole("button", { name: t("tryAgain") }));
    expect(await screen.findByRole("header", { name: t("upcomingEvents") })).toBeTruthy();
  });
});

describe("asking for a ride", () => {
  test("sends exactly what was typed and shows the new request", async () => {
    write = answer({ requests: [request("q9", "open", { eventTitle: "Band Practice", passengerName: "Test Child" })] });
    const app = await askForm(/Band Practice/);
    expect(app.getPathname()).toBe("/rides/ask");
    await choose("rider", "Test Child");
    await choose("seats", "2 Seats");
    await press(t("addPickupTime"));
    await pick(eventDayAt(17, 30, 42));
    expect(screen.getByText(rideDayAndTime(eventDayAt(17, 30).toISOString()))).toBeTruthy();
    await type(t("pickupAddress"), "  1 Test Way  ");
    await type(t("pickupNote"), "Side door");
    // The same words under the pickup and the drop-off address.
    expect(screen.getAllByText("Sent Once and Not Shown Here Again. Your Matched Driver Can See It.")).toHaveLength(2);
    await press(t("askForRide"));
    await waitFor(() => expect(app.getPathname()).toBe("/rides"));
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ method: "POST", path: "/api/v1/ride-requests" });
    expect(sent[0].body).toEqual({
      passengerPersonId: "kid",
      eventId: "practice",
      direction: "to_event",
      seatsNeeded: 2,
      requestedPickupAt: eventDayAt(17, 30).toISOString(),
      pickupAddress: "1 Test Way",
      pickupNote: "Side door",
    });
    expect(screen.getByRole("button", { name: /Looking for a Driver/ })).toBeTruthy();
    expect(screen.queryByText("1 Test Way")).toBeNull();
  });

  test("leaves out everything that was left empty, for another trip", async () => {
    await askForm();
    await choose("rider", "Test Parent");
    await press(t("askForRide"));
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0].body).toEqual({ passengerPersonId: "me", direction: "other", seatsNeeded: 1 });
  });

  test("sends the drop-off too, and no time until one is added", async () => {
    await askForm(/Band Practice/);
    await choose("rider", "Test Parent");
    expect(screen.queryByTestId("pickup-picker")).toBeNull();
    await choose("direction", t("directionRoundTrip"));
    await type(t("dropoffAddress"), "2 Test Way");
    await type(t("dropoffNote"), "Front");
    await press(t("askForRide"));
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0].body).toEqual({
      passengerPersonId: "me",
      eventId: "practice",
      direction: "round_trip",
      seatsNeeded: 1,
      dropoffAddress: "2 Test Way",
      dropoffNote: "Front",
    });
  });

  test("a pickup time starts at the event, in the iPhone's own picker, and is sent as shown", async () => {
    await askForm(/Band Practice/);
    await choose("rider", "Test Parent");
    await press(t("addPickupTime"));
    expect(picker().props).toMatchObject({ mode: "datetime", value: EVENT_AT });
    const form = within(screen.getByTestId("ask-scroll"));
    // On the event's own button, and above the picker.
    expect(form.getAllByText(rideDayAndTime(EVENT_AT.toISOString()))).toHaveLength(2);
    await press(t("askForRide"));
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0].body).toMatchObject({ requestedPickupAt: EVENT_AT.toISOString() });
  });

  test("an all-day event starts the picker at noon that day", async () => {
    const day = noon(4);
    const stored = new Date(Date.UTC(day.getFullYear(), day.getMonth(), day.getDate())).toISOString();
    now = overview({ people: [PARENT], events: [event("Contest Day", stored, { allDay: true })] });
    await askForm(/Contest Day/);
    await press(t("addPickupTime"));
    expect(picker().props.value).toEqual(day);
  });

  test("with no event it starts at the next full hour", async () => {
    await askForm();
    await press(t("addPickupTime"));
    const value: Date = picker().props.value;
    expect([value.getMinutes(), value.getSeconds()]).toEqual([0, 0]);
    expect(value.getTime() - Date.now()).toBeGreaterThan(0);
    expect(value.getTime() - Date.now()).toBeLessThanOrEqual(60 * 60 * 1000);
  });

  test("the picker follows the event until a time is picked", async () => {
    const game = event("Game", noon(6).toISOString(), { id: "game" });
    now = overview({ people: [PARENT], events: [PRACTICE, game] });
    await askForm(/Band Practice/);
    await press(t("addPickupTime"));
    await choose("event", /^Game/);
    expect(picker().props.value).toEqual(noon(6));
    await pick(eventDayAt(9, 15));
    await choose("event", /^Band Practice/);
    expect(picker().props.value).toEqual(eventDayAt(9, 15));
  });

  // The React Compiler can keep a clock read in render for as long as a screen is up.
  test("coming back to a screen reads the clock again, for the events and the picker", async () => {
    await askForm(/Band Practice/);
    await press(t("addPickupTime"));
    const later = EVENT_AT.getTime() + 60_000;
    jest.spyOn(Date, "now").mockReturnValue(later);
    await go("/home");
    expect(within(screen.getByTestId("home-scroll")).getByText(t("noEvents"))).toBeTruthy();
    await go("/rides/ask");
    expect(picker().props.minimumDate).toEqual(new Date(later));
    expect(within(screen.getByTestId("choices-event")).getByRole("button", { name: /^Band Practice, Started / })).toBeTruthy();
  });

  test("a pickup time that's removed isn't sent", async () => {
    await askForm(/Band Practice/);
    await choose("rider", "Test Parent");
    await press(t("addPickupTime"));
    await pick(eventDayAt(9, 15));
    await press(t("removePickupTime"));
    expect(screen.queryByTestId("pickup-picker")).toBeNull();
    await press(t("addPickupTime"));
    expect(picker().props.value).toEqual(EVENT_AT);
    await press(t("removePickupTime"));
    await press(t("askForRide"));
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0].body).not.toHaveProperty("requestedPickupAt");
  });

  const refresh = (next: Partial<RideOverview>) => {
    now = { ...now, ...next };
    return act(async () => void (await refreshRides("north")));
  };

  const PROMPT = "Choose Who the Ride Is For";

  test("picks the rider only when there's one to pick", async () => {
    now = overview({ people: [PARENT] });
    await askForm();
    expect(picked("rider").map((one) => one.props.accessibilityLabel)).toEqual(["Test Parent"]);
    expect(screen.queryByText(PROMPT)).toBeNull();
    expect(asking()).toMatchObject({ disabled: false });
  });

  test("picks nobody when there's more than one, until the person does", async () => {
    await askForm();
    expect(picked("rider")).toHaveLength(0);
    expect(screen.getByText(PROMPT)).toBeTruthy();
    expect(asking()).toMatchObject({ disabled: true });
    await press(t("askForRide"));
    expect(sent).toHaveLength(0);
    // Being left as the only one doesn't pick them by itself.
    await refresh({ people: [CHILD] });
    expect(picked("rider")).toHaveLength(0);
    await choose("rider", "Test Child");
    expect(screen.queryByText(PROMPT)).toBeNull();
    expect(asking()).toMatchObject({ disabled: false });
  });

  test("never asks for someone else when the chosen rider is gone", async () => {
    await askForm();
    await choose("rider", "Test Child");
    await type(t("pickupAddress"), "1 Test Way");
    await refresh({ people: [PARENT] });
    expect(picked("rider")).toHaveLength(0);
    expect(screen.getByText("Choose Who the Ride Is For Again")).toBeTruthy();
    expect(asking()).toMatchObject({ disabled: true });
    await press(t("askForRide"));
    expect(sent).toHaveLength(0);
    // Coming back doesn't pick them again by itself.
    await refresh({ people: [PARENT, CHILD] });
    expect(picked("rider")).toHaveLength(0);
    await choose("rider", "Test Parent");
    expect(screen.queryByText("Choose Who the Ride Is For Again")).toBeNull();
    await press(t("askForRide"));
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0].body).toMatchObject({ passengerPersonId: "me", pickupAddress: "1 Test Way" });
  });

  test("never turns a ride to an event into another trip when the event is gone", async () => {
    await askForm(/Band Practice/);
    await choose("rider", "Test Parent");
    await press(t("addPickupTime"));
    await refresh({ events: [] });
    expect(picked("event")).toHaveLength(0);
    // Nothing else moves to stand in for it.
    expect(picked("direction").map((one) => one.props.accessibilityLabel)).toEqual([t("directionToEvent")]);
    expect(screen.queryByTestId("pickup-picker")).toBeNull();
    expect(screen.getByText("That Event Is No Longer Listed. Choose Again.")).toBeTruthy();
    expect(asking()).toMatchObject({ disabled: true });
    await press(t("askForRide"));
    expect(sent).toHaveLength(0);
    await choose("event", "Another Trip, Not for an Event");
    expect(screen.queryByText("That Event Is No Longer Listed. Choose Again.")).toBeNull();
    await press(t("askForRide"));
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0].body).not.toHaveProperty("eventId");
  });

  test("keeps the chosen event when it starts while the form is open", async () => {
    const soon = Date.now() + 60_000;
    now = { ...now, events: [{ ...PRACTICE, startsAt: new Date(soon).toISOString() }] };
    await askForm(/Band Practice/);
    await choose("rider", "Test Parent");
    jest.setSystemTime(soon + 1000);
    await refresh({});
    expect(picked("event").map((one) => one.props.accessibilityLabel)).toEqual([expect.stringMatching(/^Band Practice, Started /)]);
    expect(screen.queryByText("That Event Is No Longer Listed. Choose Again.")).toBeNull();
    await press(t("askForRide"));
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0].body).toMatchObject({ eventId: "practice" });
  });

  test("tells two events with the same title apart by their day, to see and to hear", async () => {
    const days = [noon(3), noon(5)].map((at) => rideDayAndTime(at.toISOString()));
    now = overview({
      people: [PARENT],
      events: [PRACTICE, event("Band Practice", noon(5).toISOString(), { id: "second" })],
    });
    await askForm();
    const group = within(screen.getByTestId("choices-event"));
    for (const day of days) {
      expect(group.getByText(day)).toBeTruthy();
      expect(group.getByRole("button", { name: `Band Practice, ${day}` })).toBeTruthy();
    }
    await choose("event", `Band Practice, ${days[1]}`);
    await press(t("askForRide"));
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0].body).toMatchObject({ eventId: "second" });
  });

  test("says so when the event is gone by the time the form opens", async () => {
    await rides();
    await go("/rides/ask?eventId=gone");
    expect(await screen.findByText("That Event Is No Longer Listed. Choose Again.")).toBeTruthy();
    expect(asking()).toMatchObject({ disabled: true });
  });

  test("an all-day event today starts the picker from now once noon has passed", async () => {
    const day = noon(0);
    const stored = new Date(Date.UTC(day.getFullYear(), day.getMonth(), day.getDate())).toISOString();
    now = overview({ people: [PARENT], events: [event("Contest Day", stored, { allDay: true })] });
    await rides();
    // After the router's fake timers are in.
    const at = new Date(day.getFullYear(), day.getMonth(), day.getDate(), 14, 7, 20);
    jest.setSystemTime(at);
    await press(/Contest Day/);
    await press(t("addPickupTime"));
    const value: Date = picker().props.value;
    expect(value).toEqual(new Date(day.getFullYear(), day.getMonth(), day.getDate(), 14, 10));
    expect(picker().props.minimumDate.getTime()).toBeGreaterThanOrEqual(at.getTime());
    expect(picker().props.minimumDate.getTime()).toBeLessThan(value.getTime());
  });

  test("trying again after a lost answer keeps the default time, the body and the key", async () => {
    // Today's event has no time left, so the default is the next five minutes.
    const day = noon(0);
    const stored = new Date(Date.UTC(day.getFullYear(), day.getMonth(), day.getDate())).toISOString();
    now = overview({ people: [PARENT], events: [event("Today's Contest", stored, { allDay: true })] });
    await askForm();
    const at = (minute: number, second: number) => new Date(day.getFullYear(), day.getMonth(), day.getDate(), 13, minute, second);
    jest.setSystemTime(at(4, 50));
    await choose("event", /^Today's Contest/);
    await press(t("addPickupTime"));
    write = () => {
      throw new TypeError("Network request failed");
    };
    await press(t("askForRide"));
    await screen.findByText(t("youAreOffline"));
    jest.setSystemTime(at(5, 20));
    // The overview is read again, as after coming back to the app.
    await act(() => refreshRides("north"));
    write = answer({});
    await press(t("askForRide"));
    await waitFor(() => expect(sent).toHaveLength(2));
    expect(sent[0].body).toMatchObject({ requestedPickupAt: at(5, 0).toISOString() });
    expect(sent[1].body).toEqual(sent[0].body);
    expect(sent[1].key).toBe(sent[0].key);
  });

  test("never sends a pickup time that has passed", async () => {
    await askForm(/Band Practice/);
    await choose("rider", "Test Parent");
    await press(t("addPickupTime"));
    await pick(new Date(Date.now() - 60 * 60 * 1000));
    await press(t("askForRide"));
    expect(screen.getByRole("alert")).toHaveTextContent("That Pickup Time Has Passed. Choose Another.");
    expect(sent).toHaveLength(0);
    await pick(eventDayAt(17, 30));
    expect(screen.queryByRole("alert")).toBeNull();
    await press(t("askForRide"));
    await waitFor(() => expect(sent).toHaveLength(1));
  });

  test("tells VoiceOver which button is which", async () => {
    await askForm();
    const labels = (group: string) =>
      within(screen.getByTestId(`choices-${group}`))
        .getAllByRole("button")
        .map((one) => one.props.accessibilityLabel);
    expect(labels("seats").slice(0, 3)).toEqual(["1 Seat", "2 Seats", "3 Seats"]);
    expect(labels("event")).toEqual([`Band Practice, ${rideDayAndTime(PRACTICE.startsAt!)}`, "Another Trip, Not for an Event"]);
    expect(labels("direction")).toContain("Another Trip, Some Other Direction");
  });

  test("shows the server's words for a refusal and keeps what was typed", async () => {
    write = refused("Guardian Consent Is Needed First");
    const app = await askForm();
    await choose("rider", "Test Parent");
    await type(t("pickupAddress"), "1 Test Way");
    await press(t("askForRide"));
    expect(await screen.findByText("Guardian Consent Is Needed First")).toBeTruthy();
    expect(app.getPathname()).toBe("/rides/ask");
    expect(screen.getByLabelText(t("pickupAddress")).props.value).toBe("1 Test Way");
  });

  test("sends one request for two taps, and the button waits", async () => {
    let finish!: (reply: Reply) => void;
    write = () => new Promise((done) => (finish = done));
    await askForm();
    await choose("rider", "Test Parent");
    await press(t("askForRide"));
    expect(button(t("askForRide")).props.accessibilityState).toMatchObject({ disabled: true });
    await press(t("askForRide"));
    expect(sent).toHaveLength(1);
    await act(async () => finish(ok(now)));
  });

  test("nothing on the form changes while it's sent, so trying again after a lost answer can't ask twice", async () => {
    now = overview({ people: [PARENT, CHILD], events: [PRACTICE] });
    await askForm(/Band Practice/);
    await choose("rider", "Test Child");
    await press(t("addPickupTime"));
    await type(t("pickupAddress"), "1 Test Way");
    let lose!: () => void;
    write = () => new Promise((_done, fail) => (lose = () => fail(new TypeError("Network request failed"))));
    await press(t("askForRide"));

    const fields = [t("pickupAddress"), t("pickupNote"), t("dropoffAddress"), t("dropoffNote")];
    for (const label of fields) await type(label, "Changed");
    await choose("rider", "Test Parent");
    await choose("event", t("anotherTripNoEvent"));
    await choose("direction", t("directionRoundTrip"));
    await choose("seats", "3 Seats");
    expect(picker().props.disabled).toBe(true);
    await press(t("removePickupTime"));
    const held = fields.map((label) => screen.getByLabelText(label).props.value);

    await act(async () => lose());
    expect(screen.getByText(t("youAreOffline"))).toBeTruthy();
    write = answer({});
    await press(t("askForRide"));
    await waitFor(() => expect(sent).toHaveLength(2));
    expect(held).toEqual(["1 Test Way", "", "", ""]);
    expect(sent[1]).toEqual(sent[0]);
    expect(sent[1].body).toMatchObject({ passengerPersonId: "kid", eventId: "practice", direction: "to_event", seatsNeeded: 1 });
  });

  test("keeps nothing that was typed once the screen closes", async () => {
    const app = await askForm();
    await type(t("pickupAddress"), "1 Test Way");
    await type(t("pickupNote"), "Side door");
    await press(t("addPickupTime"));
    await act(async () => router.back());
    await waitFor(() => expect(app.getPathname()).toBe("/rides"));
    await press(t("askForRide"));
    expect((await screen.findByLabelText(t("pickupAddress"))).props.value).toBe("");
    expect(screen.getByLabelText(t("pickupNote")).props.value).toBe("");
    expect(screen.queryByTestId("pickup-picker")).toBeNull();
  });

  test("keeps nothing that was typed or chosen once the app locks", async () => {
    now = overview({ people: [PARENT, CHILD, person("kid2", "Other Child")], events: [PRACTICE] });
    mockStore.set("bandwagon.faceIdLock", "on");
    const listeners = new Set<(state: string) => void>();
    jest.spyOn(AppState, "addEventListener").mockImplementation(((_type: string, listener: (state: string) => void) => {
      listeners.add(listener);
      return { remove: () => listeners.delete(listener) };
    }) as never);
    // Face ID works at the start, then not until the person tries again.
    const faceId = jest.requireMock("expo-local-authentication").authenticateAsync as jest.Mock;
    faceId.mockResolvedValue({ success: false });
    faceId.mockResolvedValueOnce({ success: true });
    await renderRouter("./src/app");
    await screen.findByTestId("home-scroll");
    // After the router's fake timers, which would undo it.
    let clock = Date.now();
    jest.spyOn(Date, "now").mockImplementation(() => clock);
    await go("/rides/ask");
    await choose("rider", "Other Child");
    await type(t("pickupAddress"), "1 Test Way");
    await act(async () => [...listeners].forEach((listener) => listener("background")));
    clock += 60_000;
    await act(async () => [...listeners].forEach((listener) => listener("active")));
    await screen.findByRole("header", { name: t("locked") });
    expect(screen.queryByDisplayValue("1 Test Way", { includeHiddenElements: true })).toBeNull();
    faceId.mockResolvedValueOnce({ success: true });
    await press(t("tryAgain"));
    expect((await screen.findByLabelText(t("pickupAddress"))).props.value).toBe("");
    // Two children and a parent: the form that's back doesn't guess which.
    expect(picked("rider")).toHaveLength(0);
    expect(screen.getByText("Choose Who the Ride Is For")).toBeTruthy();
    expect(asking()).toMatchObject({ disabled: true });
  });

  test("offers a helped child only with permission to ask", async () => {
    now = overview({ people: [PARENT, HELPED, WATCHED] });
    await askForm();
    const riders = within(screen.getByTestId("choices-rider"));
    expect(riders.getByRole("button", { name: "Helped Child" })).toBeTruthy();
    expect(riders.queryByRole("button", { name: "Watched Child" })).toBeNull();
  });

  test("asks for a helped child with one seat and no drop-off", async () => {
    now = overview({ people: [PARENT, HELPED] });
    await askForm();
    await type(t("dropoffAddress"), "2 Test Way");
    await type(t("dropoffNote"), "Front");
    await choose("seats", "3 Seats");
    await choose("rider", "Helped Child");
    expect(screen.queryByTestId("choices-seats")).toBeNull();
    expect(screen.queryByLabelText(t("dropoffAddress"))).toBeNull();
    expect(screen.queryByLabelText(t("dropoffNote"))).toBeNull();
    await type(t("pickupAddress"), "1 Test Way");
    await press(t("askForRide"));
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0].body).toEqual({ passengerPersonId: "helped", direction: "other", pickupAddress: "1 Test Way" });
  });
});

describe("a request", () => {
  const OFFERED = request("q1", "open", {
    eventTitle: "Open Night",
    pickupArea: "Test Town",
    offers: [offer("o1", "Dana Driver"), offer("o2", "Lee Driver", { seatsOffered: 1, proposedPickupAt: null })],
  });

  async function open(id = "q1", title: string | RegExp = /Open Night/) {
    const app = await rides();
    await press(title);
    await waitFor(() => expect(app.getPathname()).toBe(`/rides/request/${id}`));
    return app;
  }

  test("shows each offer, and accepting one turns the request into a ride", async () => {
    now = overview({ people: [PARENT, CHILD], requests: [OFFERED] });
    write = answer({
      requests: [{ ...OFFERED, status: "matched", offers: [offer("o1", "Dana Driver", { status: "accepted" })] }],
      rides: [ride("Open Night", noon(3).toISOString(), "confirmed", { driverName: "Dana Driver" })],
    });
    const app = await open();
    expect(screen.getByText("Dana Driver")).toBeTruthy();
    expect(screen.getByText("Lee Driver")).toBeTruthy();
    expect(screen.getByText("2 Seats")).toBeTruthy();
    // Lee's offer, and the one seat the request needs.
    expect(screen.getAllByText("1 Seat")).toHaveLength(2);
    expect(screen.getByText(`Pickup: ${rideDayAndTime(noon(3).toISOString())}`)).toBeTruthy();
    expect(screen.getByText("Pickup Area: Test Town")).toBeTruthy();
    expect(screen.queryByRole("button", { name: t("approve") })).toBeNull();
    await press("Accept the Offer From Dana Driver");
    await waitFor(() => expect(app.getPathname()).toBe("/rides"));
    expect(sent).toEqual([expect.objectContaining({ path: "/api/v1/ride-requests/q1/offers/o1/accept", body: undefined })]);
    expect(list().getByText(t("noRequests"))).toBeTruthy();
    expect(list().getByText("Driver: Dana Driver")).toBeTruthy();
  });

  test.each([
    ["Accept", () => press("Accept the Offer From Dana Driver")],
    ["Approve", () => press(t("approve"))],
    [
      "Not This Time",
      async () => {
        const alert = jest.spyOn(Alert, "alert").mockImplementation(() => {});
        alert.mockClear();
        await press(t("notThisTime"));
        const choices = alert.mock.calls[0][2] as { text: string; onPress?: () => void }[];
        await act(async () => choices.find((one) => one.text === "Decline")!.onPress!());
        alert.mockClear();
      },
    ],
  ])("while %s is in flight, every action waits and a second tap sends nothing", async (_name, start) => {
    now = overview({ people: [PARENT, CHILD], requests: [{ ...OFFERED, needsApproval: true }] });
    let finish!: (reply: Reply) => void;
    write = () => new Promise((done) => (finish = done));
    await open();
    await start();
    const alert = jest.spyOn(Alert, "alert").mockImplementation(() => {});
    alert.mockClear();
    for (const name of ["Accept the Offer From Dana Driver", t("approve"), t("notThisTime")]) {
      expect(button(name).props.accessibilityState).toMatchObject({ disabled: true });
      await press(name);
    }
    expect(sent).toHaveLength(1);
    expect(alert).not.toHaveBeenCalled();
    await act(async () => finish(ok(now)));
  });

  test("shows the server's words when an offer can't be accepted", async () => {
    now = overview({ people: [PARENT], requests: [OFFERED] });
    write = refused("That Driver Can't Drive Right Now. Choose Another Offer.");
    const app = await open();
    await press("Accept the Offer From Dana Driver");
    expect(await screen.findByText("That Driver Can't Drive Right Now. Choose Another Offer.")).toBeTruthy();
    expect(app.getPathname()).toBe("/rides/request/q1");
  });

  test("has no Accept for an offer already taken", async () => {
    now = overview({
      people: [PARENT, HELPED],
      requests: [request("q1", "matched", { eventTitle: "Open Night", passengerPersonId: "helped", offers: [offer("o1", "Dana Driver", { status: "accepted" })] })],
    });
    await open();
    expect(screen.getByText(t("offerAccepted"))).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^Accept/ })).toBeNull();
  });

  test.each([
    [["request_rides"], true],
    [["approve_rides", "view_ride_details"], false],
  ] as const)("a trusted adult who may %j sees Accept: %s", async (mayDo, shown) => {
    now = overview({
      people: [PARENT, { ...HELPED, mayDo: [...mayDo] }],
      requests: [{ ...OFFERED, passengerPersonId: "helped" }],
    });
    await open();
    expect(screen.queryByRole("button", { name: "Accept the Offer From Dana Driver" }) !== null).toBe(shown);
  });

  test("draws a request and an offer in a state the app doesn't know", async () => {
    now = overview({
      people: [PARENT],
      requests: [{ ...OFFERED, offers: [offer("o1", "Dana Driver", { status: "made_up" as never })] }],
    });
    await open();
    now = { ...now, requests: now.requests.map((one) => ({ ...one, status: "made_up" as never })) };
    await act(async () => void (await refreshRides("north")));
    const drawn = within(screen.getByTestId("request-scroll"));
    expect(drawn.getByText("Dana Driver")).toBeTruthy();
    expect(drawn.getAllByText("Something Else Set on the Website")).toHaveLength(2);
    expect(drawn.queryByRole("button", { name: /Accept/ })).toBeNull();
  });

  test("for a helped child, draws without what the server doesn't say", async () => {
    now = overview({
      people: [PARENT, HELPED],
      requests: [
        request("q1", "open", {
          publicRef: null,
          eventTitle: null,
          direction: null,
          seatsNeeded: null,
          passengerPersonId: "helped",
          passengerName: "Helped Child",
          offers: [offer("o1", "Dana Driver", { seatsOffered: null, proposedPickupAt: null })],
        }),
      ],
    });
    await open("q1", /Helped Child/);
    expect(screen.getByText("Dana Driver")).toBeTruthy();
    expect(screen.queryByText(/Seat|null/)).toBeNull();
  });

  const WAITING = request("q1", "pending_approval", { eventTitle: "Open Night", needsApproval: true });

  test("a guardian approves it, and it stays on screen", async () => {
    now = overview({ people: [PARENT, CHILD], requests: [WAITING] });
    write = answer({ requests: [{ ...WAITING, status: "open", needsApproval: false }] });
    const app = await open();
    await press(t("approve"));
    expect(await screen.findByText(t("statusOpen"))).toBeTruthy();
    expect(sent[0]).toMatchObject({ path: "/api/v1/ride-requests/q1/approval", body: { approve: true } });
    expect(app.getPathname()).toBe("/rides/request/q1");
    expect(screen.queryByRole("button", { name: t("notThisTime") })).toBeNull();
  });

  type Choice = { text: string; style?: string; onPress?: () => void };
  /** Taps Not This Time, and gives back the buttons of the question it asks. */
  async function declining() {
    const alert = jest.spyOn(Alert, "alert").mockImplementation(() => {});
    alert.mockClear();
    await press(t("notThisTime"));
    expect(alert).toHaveBeenCalledTimes(1);
    expect(alert.mock.calls[0][0]).toBe("Decline This Ride Request?");
    const choices = alert.mock.calls[0][2] as Choice[];
    return {
      choices,
      choose: (text: string) => act(async () => choices.find((one) => one.text === text)!.onPress?.()),
    };
  }

  test("asks before declining, and Keep It sends nothing", async () => {
    now = overview({ people: [PARENT, CHILD], requests: [WAITING] });
    const app = await open();
    const question = await declining();
    expect(question.choices.map(({ text, style }) => [text, style])).toEqual([
      ["Keep It", "cancel"],
      ["Decline", "destructive"],
    ]);
    expect(sent).toHaveLength(0);
    await question.choose("Keep It");
    expect(sent).toHaveLength(0);
    expect(app.getPathname()).toBe("/rides/request/q1");
  });

  test("a guardian declines it, and it's gone from the list", async () => {
    now = overview({ people: [PARENT, CHILD], requests: [WAITING] });
    write = answer({ requests: [{ ...WAITING, status: "cancelled", needsApproval: false }] });
    const app = await open();
    const question = await declining();
    expect(sent).toHaveLength(0);
    await question.choose("Decline");
    await waitFor(() => expect(app.getPathname()).toBe("/rides"));
    expect(sent).toHaveLength(1);
    expect(sent[0].body).toEqual({ approve: false });
    expect(list().getByText(t("noRequests"))).toBeTruthy();
  });

  test("shows no Approve to someone who may not give it", async () => {
    now = overview({ people: [PARENT], requests: [{ ...WAITING, needsApproval: false }] });
    await open();
    expect(screen.queryByRole("button", { name: t("approve") })).toBeNull();
    expect(screen.queryByRole("button", { name: t("notThisTime") })).toBeNull();
  });

  test("says so when it isn't there anymore", async () => {
    await rides();
    await go("/rides/request/gone");
    expect(await screen.findByText(t("requestGone"))).toBeTruthy();
  });
});

test("Rides draws nothing until it's opened, so a problem is read out once", async () => {
  const spoken = jest.spyOn(AccessibilityInfo, "announceForAccessibility");
  spoken.mockClear();
  read = () => {
    throw new TypeError("Network request failed");
  };
  await renderRouter("./src/app");
  await screen.findByRole("header", { name: t("youAreOffline") });
  expect(screen.queryByTestId("rides-scroll", { includeHiddenElements: true })).toBeNull();
  expect(spoken.mock.calls.filter(([words]) => words === t("youAreOffline"))).toHaveLength(1);
});
