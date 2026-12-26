// A driver looks at the open requests and offers seats on one.
import { act, fireEvent, renderRouter, screen, waitFor, within } from "expo-router/testing-library";
import { router } from "expo-router";
import { Alert, AppState, Linking } from "react-native";

import type { RideOverview } from "../src/api/types";
import { rideDay, rideDayAndTime } from "../src/rides/format";
import { t } from "../src/strings";
import { openRequest, overview, ride } from "../test-support/rides";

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
jest.mock("@react-native-community/datetimepicker", () => {
  const { View } = jest.requireActual("react-native");
  return { __esModule: true, default: (props: object) => <View testID="pickup-picker" {...props} /> };
});

/** Noon, some days from now, on this phone's clock. */
const noon = (days: number) => {
  const now = new Date();
  return new Date(now.getFullYear(), now.getMonth(), now.getDate() + days, 12);
};
/** An all-day event that many days from now, as the server stores it. */
const allDay = (days: number) => {
  const day = noon(days);
  return new Date(Date.UTC(day.getFullYear(), day.getMonth(), day.getDate())).toISOString();
};
const GAME_AT = noon(3).toISOString();
const WANTED_AT = noon(2).toISOString();
const SETUP_URL = "https://bandwagon.club/app/driver";

const OPEN = openRequest("o1", { eventStartsAt: GAME_AT, requestedPickupAt: WANTED_AT, seatsNeeded: 2 });
const READY = { ready: true, seatCapacity: 4 };

type Sent = { path: string; method: string; body: unknown; key?: string };
type Reply = { status: number; body: unknown };
let sent: Sent[] = [];
let reads = 0;
let now: RideOverview;
let write: (call: Sent) => Reply | Promise<Reply>;

const ok = (dashboard: RideOverview): Reply => ({ status: 200, body: { dashboard } });
const answer = (next: Partial<RideOverview>) => () => ok((now = { ...now, ...next }));
const offered = answer({ openRequests: [{ ...OPEN, myOffer: { id: "f1", seatsOffered: 2 } }] });

beforeEach(() => {
  jest.restoreAllMocks();
  mockStore.clear();
  mockStore.set("bandwagon.sessionToken", "token-1");
  sent = [];
  reads = 0;
  now = overview({ openRequests: [OPEN], driver: READY });
  write = offered;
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
    } else if (path === "/api/v1/dashboard") {
      reads += 1;
      reply = ok(now);
    } else {
      const call = { path, method: init.method, body: init.body && JSON.parse(init.body), key: init.headers["idempotency-key"] };
      sent.push(call);
      reply = await write(call);
    }
    return { ok: reply.status < 400, status: reply.status, headers: { get: () => null }, text: async () => JSON.stringify(reply.body) };
  }) as unknown as typeof fetch;
});

const button = (name: string | RegExp) => screen.getByRole("button", { name });
const press = (name: string | RegExp) => fireEvent.press(button(name));
const list = () => within(screen.getByTestId("rides-scroll"));
const form = () => within(screen.getByTestId("offer-scroll"));
const go = (path: string) => act(async () => router.navigate(path as never));
const offerButton = () => t("offerRideFor").replace("{event}", "Away Game");

/** The Drive side of the Rides tab, with the overview in. */
async function drive() {
  const app = await renderRouter("./src/app");
  await screen.findByTestId("home-scroll");
  await go("/rides");
  await screen.findByRole("header", { name: t("upcomingEvents") });
  await press(t("drive"));
  return app;
}

async function offerForm() {
  const app = await drive();
  await press(offerButton());
  await screen.findByLabelText(t("offerNote"));
  return app;
}

const picker = () => screen.getByTestId("pickup-picker");
const pick = (at: Date) => act(async () => picker().props.onValueChange({}, at));
const seats = () =>
  within(screen.getByTestId("choices-seats"))
    .getAllByRole("button", { selected: true })
    .map((one) => one.props.accessibilityLabel);

describe("Drive", () => {
  test("shows each open request: event, asked time, direction, seats and pickup area", async () => {
    await drive();
    expect(list().getByRole("header", { name: t("openRequestsTitle") })).toBeTruthy();
    expect(list().getByRole("header", { name: "Away Game" })).toBeTruthy();
    expect(list().getByText(`Pickup: ${rideDayAndTime(WANTED_AT)}`)).toBeTruthy();
    // A time that was asked for stands in for the event's.
    expect(list().queryByText(rideDayAndTime(GAME_AT))).toBeNull();
    expect(list().getByText(t("directionToEvent"))).toBeTruthy();
    expect(list().getByText("2 Seats")).toBeTruthy();
    expect(list().getByText("Pickup Area: Test Town")).toBeTruthy();
    expect(button(offerButton())).toBeTruthy();
  });

  test("shows the event's time when none was asked for, and says when there's none", async () => {
    now = overview({
      openRequests: [
        openRequest("a", { eventStartsAt: GAME_AT }),
        openRequest("b", { eventTitle: null }),
      ],
      driver: READY,
    });
    await drive();
    expect(list().getByText(rideDayAndTime(GAME_AT))).toBeTruthy();
    expect(list().getByText("Time Not Set")).toBeTruthy();
  });

  test("shows an all-day event's own day and no time, never the evening before", async () => {
    now = overview({
      driver: READY,
      openRequests: [openRequest("a", { eventStartsAt: allDay(4), eventAllDay: true })],
      rides: [ride("Contest Drive", null, "confirmed", { role: "driver", eventStartsAt: allDay(6), eventAllDay: true })],
    });
    await drive();
    expect(list().getByText(rideDay(noon(4).toISOString()))).toBeTruthy();
    expect(list().getByText(rideDay(noon(6).toISOString()))).toBeTruthy();
  });

  test("says so when there's nothing to drive and nobody asking", async () => {
    now = overview({ driver: READY });
    await drive();
    expect(list().getByText(t("noDrives"))).toBeTruthy();
    expect(list().getByText(t("noRequests"))).toBeTruthy();
  });

  test("lists the driver's own upcoming rides before the open requests", async () => {
    const pickup = noon(1).toISOString();
    now = overview({
      openRequests: [OPEN],
      driver: READY,
      rides: [
        ride("Later Drive", null, "confirmed", { role: "driver", eventStartsAt: noon(5).toISOString() }),
        ride("Sooner Drive", pickup, "confirmed", { role: "driver" }),
        ride("Old Drive", noon(-2).toISOString(), "completed", { role: "driver" }),
        ride("Family Ride", pickup),
      ],
    });
    await drive();
    expect(list().getByText(rideDayAndTime(pickup))).toBeTruthy();
    expect(list().getByText(rideDayAndTime(noon(5).toISOString()))).toBeTruthy();
    expect(list().queryByText("Old Drive")).toBeNull();
    expect(list().queryByText("Family Ride")).toBeNull();
    const headers = list()
      .getAllByRole("header")
      .map((one) => one.props.children);
    expect(headers).toEqual([t("drivingTitle"), "Sooner Drive", "Later Drive", t("openRequestsTitle"), "Away Game"]);
  });

  test("shows what was already offered, with no way to offer again", async () => {
    now = overview({ openRequests: [{ ...OPEN, myOffer: { id: "f1", seatsOffered: 3 } }], driver: READY });
    await drive();
    expect(list().getByText("You Offered 3 Seats")).toBeTruthy();
    expect(screen.queryByRole("button", { name: offerButton() })).toBeNull();
  });

  test("never shows an address or a rider's name, and asks for none", async () => {
    // Fields the server doesn't send here, to show nothing would draw them.
    const leaky = { ...OPEN, pickupAddress: "1 Test Way", dropoffAddress: "2 Test Way", passengerName: "Test Child" };
    now = overview({
      openRequests: [leaky],
      driver: READY,
      rides: [ride("Drive", noon(1).toISOString(), "confirmed", { role: "driver", pickupLocationId: "l1" })],
    });
    await drive();
    const gone = () => expect(screen.queryByText(/Test Way|Test Child/, { includeHiddenElements: true })).toBeNull();
    gone();
    await press(offerButton());
    await screen.findByLabelText(t("offerNote"));
    gone();
    expect(sent).toHaveLength(0);
  });
});

describe("a driver who isn't ready", () => {
  const notReady = (setupUrl?: string) =>
    (now = overview({ openRequests: [OPEN], driver: { ready: false, seatCapacity: null, setupUrl } }));

  test("sees how to finish setup, and no requests or offers", async () => {
    notReady(SETUP_URL);
    const open = jest.spyOn(Linking, "openURL").mockResolvedValue(undefined);
    await drive();
    expect(list().getByRole("header", { name: t("driverSetupTitle") })).toBeTruthy();
    expect(list().getByText(t("driverSetupText"))).toBeTruthy();
    expect(screen.queryByText("Away Game", { includeHiddenElements: true })).toBeNull();
    expect(screen.queryByRole("header", { name: t("openRequestsTitle") })).toBeNull();
    expect(screen.queryByRole("button", { name: offerButton() })).toBeNull();
    await press(t("openDriverSetup"));
    expect(open).toHaveBeenCalledWith(SETUP_URL);
  });

  test("says so when the browser can't be opened", async () => {
    notReady(SETUP_URL);
    jest.spyOn(Linking, "openURL").mockRejectedValue(new Error("Unable to open the page"));
    const alert = jest.spyOn(Alert, "alert").mockImplementation(() => {});
    await drive();
    await press(t("openDriverSetup"));
    await waitFor(() => expect(alert).toHaveBeenCalledWith(t("somethingWentWrong")));
  });

  test.each([
    ["is missing", undefined],
    ["isn't https", "http://bandwagon.club/app/driver"],
    ["is another host", "https://evil.example/app/driver"],
    ["only starts like the host", "https://bandwagon.club.evil.example/app/driver"],
    ["hides the real host behind a name", "https://bandwagon.club@evil.example/app/driver"],
    ["isn't a web page", "tel:5550100"],
  ])("gets the words and no button when the address %s", async (_name, setupUrl) => {
    notReady(setupUrl);
    await drive();
    expect(list().getByText(t("driverSetupText"))).toBeTruthy();
    expect(screen.queryByRole("button", { name: t("openDriverSetup") })).toBeNull();
  });

  test("still sees the rides they're driving, with the setup card", async () => {
    notReady(SETUP_URL);
    now = { ...now, rides: [ride("My Drive", noon(1).toISOString(), "confirmed", { role: "driver" })] };
    await drive();
    expect(list().getByRole("header", { name: "My Drive" })).toBeTruthy();
    expect(list().getByRole("header", { name: t("driverSetupTitle") })).toBeTruthy();
    expect(screen.queryByRole("header", { name: t("openRequestsTitle") })).toBeNull();
  });

  test("is offered no form, even when the screen is opened directly", async () => {
    notReady(SETUP_URL);
    await drive();
    await go("/rides/offer/o1");
    expect(await form().findByText(t("driverSetupText"))).toBeTruthy();
    expect(screen.queryByLabelText(t("offerNote"))).toBeNull();
    expect(form().queryByRole("button", { name: t("offerRide") })).toBeNull();
  });
});

describe("offering a ride", () => {
  test("starts from the driver's seats, sends only those, and returns with the offer showing", async () => {
    const app = await offerForm();
    expect(app.getPathname()).toBe("/rides/offer/o1");
    expect(form().getByText("Pickup Area: Test Town")).toBeTruthy();
    expect(seats()).toEqual(["4 Seats"]);
    expect(screen.queryByTestId("pickup-picker")).toBeNull();
    await press(t("offerRide"));
    await waitFor(() => expect(app.getPathname()).toBe("/rides"));
    expect(sent).toEqual([expect.objectContaining({ method: "POST", path: "/api/v1/ride-requests/o1/offers" })]);
    expect(sent[0].body).toEqual({ seatsOffered: 4 });
    expect(sent[0].key).toBeTruthy();
    expect(list().getByText("You Offered 2 Seats")).toBeTruthy();
    expect(screen.queryByRole("button", { name: offerButton() })).toBeNull();
  });

  test("starts at 1 seat without a driver profile", async () => {
    now = overview({ openRequests: [OPEN], driver: { ready: true, seatCapacity: null } });
    await offerForm();
    expect(seats()).toEqual(["1 Seat"]);
  });

  test("sends the seats, the time and the note that were chosen", async () => {
    await offerForm();
    await press("2 Seats");
    await press(t("addPickupTime"));
    // Where the family asked to be picked up.
    expect(picker().props.value).toEqual(new Date(WANTED_AT));
    const at = new Date(noon(2).getTime() - 30 * 60 * 1000 + 42_000);
    await pick(at);
    await fireEvent.changeText(screen.getByLabelText(t("offerNote")), "  Blue car  ");
    await press(t("offerRide"));
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0].body).toEqual({
      seatsOffered: 2,
      note: "Blue car",
      proposedPickupAt: new Date(noon(2).getTime() - 30 * 60 * 1000).toISOString(),
    });
  });

  test("starts the picker at the event when no time was asked for", async () => {
    now = overview({ openRequests: [{ ...OPEN, requestedPickupAt: null }], driver: READY });
    await offerForm();
    await press(t("addPickupTime"));
    expect(picker().props.value).toEqual(new Date(GAME_AT));
  });

  test("starts the picker at noon on an all-day event's own day", async () => {
    now = overview({
      openRequests: [{ ...OPEN, requestedPickupAt: null, eventStartsAt: allDay(4), eventAllDay: true }],
      driver: READY,
    });
    await offerForm();
    await press(t("addPickupTime"));
    expect(picker().props.value).toEqual(noon(4));
    await press(t("offerRide"));
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0].body).toMatchObject({ proposedPickupAt: noon(4).toISOString() });
  });

  test("never sends a pickup time that has passed", async () => {
    await offerForm();
    await press(t("addPickupTime"));
    await pick(new Date(Date.now() - 60 * 60 * 1000));
    await press(t("offerRide"));
    expect(screen.getByRole("alert")).toHaveTextContent(t("pickupTimePassed"));
    expect(sent).toHaveLength(0);
    await press(t("removePickupTime"));
    expect(screen.queryByRole("alert")).toBeNull();
  });

  test("sends one offer for two taps, and the button waits", async () => {
    let finish!: (reply: Reply) => void;
    write = () => new Promise((done) => (finish = done));
    await offerForm();
    await press(t("offerRide"));
    expect(button(t("offerRide")).props.accessibilityState).toMatchObject({ disabled: true });
    await press(t("offerRide"));
    expect(sent).toHaveLength(1);
    await act(async () => finish(ok(now)));
  });

  test("nothing on the form changes while it's sent, so trying again after a lost answer can't offer twice", async () => {
    let lose!: () => void;
    const works = write;
    write = () => new Promise((_done, fail) => (lose = () => fail(new TypeError("Network request failed"))));
    await offerForm();
    await press(t("addPickupTime"));
    await fireEvent.changeText(screen.getByLabelText(t("offerNote")), "Blue car");
    await press(t("offerRide"));

    await fireEvent.changeText(screen.getByLabelText(t("offerNote")), "Changed");
    await press("2 Seats");
    expect(picker().props.disabled).toBe(true);
    await press(t("removePickupTime"));
    const held = [screen.getByLabelText(t("offerNote")).props.value, seats()];

    await act(async () => lose());
    expect(screen.getByText(t("youAreOffline"))).toBeTruthy();
    write = works;
    await press(t("offerRide"));
    await waitFor(() => expect(sent).toHaveLength(2));
    expect(held).toEqual(["Blue car", ["4 Seats"]]);
    expect(sent[1]).toEqual(sent[0]);
    expect(sent[1].body).toMatchObject({ note: "Blue car", seatsOffered: 4 });
  });

  test("shows the server's words for a refusal, and the setup card once the driver isn't ready", async () => {
    write = () => {
      now = overview({ driver: { ready: false, seatCapacity: 4, setupUrl: SETUP_URL } });
      return { status: 403, body: { error: { code: "not_allowed", message: "Finish Your Driver Setup on the Website First" } } };
    };
    const app = await offerForm();
    await press(t("offerRide"));
    expect(await screen.findByText("Finish Your Driver Setup on the Website First")).toBeTruthy();
    expect(await form().findByText(t("driverSetupText"))).toBeTruthy();
    expect(form().getByRole("button", { name: t("openDriverSetup") })).toBeTruthy();
    expect(screen.queryByLabelText(t("offerNote"))).toBeNull();
    expect(app.getPathname()).toBe("/rides/offer/o1");
  });

  test("keeps what was typed through a refusal that changes nothing", async () => {
    write = () => ({ status: 400, body: { error: { code: "bad_request", message: "Choose 1 to 8 Seats" } } });
    await offerForm();
    await fireEvent.changeText(screen.getByLabelText(t("offerNote")), "Blue car");
    await press(t("offerRide"));
    expect(await screen.findByText("Choose 1 to 8 Seats")).toBeTruthy();
    expect(screen.getByLabelText(t("offerNote")).props.value).toBe("Blue car");
  });

  test("keeps the form when the offer can't be sent", async () => {
    write = () => {
      throw new TypeError("Network request failed");
    };
    await offerForm();
    const before = reads;
    await press(t("offerRide"));
    expect(await screen.findByText(t("youAreOffline"))).toBeTruthy();
    expect(screen.getByLabelText(t("offerNote"))).toBeTruthy();
    expect(reads).toBe(before);
  });

  test("says so when the request is no longer there", async () => {
    write = () => {
      now = overview({ driver: READY });
      return { status: 404, body: { error: { code: "not_found", message: "That Request Isn't Available" } } };
    };
    await offerForm();
    await press(t("offerRide"));
    expect(await form().findByText(t("requestGone"))).toBeTruthy();
    expect(form().getByText("That Request Isn't Available")).toBeTruthy();
  });

  test("has no form for a request already offered on", async () => {
    now = overview({ openRequests: [{ ...OPEN, myOffer: { id: "f1", seatsOffered: 1 } }], driver: READY });
    await drive();
    await go("/rides/offer/o1");
    expect(await form().findByText("You Offered 1 Seat")).toBeTruthy();
    expect(screen.queryByLabelText(t("offerNote"))).toBeNull();
  });

  test("keeps nothing that was typed once the app locks", async () => {
    mockStore.set("bandwagon.faceIdLock", "on");
    const listeners = new Set<(state: string) => void>();
    jest.spyOn(AppState, "addEventListener").mockImplementation(((_type: string, listener: (state: string) => void) => {
      listeners.add(listener);
      return { remove: () => listeners.delete(listener) };
    }) as never);
    const faceId = jest.requireMock("expo-local-authentication").authenticateAsync as jest.Mock;
    faceId.mockResolvedValue({ success: false });
    faceId.mockResolvedValueOnce({ success: true });
    await renderRouter("./src/app");
    await screen.findByTestId("home-scroll");
    // After the router's fake timers, which would undo it.
    let clock = Date.now();
    jest.spyOn(Date, "now").mockImplementation(() => clock);
    await go("/rides/offer/o1");
    await fireEvent.changeText(await screen.findByLabelText(t("offerNote")), "Blue car");
    await act(async () => [...listeners].forEach((listener) => listener("background")));
    clock += 60_000;
    await act(async () => [...listeners].forEach((listener) => listener("active")));
    await screen.findByRole("header", { name: t("locked") });
    expect(screen.queryByDisplayValue("Blue car", { includeHiddenElements: true })).toBeNull();
    faceId.mockResolvedValueOnce({ success: true });
    await press(t("tryAgain"));
    expect((await screen.findByLabelText(t("offerNote"))).props.value).toBe("");
  });
});
