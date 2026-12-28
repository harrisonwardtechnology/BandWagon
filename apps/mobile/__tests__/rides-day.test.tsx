// Ride day: the buttons, the checked pickup, the seats, and an exact address that
// is only ever on screen while somebody is looking at it.
import { act, fireEvent, renderRouter, screen, waitFor, within } from "expo-router/testing-library";
import { router } from "expo-router";
import { AccessibilityInfo, Alert, AppState, Linking, type AlertButton } from "react-native";

import type { RideOverview } from "../src/api/types";
import { rideDayAndTime } from "../src/rides/format";
import { appleMapsUrl, googleMapsUrl } from "../src/rides/maps";
import { refreshRides } from "../src/rides/store";
import { t } from "../src/strings";
import { openRequest, overview, request, ride, type Part } from "../test-support/rides";
import { flat } from "../test-support/tree";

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
jest.mock("@react-native-community/datetimepicker", () => ({ __esModule: true, default: () => null }));
/** Drawn above every screen, so a test can change the community with the ride still in front. */
let mockPick: (id: string) => void;
jest.mock("../src/components/PasskeyOffer", () => {
  const { useSession } = jest.requireActual("../src/session/SessionProvider");
  return {
    PasskeyOffer: () => {
      mockPick = useSession().pickCommunity;
      return null;
    },
  };
});

type Ride = Part<"rides">;
type Status = Ride["status"];

const PICKUP_AT = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
const ADDRESS = "12 Test Way, Apt #4, Test Town";
const DROPOFF = "98 Sample Road, Test Town";

const drive = (status: Status, nextStatuses: Status[], more: Partial<Ride> = {}) =>
  ride("Away Game", PICKUP_AT, status, {
    id: "r1",
    role: "driver",
    driverName: "Dana Driver",
    passengerNames: ["Test Child"],
    pickupLocationId: "l1",
    dropoffLocationId: "l2",
    nextStatuses,
    ...more,
  });
const CONFIRMED = drive("confirmed", ["driver_en_route", "cancelled", "no_show"]);
const ON_THE_WAY = drive("driver_en_route", ["arrived", "cancelled"]);
const ARRIVED = drive("arrived", ["picked_up", "no_show", "cancelled"], { pickupVerificationRequired: true });
const RIDING = drive("confirmed", ["cancelled"], { role: "rider" });

type Sent = { path: string; method: string; body: unknown; key?: string; community?: string };
type Reply = { status: number; body: unknown };
let sent: Sent[] = [];
let reads = 0;
/** The dashboard fails like a phone with no signal. */
let offline = false;
let now: RideOverview;
let write: (call: Sent) => Reply | Promise<Reply>;
let listeners: Set<(state: string) => void>;
/** Everyone who heard about the app's state before the ride screen opened: the session, the store and the cover. */
let beforeTheRide: ((state: string) => void)[];

const ok = (dashboard: RideOverview): Reply => ({ status: 200, body: { dashboard } });
const answer = (...rides: Ride[]) => () => ok((now = overview({ rides })));
const refused = (code: string, message: string) => (): Reply => ({ status: 403, body: { error: { code, message } } });
const place = (address: string, label: string | null = null): Reply => ({ status: 200, body: { location: { label, address } } });
const community = (id: string, displayName: string) => ({
  id,
  slug: id,
  displayName,
  primaryHostname: null,
  branding: { communityName: null, tagline: "", welcomeText: null, logoUrl: null, accentColor: "#5b1a8a" },
});

const faceId = () => jest.requireMock("expo-local-authentication").authenticateAsync as jest.Mock;

beforeEach(() => {
  jest.restoreAllMocks();
  mockStore.clear();
  mockStore.set("bandwagon.sessionToken", "token-1");
  sent = [];
  reads = 0;
  offline = false;
  now = overview({ rides: [CONFIRMED] });
  write = ({ path }) => (path.startsWith("/api/v1/locations/") ? place(path.includes("l2") ? DROPOFF : ADDRESS) : ok(now));
  listeners = new Set();
  jest.spyOn(AppState, "addEventListener").mockImplementation(((_type: string, listener: (state: string) => void) => {
    listeners.add(listener);
    return { remove: () => listeners.delete(listener) };
  }) as never);
  // Both are React Native's own mocks, which restoring doesn't clear.
  jest.mocked(Linking.openURL).mockReset().mockResolvedValue(undefined);
  jest.mocked(Linking.canOpenURL).mockReset().mockResolvedValue(true);
  faceId().mockReset().mockResolvedValue({ success: true });
  global.fetch = jest.fn(async (url: string, init: { method: string; headers: Record<string, string>; body?: string }) => {
    const path = url.replace("https://bandwagon.club", "");
    let reply: Reply;
    if (path === "/api/v1/session") {
      const communities = [community("north", "North Band"), community("south", "South Team")];
      reply = { status: 200, body: { person: { id: "me", displayName: "Test Parent", type: "adult" }, householdId: null, communities } };
    } else if (path === "/api/v1/dashboard") {
      reads += 1;
      if (offline) throw new TypeError("Network request failed");
      reply = ok(now);
    } else if (path === "/api/v1/ride-passes/riders") {
      // The Pass tab reads this. The rest of what's sent here is writes.
      reply = { status: 200, body: { rides: [] } };
    } else if (path === "/api/v1/rides/r1/pickup-check") {
      // Nobody here is offered the check in the app. __tests__/pass-check.test.tsx has those who are.
      reply = { status: 404, body: { error: { code: "not_found", message: "We Can't Find That Ride" } } };
    } else {
      const call = {
        path,
        method: init.method,
        body: init.body && JSON.parse(init.body),
        key: init.headers["idempotency-key"],
        community: init.headers["x-bandwagon-organization"],
      };
      sent.push(call);
      reply = await write(call);
    }
    return { ok: reply.status < 400, status: reply.status, headers: { get: () => null }, text: async () => JSON.stringify(reply.body) };
  }) as unknown as typeof fetch;
});

const go = (path: string) => act(async () => router.navigate(path as never));
const day = () => within(screen.getByTestId("ride-scroll"));
const button = (name: string) => day().getByRole("button", { name });
const noButton = (name: string) => expect(day().queryByRole("button", { name })).toBeNull();
const press = (name: string) => fireEvent.press(button(name));
const appState = (state: string, to: Iterable<(state: string) => void> = listeners) =>
  act(async () => [...to].forEach((listener) => listener(state)));

async function open(...rides: Ride[]) {
  if (rides.length) now = overview({ rides });
  const app = await renderRouter("./src/app");
  await screen.findByTestId("home-scroll");
  await go("/rides");
  await screen.findByRole("header", { name: t("upcomingEvents") });
  beforeTheRide = [...listeners];
  await go("/rides/ride/r1");
  await screen.findByTestId("ride-scroll");
  return app;
}

/** Presses the button with that name on the alert that's up, and gives its style. */
const alerts = () => jest.spyOn(Alert, "alert").mockImplementation(() => {});
async function choose(alert: jest.SpyInstance, name: string) {
  const buttons = alert.mock.calls.at(-1)![2] as AlertButton[];
  const one = buttons.find(({ text }) => text === name)!;
  await act(async () => one.onPress?.());
  return one.style;
}

/** The second after a step, when the buttons wait. */
const holdOver = () => act(async () => void jest.advanceTimersByTime(1000));

const later = () => {
  let finish!: (reply: Reply) => void;
  write = () => new Promise((done) => (finish = done));
  return (reply: Reply) => act(async () => finish(reply));
};

describe("opening a ride", () => {
  test("a tap opens it, from My Rides and from Drive", async () => {
    now = overview({ rides: [CONFIRMED], driver: { ready: true, seatCapacity: 4 } });
    const app = await renderRouter("./src/app");
    await screen.findByTestId("home-scroll");
    await go("/rides");
    const list = () => within(screen.getByTestId("rides-scroll"));
    await fireEvent.press(await screen.findByRole("button", { name: /^Away Game/ }));
    expect(app.getPathname()).toBe("/rides/ride/r1");
    await act(async () => router.back());
    await fireEvent.press(list().getByRole("button", { name: t("drive") }));
    await fireEvent.press(list().getByRole("button", { name: /^Away Game/ }));
    expect(app.getPathname()).toBe("/rides/ride/r1");
  });

  test("shows who, when and the status", async () => {
    await open(ON_THE_WAY);
    expect(day().getByRole("header", { name: "Away Game" })).toBeTruthy();
    expect(day().getByText(rideDayAndTime(PICKUP_AT))).toBeTruthy();
    expect(day().getByText(t("statusOnTheWay"))).toBeTruthy();
    expect(day().getByText("Driver: Dana Driver")).toBeTruthy();
    expect(day().getByText("Riding: Test Child")).toBeTruthy();
  });

  test.each([
    ["confirmed", "Your Ride Is Confirmed"],
    ["driver_en_route", "Your Driver Is on the Way"],
    ["arrived", "Your Driver Has Arrived"],
    ["picked_up", "Picked Up and on the Way"],
    ["completed", "This Ride Is Complete"],
    ["cancelled", "This Ride Was Cancelled"],
    ["no_show", "This Ride Was Marked a No-Show"],
  ] as [Status, string][])("tells the rider's side about %s in a plain line", async (status, line) => {
    await open(drive(status, [], { role: "rider" }));
    expect(day().getByText(line)).toBeTruthy();
  });

  test.each(["rider", "driver"] as const)("a status the app doesn't know still draws, for a %s", async (role) => {
    await open(drive("teleported" as never, ["teleported" as never], { role }));
    expect(day().getByRole("header", { name: "Away Game" })).toBeTruthy();
    expect(day().getAllByText("Something Else Set on the Website")).toHaveLength(1);
    expect(day().queryByRole("button", { name: /teleported/ })).toBeNull();
  });

  test("says so when the ride isn't there", async () => {
    await open(ride("Other", PICKUP_AT));
    expect(day().getByText(t("rideGone"))).toBeTruthy();
    expect(day().queryAllByRole("button")).toHaveLength(0);
  });
});

const LABELS = ["On My Way", "I Have Arrived", "Picked Up", "Complete Ride", "Mark No-Show", "Cancel Ride"];

describe("the ride day buttons", () => {
  test.each([
    ["driver", "confirmed", CONFIRMED.nextStatuses, ["On My Way", "Mark No-Show", "Cancel Ride"]],
    ["driver", "driver_en_route", ON_THE_WAY.nextStatuses, ["I Have Arrived", "Cancel Ride"]],
    ["driver", "arrived", ARRIVED.nextStatuses, ["Picked Up", "Mark No-Show", "Cancel Ride"]],
    ["driver", "picked_up", ["completed", "cancelled"], ["Complete Ride", "Cancel Ride"]],
    ["driver", "completed", [], []],
    ["driver", "cancelled", [], []],
    ["driver", "no_show", [], []],
    ["rider", "confirmed", ["cancelled"], ["Cancel Ride"]],
    ["rider", "arrived", ["cancelled"], ["Cancel Ride"]],
    // A family that shares the carpool.
    ["rider", "confirmed", [], []],
    ["rider", "completed", [], []],
  ] as [Ride["role"], Status, Status[], string[]][])("for a %s of a %s ride are its next statuses %j", async (role, status, next, expected) => {
    await open(drive(status, next, { role }));
    const shown = day()
      .queryAllByRole("button")
      .map((one) => one.props.accessibilityLabel)
      .filter((label) => LABELS.includes(label));
    expect(shown).toEqual(expected);
  });

  test("the main next step is the large one", async () => {
    await open(ARRIVED);
    const height = (name: string) => Number(flat(button(name).props.style).minHeight);
    expect(height("Picked Up")).toBeGreaterThan(height("Mark No-Show"));
    expect(height("Picked Up")).toBeGreaterThan(height("Cancel Ride"));
  });

  test("a tap sends one step, holds every button until the answer, then shows it", async () => {
    await open();
    const finish = later();
    await press("On My Way");
    for (const name of ["On My Way", "Mark No-Show", "Cancel Ride"]) {
      expect(button(name).props.accessibilityState).toMatchObject({ disabled: true });
    }
    await press("On My Way");
    expect(sent).toEqual([
      expect.objectContaining({ method: "POST", path: "/api/v1/rides/r1/status", body: { toStatus: "driver_en_route" }, community: "north" }),
    ]);
    expect(sent[0].key).toBeTruthy();
    await finish(answer(ON_THE_WAY)());
    expect(button("I Have Arrived")).toBeDisabled();
    expect(day().getByText(t("statusOnTheWay"))).toBeTruthy();
    noButton("On My Way");
    expect(sent).toHaveLength(1);
    await holdOver();
    expect(button("I Have Arrived")).toBeEnabled();
  });

  test("a second tap just after the answer doesn't press the next step, and a later one does", async () => {
    write = answer(ARRIVED);
    await open(ON_THE_WAY);
    await press("I Have Arrived");
    for (const name of ["Picked Up", "Mark No-Show", "Cancel Ride"]) expect(button(name)).toBeDisabled();
    await press("Picked Up");
    await act(async () => void jest.advanceTimersByTime(999));
    expect(button("Picked Up")).toBeDisabled();
    await press("Picked Up");
    expect(sent).toHaveLength(1);

    await act(async () => void jest.advanceTimersByTime(1));
    for (const name of ["Picked Up", "Mark No-Show", "Cancel Ride"]) expect(button(name)).toBeEnabled();
    write = answer(drive("picked_up", ["completed"]));
    await press("Picked Up");
    expect(sent.map(({ body }) => body)).toEqual([{ toStatus: "arrived" }, { toStatus: "picked_up" }]);
    // Each step starts its own hold.
    await press("Complete Ride");
    expect(sent).toHaveLength(2);
  });

  test("a step that worked is said out loud, in the words on the screen and nothing more", async () => {
    const announce = jest.mocked(AccessibilityInfo.announceForAccessibility).mockClear();
    await open();
    write = refused("bad_request", "Not Right Now");
    await press("On My Way");
    expect(announce.mock.calls).toEqual([["Not Right Now"]]);
    announce.mockClear();
    write = answer(ON_THE_WAY);
    await press("On My Way");
    expect(announce.mock.calls).toEqual([["On the Way"]]);
    expect(day().getByText("On the Way")).toBeTruthy();
  });

  test("a step that failed can be tried again at once", async () => {
    await open();
    write = () => {
      throw new TypeError("Network request failed");
    };
    await press("On My Way");
    expect(day().getByText(t("youAreOffline"))).toBeTruthy();
    expect(button("On My Way")).toBeEnabled();
    await press("On My Way");
    expect(sent).toHaveLength(2);
  });

  test("a hold that's running when the screen closes leaves no timer behind", async () => {
    write = answer(ON_THE_WAY);
    const app = await open();
    const start = jest.spyOn(global, "setTimeout");
    const stop = jest.spyOn(global, "clearTimeout");
    await press("On My Way");
    const at = start.mock.calls.findIndex((call) => call[1] === 1000);
    expect(at).toBeGreaterThanOrEqual(0);
    const timer = start.mock.results[at].value;
    expect(stop.mock.calls).not.toContainEqual([timer]);
    await act(async () => router.back());
    expect(app.getPathname()).toBe("/rides");
    expect(stop.mock.calls.some(([one]) => one === timer)).toBe(true);
  });

  test("a pickup that must be checked first, with no check offered here, shows the server's words and the way to the website", async () => {
    write = refused("not_allowed", "This Pickup Needs to Be Checked First");
    const openUrl = jest.mocked(Linking.openURL);
    await open(ARRIVED);
    expect(day().queryByText(t("confirmOnWebsite"))).toBeNull();
    await press("Picked Up");
    expect(await day().findByText("This Pickup Needs to Be Checked First")).toBeTruthy();
    expect(day().getByText("Confirm the Pickup on the Website")).toBeTruthy();
    await press(t("openRidesOnWebsite"));
    expect(openUrl).toHaveBeenCalledWith("https://bandwagon.club/app/rides");
    // Confirming it on the website moves the ride on by itself.
    await appState("background");
    now = overview({ rides: [drive("picked_up", ["completed"], { pickupVerificationRequired: true })] });
    await appState("active");
    await day().findByRole("button", { name: "Complete Ride" });
    expect(day().queryByText("This Pickup Needs to Be Checked First")).toBeNull();
    expect(day().queryByText(t("confirmOnWebsite"))).toBeNull();
    noButton(t("openRidesOnWebsite"));
  });

  test.each([
    ["confirmed", CONFIRMED],
    ["driver_en_route", ON_THE_WAY],
    ["arrived", ARRIVED],
  ])("the driver of a %s ride is told from the start that its pickup must be checked", async (_name, one) => {
    await open({ ...one, pickupVerificationRequired: true });
    expect(day().getByText("This Pickup Must Be Checked Before You Leave")).toBeTruthy();
    expect(day().queryByText(t("confirmOnWebsite"))).toBeNull();
  });

  test.each([
    ["a pickup that isn't checked", { ...ON_THE_WAY, pickupVerificationRequired: false }],
    ["a ride already picked up", drive("picked_up", ["completed"], { pickupVerificationRequired: true })],
    ["a cancelled ride", drive("cancelled", [], { pickupVerificationRequired: true })],
    ["a rider", { ...RIDING, pickupVerificationRequired: true }],
  ])("nothing is said about checking for %s", async (_name, one) => {
    await open(one);
    expect(day().queryByText("This Pickup Must Be Checked Before You Leave")).toBeNull();
  });

  test("a refusal that has gone stays gone, through a failed read and once the ride leaves", async () => {
    const WORDS = "This Pickup Needs to Be Checked First";
    const announce = jest.mocked(AccessibilityInfo.announceForAccessibility).mockClear();
    write = refused("not_allowed", WORDS);
    await open(ARRIVED);
    await press("Picked Up");
    await day().findByText(WORDS);
    const read = () => act(async () => void (await refreshRides("north")));
    now = overview({ rides: [drive("picked_up", ["completed"])] });
    await read();
    expect(day().queryByText(WORDS)).toBeNull();
    offline = true;
    await read();
    expect(day().getByRole("header", { name: t("youAreOffline") })).toBeTruthy();
    expect(day().queryByText(WORDS)).toBeNull();
    offline = false;
    now = overview();
    await read();
    expect(day().getByText(t("rideGone"))).toBeTruthy();
    expect(day().queryByText(WORDS)).toBeNull();
    expect(announce.mock.calls.filter(([said]) => said === WORDS)).toHaveLength(1);
  });

  test("a refusal still shows once the ride has gone, since it may say why", async () => {
    await open();
    write = () => {
      now = overview();
      return refused("not_found", "That Ride Isn't Available")();
    };
    await press("On My Way");
    expect(await day().findByText(t("rideGone"))).toBeTruthy();
    expect(day().getByText("That Ride Isn't Available")).toBeTruthy();
  });

  test.each([
    ["while the alert is up", true],
    ["while it's being sent", false],
  ])("a refused cancel is shown when the ride moved on %s", async (_name, before) => {
    const alert = alerts();
    await open();
    await press("Cancel Ride");
    const finish = later();
    const moveOn = async () => {
      now = overview({ rides: [ON_THE_WAY] });
      await act(async () => void (await refreshRides("north")));
    };
    if (before) await moveOn();
    await choose(alert, "Cancel Ride");
    if (!before) await moveOn();
    await finish(refused("bad_request", "Too Late to Cancel")());
    expect(await day().findByText("Too Late to Cancel")).toBeTruthy();
  });

  test.each([
    ["not allowed for another reason", "not_allowed", false],
    ["refused another way", "bad_request", true],
  ])("Picked Up that's %s shows the server's words alone", async (_name, code, pickupVerificationRequired) => {
    write = refused(code, "Not Right Now");
    await open({ ...ARRIVED, pickupVerificationRequired });
    await press("Picked Up");
    expect(await day().findByText("Not Right Now")).toBeTruthy();
    expect(day().queryByText(t("confirmOnWebsite"))).toBeNull();
    noButton(t("openRidesOnWebsite"));
  });

  test("a pull reads the ride again and shows its new step", async () => {
    await open({ ...RIDING });
    const before = reads;
    now = overview({ rides: [drive("arrived", ["cancelled"], { role: "rider" })] });
    const control = () => screen.getByTestId("ride-scroll").props.refreshControl.props;
    await act(async () => control().onRefresh());
    expect(await day().findByText("Your Driver Has Arrived")).toBeTruthy();
    expect(reads).toBe(before + 1);
    expect(control().refreshing).toBe(false);
  });

  test("another refusal shows its words, then what's true now in their place", async () => {
    const announce = jest.mocked(AccessibilityInfo.announceForAccessibility).mockClear();
    const WORDS = "This Ride Can't Change That Way Right Now";
    await open();
    const before = reads;
    write = refused("bad_request", WORDS);
    await press("On My Way");
    expect(await day().findByText(WORDS)).toBeTruthy();
    expect(announce).toHaveBeenCalledWith(WORDS);
    expect(reads).toBe(before + 1);
    write = () => {
      now = overview({ rides: [ON_THE_WAY] });
      return refused("bad_request", WORDS)();
    };
    await press("On My Way");
    expect(await day().findByRole("button", { name: "I Have Arrived" })).toBeTruthy();
    expect(day().queryByText(WORDS)).toBeNull();
  });
});

describe("cancelling and no-shows", () => {
  test("Cancel asks first, then sends the reason and goes back to the list", async () => {
    const alert = alerts();
    write = answer();
    const app = await open(RIDING);
    await fireEvent.changeText(day().getByLabelText(t("cancelReason")), "  Practice moved  ");
    await press("Cancel Ride");
    expect(alert).toHaveBeenCalledTimes(1);
    expect(alert.mock.calls[0][0]).toBe("Cancel This Ride?");
    expect(sent).toHaveLength(0);
    await choose(alert, t("keepRide"));
    expect(sent).toHaveLength(0);
    await press("Cancel Ride");
    expect(await choose(alert, "Cancel Ride")).toBe("destructive");
    expect(sent.map(({ body }) => body)).toEqual([{ toStatus: "cancelled", reason: "Practice moved" }]);
    await waitFor(() => expect(app.getPathname()).toBe("/rides"));
    expect(screen.queryByDisplayValue(/Practice moved/, { includeHiddenElements: true })).toBeNull();
  });

  test("Cancel leaves out an empty reason, and takes at most 300 characters", async () => {
    const alert = alerts();
    await open(RIDING);
    expect(day().getByLabelText(t("cancelReason")).props.maxLength).toBe(300);
    await fireEvent.changeText(day().getByLabelText(t("cancelReason")), "   ");
    await press("Cancel Ride");
    await choose(alert, "Cancel Ride");
    expect(sent.map(({ body }) => body)).toEqual([{ toStatus: "cancelled" }]);
  });

  test("the reason is only asked for where the ride can be cancelled, and only goes with a cancel", async () => {
    await open(ON_THE_WAY);
    await fireEvent.changeText(day().getByLabelText(t("cancelReason")), "Flat tire");
    write = answer(drive("arrived", ["picked_up"]));
    await press("I Have Arrived");
    expect(sent.map(({ body }) => body)).toEqual([{ toStatus: "arrived" }]);
    expect(day().queryByLabelText(t("cancelReason"))).toBeNull();
  });

  test("a typed reason goes when its field does", async () => {
    await open(RIDING);
    await fireEvent.changeText(day().getByLabelText(t("cancelReason")), "Practice moved");
    now = overview({ rides: [{ ...RIDING, nextStatuses: [] }] });
    await act(async () => void (await refreshRides("north")));
    expect(day().queryByLabelText(t("cancelReason"))).toBeNull();
    now = overview({ rides: [RIDING] });
    await act(async () => void (await refreshRides("north")));
    expect(day().getByLabelText(t("cancelReason")).props.value).toBe("");
  });

  test("a cancel that finishes after the community changed moves nobody", async () => {
    const alert = alerts();
    const app = await open(RIDING);
    const finish = later();
    await press("Cancel Ride");
    await choose(alert, "Cancel Ride");
    await act(async () => mockPick("south"));
    await finish(ok(overview()));
    expect(app.getPathname()).toBe("/rides/ride/r1");
  });

  test("Mark No-Show asks first too, and sends no reason", async () => {
    const alert = alerts();
    await open(ARRIVED);
    await fireEvent.changeText(day().getByLabelText(t("cancelReason")), "Flat tire");
    await press("Mark No-Show");
    expect(alert.mock.calls[0][0]).toBe("Mark This Ride a No-Show?");
    expect(sent).toHaveLength(0);
    expect(await choose(alert, "Mark No-Show")).toBe("destructive");
    expect(sent.map(({ body }) => body)).toEqual([{ toStatus: "no_show" }]);
  });

  test.each(["Cancel Ride", "Mark No-Show"])("%s left up through a lock does nothing", async (name) => {
    const alert = alerts();
    mockStore.set("bandwagon.faceIdLock", "on");
    await open();
    await press(name);
    await lockAndUnlock();
    await choose(alert, name);
    expect(sent).toHaveLength(0);
  });

  test("a typed reason is gone after a lock", async () => {
    mockStore.set("bandwagon.faceIdLock", "on");
    await open(RIDING);
    await fireEvent.changeText(day().getByLabelText(t("cancelReason")), "Practice moved");
    await lockAndUnlock();
    expect((await day().findByLabelText(t("cancelReason"))).props.value).toBe("");
  });
});

/** Away for a minute and back, which locks, then a Face ID that works. `heard` is who hears about it. */
async function lockAndUnlock(heard: Iterable<(state: string) => void> = listeners, whileLocked?: () => Promise<unknown>) {
  const to = [...heard];
  let clock = Date.now();
  jest.spyOn(Date, "now").mockImplementation(() => clock);
  faceId().mockResolvedValueOnce({ success: false });
  await appState("background", to);
  clock += 60_000;
  await appState("active", to);
  await screen.findByRole("header", { name: t("locked") });
  await whileLocked?.();
  await fireEvent.press(within(screen.getByTestId("lock-screen")).getByRole("button", { name: t("tryAgain") }));
  await waitFor(() => expect(screen.queryByRole("header", { name: t("locked") })).toBeNull());
}

const SHOW_PICKUP = "Show Pickup Address";
const SHOW_DROPOFF = "Show Drop-Off Address";
const addressGone = () => expect(screen.queryByText(/Test Way|Sample Road/, { includeHiddenElements: true })).toBeNull();

describe("an exact address", () => {
  async function reveal(...rides: Ride[]) {
    const app = await open(...rides);
    await press(SHOW_PICKUP);
    expect(await day().findByText(ADDRESS)).toBeTruthy();
    return app;
  }

  test("is asked for once, only on the tap, with the ride it's for", async () => {
    const focus = jest.mocked(AccessibilityInfo.sendAccessibilityEvent).mockClear();
    const announce = jest.mocked(AccessibilityInfo.announceForAccessibility).mockClear();
    await open();
    addressGone();
    expect(sent).toHaveLength(0);
    const finish = later();
    await press(SHOW_PICKUP);
    expect(button(SHOW_PICKUP).props.accessibilityState).toMatchObject({ disabled: true });
    expect(day().getByLabelText(t("loading"))).toBeTruthy();
    await press(SHOW_PICKUP);
    expect(focus).not.toHaveBeenCalled();
    await finish(place(ADDRESS, "Band Hall"));
    expect(day().queryByLabelText(t("loading"))).toBeNull();
    // VoiceOver goes to the title. The address is never said out loud by itself.
    expect(focus.mock.calls.map(([to, what]) => [(to as unknown as { props: object }).props, what])).toEqual([
      [expect.objectContaining({ children: "Pickup Address" }), "focus"],
    ]);
    expect(announce).not.toHaveBeenCalled();
    expect(day().getByText(ADDRESS)).toBeTruthy();
    expect(day().getByText("Band Hall")).toBeTruthy();
    expect(sent).toEqual([
      expect.objectContaining({ method: "POST", path: "/api/v1/locations/l1/view", body: { rideId: "r1" }, community: "north" }),
    ]);
    expect(sent[0].key).toBeTruthy();
    // It's up already, so there's nothing to tap for it again.
    noButton(SHOW_PICKUP);
  });

  test("the drop-off is its own tap", async () => {
    await open();
    await press(SHOW_DROPOFF);
    expect(await day().findByText(DROPOFF)).toBeTruthy();
    expect(day().queryByText(ADDRESS)).toBeNull();
    expect(sent.map(({ path }) => path)).toEqual(["/api/v1/locations/l2/view"]);
    expect(button(SHOW_PICKUP)).toBeTruthy();
  });

  test("has no button for a place the server gives no ID for", async () => {
    await open({ ...RIDING, dropoffLocationId: null });
    expect(button(SHOW_PICKUP)).toBeTruthy();
    noButton(SHOW_DROPOFF);
  });

  test("goes when the server stops giving the ID, as it does once the ride is over", async () => {
    await reveal(drive("picked_up", ["completed"]));
    write = answer(drive("completed", [], { pickupLocationId: null, dropoffLocationId: null }));
    await press("Complete Ride");
    await day().findByText(t("statusCompleted"));
    addressGone();
    noButton(SHOW_PICKUP);
  });

  test("a refusal shows the server's words, and every tap has a new key", async () => {
    write = refused("not_allowed", "The Exact Address Isn't Available to You Yet");
    await open();
    await press(SHOW_PICKUP);
    expect(await day().findByText("The Exact Address Isn't Available to You Yet")).toBeTruthy();
    await press(SHOW_PICKUP);
    await waitFor(() => expect(sent).toHaveLength(2));
    expect(sent[0].key).not.toBe(sent[1].key);
  });

  test("looking doesn't use up the key of a step that failed", async () => {
    await open();
    const view = write;
    write = () => {
      throw new TypeError("Network request failed");
    };
    await press("On My Way");
    await day().findByText(t("youAreOffline"));
    write = view;
    await press(SHOW_PICKUP);
    await day().findByText(ADDRESS);
    await press("On My Way");
    expect(sent.map(({ path }) => path.split("/").at(-1))).toEqual(["status", "view", "status"]);
    expect(sent[2].key).toBe(sent[0].key);
  });

  describe("is dropped", () => {
    const switchCommunity = () => act(async () => mockPick("south"));

    const tapAgain = async () => {
      expect(sent).toHaveLength(1);
      await press(SHOW_PICKUP);
      expect(await day().findByText(ADDRESS)).toBeTruthy();
      expect(sent).toHaveLength(2);
      expect(sent[0].key).not.toBe(sent[1].key);
    };

    test("when another tab is opened", async () => {
      await reveal();
      await go("/pass");
      addressGone();
      await go("/rides/ride/r1");
      addressGone();
      await tapAgain();
    });

    test("when another screen covers it", async () => {
      await reveal();
      await act(async () => router.push("/rides/ask"));
      addressGone();
      await act(async () => router.back());
      addressGone();
      await tapAgain();
    });

    test.each(["inactive", "background"])("when the app becomes %s, with the lock off", async (state) => {
      await reveal();
      await appState(state);
      addressGone();
      await appState("active");
      addressGone();
      await tapAgain();
    });

    test("when the app locks", async () => {
      mockStore.set("bandwagon.faceIdLock", "on");
      await open();
      // The address itself doesn't hear about it, so it's the lock and not the background that's tested.
      await press(SHOW_PICKUP);
      await day().findByText(ADDRESS);
      await lockAndUnlock(beforeTheRide, async () => addressGone());
      await screen.findByTestId("ride-scroll");
      await day().findByRole("button", { name: SHOW_PICKUP });
      addressGone();
      await tapAgain();
    });

    test("when the community changes", async () => {
      // The same ride ID in both, so only the community differs.
      await reveal();
      await switchCommunity();
      await day().findByRole("button", { name: SHOW_PICKUP });
      addressGone();
      await tapAgain();
      expect(sent.map((call) => call.community)).toEqual(["north", "south"]);
    });

    test.each([
      ["another tab is opened", async () => void (await go("/pass"))],
      ["the app becomes inactive", async () => void (await appState("inactive"))],
      ["the community changes", switchCommunity],
    ])("when the answer comes after %s", async (_name, leave) => {
      await open();
      const finish = later();
      await press(SHOW_PICKUP);
      await leave();
      await finish(place(ADDRESS));
      addressGone();
      await appState("active");
      await go("/rides/ride/r1");
      await day().findByRole("button", { name: SHOW_PICKUP });
      addressGone();
      expect(sent).toHaveLength(1);
    });

    test("when the answer comes after a lock", async () => {
      mockStore.set("bandwagon.faceIdLock", "on");
      await open();
      const finish = later();
      await press(SHOW_PICKUP);
      await lockAndUnlock(beforeTheRide, async () => {
        await finish(place(ADDRESS));
        addressGone();
      });
      await day().findByRole("button", { name: SHOW_PICKUP });
      addressGone();
    });
  });
});

describe("maps", () => {
  test("the links carry the whole address, encoded", () => {
    const encoded = "12%20Test%20Way%2C%20Apt%20%234%2C%20Test%20Town";
    expect(appleMapsUrl(ADDRESS)).toBe(`https://maps.apple.com/?q=${encoded}`);
    expect(googleMapsUrl(ADDRESS)).toBe(`comgooglemaps://?q=${encoded}`);
    expect(appleMapsUrl("1 A & B?x=1")).toBe("https://maps.apple.com/?q=1%20A%20%26%20B%3Fx%3D1");
  });

  test("open only on a tap, and asking for Google Maps doesn't give it the address", async () => {
    const openUrl = jest.mocked(Linking.openURL);
    const can = jest.mocked(Linking.canOpenURL);
    await open();
    await press(SHOW_PICKUP);
    const google = await day().findByRole("button", { name: "Open in Google Maps" });
    expect(openUrl).not.toHaveBeenCalled();
    expect(can.mock.calls).toEqual([["comgooglemaps://"]]);
    await fireEvent.press(google);
    await press("Open in Apple Maps");
    expect(openUrl.mock.calls).toEqual([[googleMapsUrl(ADDRESS)], [appleMapsUrl(ADDRESS)]]);
  });

  test.each([
    ["isn't there", async () => false],
    ["can't be asked about", async () => Promise.reject(new Error("Not allowed"))],
  ])("Google Maps isn't offered when it %s", async (_name, can) => {
    jest.mocked(Linking.canOpenURL).mockImplementation(can);
    await open();
    await press(SHOW_PICKUP);
    await day().findByRole("button", { name: "Open in Apple Maps" });
    noButton("Open in Google Maps");
  });

  test("a map that can't be opened says so, and reports nothing, since iOS puts the address in the error", async () => {
    const alert = alerts();
    jest.mocked(Linking.openURL).mockImplementation(async (url) => Promise.reject(new Error(`Unable to open URL: ${url}`)));
    await open();
    await press(SHOW_PICKUP);
    await day().findByText(ADDRESS);
    await press("Open in Apple Maps");
    await waitFor(() => expect(alert).toHaveBeenCalledWith(t("somethingWentWrong")));
    await act(async () => {});
    expect(sent.map(({ path }) => path)).toEqual(["/api/v1/locations/l1/view"]);
  });
});

describe("changing seats", () => {
  const TEN = { ...CONFIRMED, seatsTotal: 10, remainingSeats: 7 };
  const save = () => button(t("saveSeats"));
  const count = (seats: string) => expect(day().getByTestId("seat-count")).toHaveTextContent(seats);
  const disabled = (one: { props: Record<string, any> }) => one.props.accessibilityState.disabled;

  test("starts from every seat in the car and sends the new number", async () => {
    await open(TEN);
    expect(day().getByText("Seats Still Open: 7")).toBeTruthy();
    count("10");
    expect(disabled(save())).toBe(true);
    await press(t("moreSeats"));
    count("11");
    expect(disabled(save())).toBe(false);
    write = answer({ ...TEN, seatsTotal: 11, remainingSeats: 8 });
    await fireEvent.press(save());
    expect(sent).toEqual([
      expect.objectContaining({ method: "PUT", path: "/api/v1/rides/r1/seats", body: { seats: 11 }, community: "north" }),
    ]);
    expect(await day().findByText("Seats Still Open: 8")).toBeTruthy();
    count("11");
    expect(disabled(save())).toBe(true);
  });

  test("can't be saved at the number it already is", async () => {
    await open(TEN);
    await press(t("moreSeats"));
    await press(t("fewerSeats"));
    expect(disabled(save())).toBe(true);
  });

  test("follows a new total once it's back where it started", async () => {
    await open(TEN);
    await press(t("moreSeats"));
    await press(t("fewerSeats"));
    now = overview({ rides: [{ ...TEN, seatsTotal: 6 }] });
    await act(async () => void (await refreshRides("north")));
    count("6");
    expect(disabled(save())).toBe(true);
  });

  test("stays from 1 to 12", async () => {
    await open({ ...TEN, seatsTotal: 2 });
    await press(t("fewerSeats"));
    count("1");
    expect(disabled(button(t("fewerSeats")))).toBe(true);
    for (let i = 0; i < 12; i++) await press(t("moreSeats"));
    count("12");
    expect(disabled(button(t("moreSeats")))).toBe(true);
  });

  test("shows the server's words when it's below what's taken", async () => {
    await open(TEN);
    write = refused("bad_request", "Those Seats Are Taken");
    await press(t("fewerSeats"));
    await fireEvent.press(save());
    expect(await day().findByText("Those Seats Are Taken")).toBeTruthy();
    expect(day().queryByText(t("confirmOnWebsite"))).toBeNull();
  });

  test.each([
    ["a rider", { ...RIDING, seatsTotal: 4 }],
    ["a driver who has left", { ...ON_THE_WAY, seatsTotal: 4 }],
    ["a ride with no total", CONFIRMED],
  ])("isn't there for %s", async (_name, one) => {
    await open(one);
    noButton(t("saveSeats"));
    noButton(t("moreSeats"));
    expect(day().queryByText(/Seats Still Open/)).toBeNull();
  });
});

describe("an action that finishes after the community changed moves nobody", () => {
  const ME: Part<"people"> = { id: "me", displayName: "Test Parent", isSelf: true, actingFor: false, mayDo: [] };
  const OFFER = { id: "f1", driverName: "Dana Driver", status: "offered" as const, seatsOffered: 2, proposedPickupAt: null };

  test.each([
    ["asking", "/rides/ask", "ask-scroll", t("askForRide")],
    ["offering", "/rides/offer/o1", "offer-scroll", t("offerRide")],
    ["accepting", "/rides/request/q1", "request-scroll", "Accept the Offer From Dana Driver"],
  ])("%s", async (_name, path, scroll, name) => {
    now = overview({
      people: [ME],
      requests: [request("q1", "open", { passengerPersonId: "me", offers: [OFFER] })],
      openRequests: [openRequest("o1")],
      driver: { ready: true, seatCapacity: 4 },
    });
    const app = await renderRouter("./src/app");
    await screen.findByTestId("home-scroll");
    await go(path);
    const finish = later();
    await fireEvent.press(await within(await screen.findByTestId(scroll)).findByRole("button", { name }));
    expect(sent).toHaveLength(1);
    await act(async () => mockPick("south"));
    await finish(ok(now));
    expect(app.getPathname()).toBe(path);
  });
});
