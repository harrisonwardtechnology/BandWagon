// The two-sided pickup check: who is offered it, the phrase both phones show, one
// confirm from each side, and that only the server's answer says a pickup is verified.
import { act, fireEvent, renderRouter, screen, waitFor, within } from "expo-router/testing-library";
import { router } from "expo-router";
import { AccessibilityInfo, AppState } from "react-native";

import type { PickupCheck, RideOverview, RidePassRidersResponse } from "../src/api/types";
import { t } from "../src/strings";
import { drive, overview, pickupCheck, ride, rider } from "../test-support/rides";
import { flat, nodes, type Node } from "../test-support/tree";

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
/** Drawn above every screen, so a test can change the community or sign out with the camera still on. */
let mockSession: { pickCommunity(id: string): void; signOut(): Promise<void> };
jest.mock("../src/components/PasskeyOffer", () => {
  const { useSession } = jest.requireActual("../src/session/SessionProvider");
  return {
    PasskeyOffer: () => {
      mockSession = useSession();
      return null;
    },
  };
});
const mockReport = jest.fn();
jest.mock("../src/reporting/report", () => ({ report: (...args: unknown[]) => mockReport(...args) }));

type Reply = { status: number; body: unknown };
type Listener = (state: string) => void;
type Ride = RideOverview["rides"][number];

const CHECK = "/api/v1/rides/r1/pickup-check";
const CONFIRM = `${CHECK}/confirm`;
const DASHBOARD = "/api/v1/dashboard";

let now: RideOverview;
let drives: RidePassRidersResponse["rides"];
/** What the server holds. The reads, a start and a confirm answer from it. */
let check: PickupCheck;
/** Set to answer a route some other way, by method and path. */
let answers: Record<string, (() => Reply | Promise<Reply>) | undefined>;
let sent: { call: string; community?: string; body?: string }[];
let listeners: Set<Listener>;
/** Everyone who heard about the app's state before the check opened. */
let beforeTheCheck: Listener[];
let logs: jest.SpyInstance[];

const ok = (body: unknown): Reply => ({ status: 200, body });
const problem = (status: number, code: string, message: string) => (): Reply => ({ status, body: { error: { code, message } } });
const gone = problem(404, "not_found", "We Can't Find That Ride");
const offline = (): Reply => {
  throw new TypeError("Network request failed");
};
const community = (id: string, displayName: string) => ({
  id,
  slug: id,
  displayName,
  primaryHostname: null,
  branding: { communityName: null, tagline: "", welcomeText: null, logoUrl: null, accentColor: "#5b1a8a" },
});
const faceId = () => jest.requireMock("expo-local-authentication").authenticateAsync as jest.Mock;
const mine = (status: Ride["status"] = "arrived", more: Partial<Ride> = {}) =>
  ride("Away Game", "2027-01-05T18:00:00.000Z", status, { id: "r1", role: "driver", pickupVerificationRequired: true, ...more });

beforeEach(() => {
  jest.restoreAllMocks();
  mockReport.mockClear();
  mockStore.clear();
  mockStore.set("bandwagon.sessionToken", "token-1");
  now = overview({ rides: [mine()] });
  drives = [];
  check = pickupCheck();
  answers = {};
  sent = [];
  listeners = new Set();
  jest.spyOn(AppState, "addEventListener").mockImplementation(((_type: string, listener: Listener) => {
    listeners.add(listener);
    return { remove: () => listeners.delete(listener) };
  }) as never);
  faceId().mockReset().mockResolvedValue({ success: true });
  logs = (["log", "info", "warn", "error", "debug"] as const).map((name) => jest.spyOn(console, name));
  global.fetch = jest.fn(async (url: string, init: { method: string; headers: Record<string, string>; body?: string }) => {
    const call = `${init.method} ${url.replace("https://bandwagon.club", "")}`;
    sent.push({ call, community: init.headers["x-bandwagon-organization"], body: init.body });
    const routes: Record<string, () => Reply> = {
      "GET /api/v1/session": () =>
        ok({
          person: { id: "me", displayName: "Test Person", type: "adult" },
          householdId: null,
          communities: [community("north", "North Band"), community("south", "South Team")],
        }),
      [`GET ${DASHBOARD}`]: () => ok({ dashboard: now }),
      "GET /api/v1/ride-passes/riders": () => ok({ rides: drives }),
      [`GET ${CHECK}`]: () => ok({ pickupCheck: check }),
      [`POST ${CHECK}`]: () => ok({ pickupCheck: check }),
      [`POST ${CONFIRM}`]: () => ok({ pickupCheck: check, dashboard: now }),
    };
    const reply = await (answers[call] ?? routes[call] ?? (() => ok({})))();
    return { ok: reply.status < 400, status: reply.status, headers: { get: () => null }, text: async () => JSON.stringify(reply.body) };
  }) as unknown as typeof fetch;
});

/** Holds a route's answer back. Call what it returns to let it through. */
function later(call: string) {
  let finish!: (reply: Reply) => void;
  answers[call] = () => new Promise((done) => (finish = done));
  return (reply: Reply) => {
    answers[call] = undefined;
    return act(async () => finish(reply));
  };
}

const go = (path: string) => act(async () => router.navigate(path as never));
const count = (call: string) => sent.filter((one) => one.call === call).length;
const reads = () => count(`GET ${CHECK}`);
const wait = (ms = 3000) => act(async () => void jest.advanceTimersByTime(ms));
const appState = (state: string, heard: Iterable<Listener> = listeners) =>
  act(async () => [...heard].forEach((listener) => listener(state)));
const day = () => within(screen.getByTestId("ride-scroll"));
const tab = () => within(screen.getByTestId("pass-scroll"));
const shown = () => within(screen.getByTestId("check-scroll"));
const press = (name: string) => fireEvent.press(shown().getByRole("button", { name }));
const noButtons = () => expect(shown().queryAllByRole("button")).toHaveLength(0);
const nowhere = (words: string | RegExp) => expect(screen.queryByText(words, { includeHiddenElements: true })).toBeNull();
const phraseGone = () => {
  nowhere(/Rocket/);
  expect(screen.queryByLabelText(/Rocket/, { includeHiddenElements: true })).toBeNull();
};
const pull = () => act(async () => screen.getByTestId("check-scroll").props.refreshControl.props.onRefresh());

async function openRide(...rides: Ride[]) {
  if (rides.length) now = overview({ rides });
  const app = await renderRouter("./src/app");
  await screen.findByTestId("home-scroll");
  await go("/rides");
  await go("/rides/ride/r1");
  await screen.findByTestId("ride-scroll");
  return app;
}

async function openTab() {
  const app = await renderRouter("./src/app");
  await screen.findByTestId("home-scroll");
  await go("/pass");
  await screen.findByTestId("pass-scroll");
  return app;
}

async function open() {
  const app = await openTab();
  beforeTheCheck = [...listeners];
  await go("/pass/check/r1");
  await screen.findByTestId("check-scroll");
  return app;
}

/** Away for a minute and back, which locks, then a Face ID that works. `heard` is who hears about it. */
async function lockAndUnlock(heard: Iterable<Listener>, whileLocked: () => Promise<unknown>) {
  const listening = [...heard];
  let clock = Date.now();
  const clockSpy = jest.spyOn(Date, "now").mockImplementation(() => clock);
  faceId().mockResolvedValueOnce({ success: false });
  await appState("background", listening);
  clock += 60_000;
  await appState("active", listening);
  await screen.findByRole("header", { name: t("locked") });
  await whileLocked();
  await fireEvent.press(within(screen.getByTestId("lock-screen")).getByRole("button", { name: t("tryAgain") }));
  await waitFor(() => expect(screen.queryByRole("header", { name: t("locked") })).toBeNull());
  clockSpy.mockRestore();
}

describe("Verify Pickup on a ride", () => {
  test.each([
    ["the driver, On My Way", mine("driver_en_route")],
    ["the driver, Arrived", mine("arrived")],
    ["the rider", mine("arrived", { role: "rider" })],
    ["a trusted adult, whose row doesn't say", mine("arrived", { role: "rider", pickupVerificationRequired: null })],
  ])("is offered to %s once the server answers, after one read that starts nothing", async (_name, one) => {
    const finish = later(`GET ${CHECK}`);
    const app = await openRide(one);
    expect(day().queryByRole("button", { name: "Verify Pickup" })).toBeNull();
    await finish(ok({ pickupCheck: pickupCheck(null) }));
    const button = day().getByRole("button", { name: "Verify Pickup" });
    await wait(10_000);
    expect(reads()).toBe(1);
    expect(count(`POST ${CHECK}`)).toBe(0);
    expect(sent.find(({ call }) => call === `GET ${CHECK}`)?.community).toBe("north");
    await fireEvent.press(button);
    expect(app.getPathname()).toBe("/pass/check/r1");
    // The router marks a move into another tab with a key of its own.
    const { __internal_expo_router_no_animation: _mark, ...params } = app.getSearchParams();
    expect(params).toEqual({ rideId: "r1" });
  });

  test("opens over the Pass tab's own list, so Back works there", async () => {
    const app = await openRide();
    await fireEvent.press(await day().findByRole("button", { name: "Verify Pickup" }));
    await screen.findByTestId("check-scroll");
    await act(async () => router.back());
    expect(app.getPathname()).toBe("/pass");
  });

  test.each([
    ["a pickup that isn't checked", mine("arrived", { pickupVerificationRequired: false })],
    ["a confirmed ride", mine("confirmed")],
    ["a ride already picked up", mine("picked_up")],
    ["a cancelled ride", mine("cancelled")],
  ])("isn't offered or asked about for %s", async (_name, one) => {
    await openRide(one);
    expect(day().queryByRole("button", { name: "Verify Pickup" })).toBeNull();
    expect(reads()).toBe(0);
  });

  test.each([
    ["finds no ride", gone],
    ["can't be reached", offline],
    ["is broken", problem(500, "server_problem", "Broke.")],
    ["answers something else", () => ok({})],
  ])("isn't there when the server %s, and nothing is said about it", async (_name, failure) => {
    answers[`GET ${CHECK}`] = failure;
    await openRide(mine("arrived", { role: "rider" }));
    expect(reads()).toBe(1);
    expect(day().queryByRole("button", { name: "Verify Pickup" })).toBeNull();
    expect(day().queryByRole("alert")).toBeNull();
    for (const words of ["We Can't Find That Ride", t("youAreOffline"), t("somethingWentWrong")]) nowhere(words);
    expect(mockReport).not.toHaveBeenCalled();
  });

  test.each([
    ["a trusted adult, whose row doesn't say", null],
    ["a row that says one is", true],
  ])("isn't offered to %s once the server says no check is required", async (_name, pickupVerificationRequired) => {
    check = pickupCheck(null, { required: false, mode: "optional" });
    await openRide(mine("arrived", { role: "rider", pickupVerificationRequired }));
    expect(reads()).toBe(1);
    expect(day().queryByRole("button", { name: "Verify Pickup" })).toBeNull();
  });

  test.each([
    ["a pull", () => act(async () => screen.getByTestId("ride-scroll").props.refreshControl.props.onRefresh())],
    ["coming back to the app", async () => void (await appState("background"), await appState("active"))],
    ["coming back to the ride", async () => void (await go("/alerts"), await go("/rides/ride/r1"))],
  ])("is asked about again on %s after no answer, but not after a no", async (_name, again) => {
    answers[`GET ${CHECK}`] = offline;
    await openRide();
    expect(reads()).toBe(1);
    answers[`GET ${CHECK}`] = gone;
    await again();
    expect(reads()).toBe(2);
    await again();
    expect(reads()).toBe(2);
    expect(day().queryByRole("button", { name: "Verify Pickup" })).toBeNull();
  });

  test("shows after a pull once the server can be reached", async () => {
    answers[`GET ${CHECK}`] = offline;
    await openRide();
    answers = {};
    await act(async () => screen.getByTestId("ride-scroll").props.refreshControl.props.onRefresh());
    expect(day().getByRole("button", { name: "Verify Pickup" })).toBeTruthy();
  });

  test("is asked about again when the ride's status changes, and goes with a no", async () => {
    await openRide(mine("driver_en_route"));
    await day().findByRole("button", { name: "Verify Pickup" });
    now = overview({ rides: [mine("arrived")] });
    answers[`GET ${CHECK}`] = gone;
    await act(async () => screen.getByTestId("ride-scroll").props.refreshControl.props.onRefresh());
    expect(reads()).toBe(2);
    expect(day().queryByRole("button", { name: "Verify Pickup" })).toBeNull();
  });

  test("takes the place of the way to the website", async () => {
    now = overview({ rides: [mine("arrived", { nextStatuses: ["picked_up"] })] });
    answers["POST /api/v1/rides/r1/status"] = problem(403, "not_allowed", "This Pickup Needs to Be Checked First");
    await openRide();
    await day().findByRole("button", { name: "Verify Pickup" });
    await fireEvent.press(day().getByRole("button", { name: t("stepPickedUp") }));
    expect(await day().findByText("This Pickup Needs to Be Checked First")).toBeTruthy();
    expect(day().queryByRole("button", { name: t("openRidesOnWebsite") })).toBeNull();
    expect(day().getByRole("button", { name: "Verify Pickup" })).toBeTruthy();
  });
});

describe("Verify Pickup on Your Riders", () => {
  const listed = (status: "confirmed" | "driver_en_route" | "arrived" = "arrived") =>
    drive([rider("Sam Sample"), rider("Pat Sample", { needsPass: true }), rider("Lee Sample", { needsPass: true }), rider("Kim Sample", { needsPass: true, checkedInAt: "2026-01-05T18:00:00.000Z" })], { rideId: "r1", status });
  const offered = () => tab().queryAllByRole("button", { name: /^Verify Pickup/ }).map((one) => one.props.accessibilityLabel);

  test("is there only beside the rider the check covers, with one read for the ride", async () => {
    drives = [listed()];
    const app = await openTab();
    await tab().findByRole("button", { name: "Verify Pickup for Pat Sample" });
    expect(offered()).toEqual(["Verify Pickup for Pat Sample"]);
    // Lee needs a pass too, and only their own will do.
    expect(tab().getAllByText("Ride Pass Needed")).toHaveLength(2);
    expect(tab().getAllByRole("button", { name: /^Check Off/ })).toHaveLength(1);
    expect(reads()).toBe(1);
    await fireEvent.press(tab().getByRole("button", { name: "Verify Pickup for Pat Sample" }));
    expect(app.getPathname()).toBe("/pass/check/r1");
    expect(app.getSearchParams()).toEqual({ rideId: "r1" });
  });

  test("isn't there when the server finds no check for this person", async () => {
    drives = [listed()];
    answers[`GET ${CHECK}`] = gone;
    await openTab();
    await tab().findByText("Pat Sample");
    expect(offered()).toEqual([]);
    nowhere("We Can't Find That Ride");
  });

  test.each([
    ["is for a rider who's already in", { riderPersonId: "Kim-Sample" }],
    ["is for a rider who needs no pass", { riderPersonId: "Sam-Sample" }],
    ["isn't required", { required: false }],
  ])("isn't there when the check %s", async (_name, whole) => {
    drives = [listed()];
    check = pickupCheck(null, whole);
    await openTab();
    await tab().findByText("Pat Sample");
    expect(reads()).toBe(1);
    expect(offered()).toEqual([]);
  });

  test.each([
    ["a pull", () => act(async () => screen.getByTestId("pass-scroll").props.refreshControl.props.onRefresh())],
    ["coming back to the app", async () => void (await appState("inactive"), await appState("active"))],
    ["coming back to the tab", async () => void (await go("/alerts"), await go("/pass"))],
  ])("is asked about again on %s after no answer, but not after a no", async (_name, again) => {
    drives = [listed()];
    answers[`GET ${CHECK}`] = offline;
    await openTab();
    await tab().findByText("Pat Sample");
    expect(reads()).toBe(1);
    answers[`GET ${CHECK}`] = gone;
    await again();
    await tab().findByText("Pat Sample");
    expect(reads()).toBe(2);
    await again();
    await tab().findByText("Pat Sample");
    expect(reads()).toBe(2);
    expect(offered()).toEqual([]);
  });

  test("shows on coming back once the server can be reached", async () => {
    drives = [listed()];
    answers[`GET ${CHECK}`] = offline;
    await openTab();
    await tab().findByText("Pat Sample");
    answers = {};
    await appState("inactive");
    await appState("active");
    expect(await tab().findByRole("button", { name: "Verify Pickup for Pat Sample" })).toBeTruthy();
  });

  test.each([
    ["before On My Way", () => listed("confirmed")],
    ["when nobody needs a pass", () => drive([rider("Sam Sample")], { rideId: "r1" })],
  ])("isn't asked about %s", async (_name, one) => {
    drives = [one()];
    await openTab();
    await tab().findByText("Sam Sample");
    expect(offered()).toEqual([]);
    expect(reads()).toBe(0);
  });
});

describe("the check", () => {
  test("opens with a read alone, and starts one only on a tap", async () => {
    check = pickupCheck(null);
    await open();
    await shown().findByRole("button", { name: "Start Pickup Check" });
    phraseGone();
    await wait();
    expect(count(`POST ${CHECK}`)).toBe(0);
    check = pickupCheck();
    await press("Start Pickup Check");
    expect(shown().getByLabelText("Blue Rocket")).toBeTruthy();
    expect(sent.filter(({ call }) => call === `POST ${CHECK}`)).toEqual([{ call: `POST ${CHECK}`, community: "north", body: undefined }]);
  });

  test("a double tap on Start Pickup Check starts one", async () => {
    check = pickupCheck(null);
    await open();
    const start = await shown().findByRole("button", { name: "Start Pickup Check" });
    const finish = later(`POST ${CHECK}`);
    await act(async () => {
      start.props.onClick?.();
      start.props.onClick?.();
    });
    await press("Start Pickup Check");
    expect(count(`POST ${CHECK}`)).toBe(1);
    await finish(ok({ pickupCheck: pickupCheck() }));
    expect(shown().getByLabelText("Blue Rocket")).toBeTruthy();
  });

  test("one the other phone started shows up by itself", async () => {
    check = pickupCheck(null);
    await open();
    await shown().findByRole("button", { name: "Start Pickup Check" });
    check = pickupCheck();
    await wait();
    expect(shown().getByLabelText("Blue Rocket")).toBeTruthy();
    expect(count(`POST ${CHECK}`)).toBe(0);
  });

  test("shows the color, word and icon large, with a spoken label", async () => {
    const announce = jest.mocked(AccessibilityInfo.announceForAccessibility).mockClear();
    await open();
    const card = await shown().findByLabelText("Blue Rocket");
    expect(card.props.accessible).toBe(true);
    expect(flat(card.props.style).backgroundColor).toBe("#dbeafe");
    expect(Number(flat(shown().getByText("Blue Rocket").props.style).fontSize)).toBeGreaterThanOrEqual(40);
    expect(Number(flat(shown().getByText("🚀").props.style).fontSize)).toBeGreaterThanOrEqual(64);
    expect(announce.mock.calls).toEqual([["Blue Rocket"]]);
  });

  test.each([
    ["Yellow", "#fef3c7"],
    ["Pink", "#fce7f3"],
    ["Green", "#dcfce7"],
    ["Orange", "#ffedd5"],
    ["Purple", "#f3e8ff"],
    ["Teal", "#e5e7eb"],
  ])("draws %s in the website's color for it, and one it doesn't know in none of them", async (color, background) => {
    check = pickupCheck({ color });
    await open();
    expect(flat((await shown().findByLabelText(`${color} Rocket`)).props.style).backgroundColor).toBe(background);
  });

  test.each([
    ["driver", "driver_confirmed", "Waiting for the Rider"],
    ["rider", "passenger_confirmed", "Waiting for the Driver"],
  ] as const)("the %s confirms once, however often they tap, then waits with the phrase still up", async (myRole, status, words) => {
    check = pickupCheck({ myRole });
    await open();
    const yes = await shown().findByRole("button", { name: "Yes, It Matches" });
    const finish = later(`POST ${CONFIRM}`);
    await act(async () => {
      yes.props.onClick?.();
      yes.props.onClick?.();
    });
    await press("Yes, It Matches");
    expect(sent.filter(({ call }) => call === `POST ${CONFIRM}`)).toEqual([
      { call: `POST ${CONFIRM}`, community: "north", body: JSON.stringify({ checkId: "c1" }) },
    ]);
    check = pickupCheck({ myRole, status, iConfirmed: true });
    await finish(ok({ pickupCheck: check, dashboard: now }));
    expect(shown().getByText(words)).toBeTruthy();
    expect(shown().getByLabelText("Blue Rocket")).toBeTruthy();
    noButtons();
    nowhere("Pickup Verified");
  });

  test("the other side's confirm alone isn't enough, and this side can still say yes", async () => {
    check = pickupCheck({ status: "passenger_confirmed", theyConfirmed: true });
    await open();
    expect(await shown().findByRole("button", { name: "Yes, It Matches" })).toBeTruthy();
    nowhere("Pickup Verified");
    nowhere(/^Waiting for the/);
  });

  test("both sides' marks without the server's verified isn't Pickup Verified", async () => {
    check = pickupCheck({ status: "driver_confirmed", iConfirmed: true, theyConfirmed: true });
    await open();
    await shown().findByLabelText("Blue Rocket");
    nowhere("Pickup Verified");
  });

  test("the last confirm shows Pickup Verified, says so, and every screen has the new overview", async () => {
    const announce = jest.mocked(AccessibilityInfo.announceForAccessibility);
    check = pickupCheck({ status: "passenger_confirmed", theyConfirmed: true });
    await openRide();
    await fireEvent.press(await day().findByRole("button", { name: "Verify Pickup" }));
    await shown().findByRole("button", { name: "Yes, It Matches" });
    const dashboards = count(`GET ${DASHBOARD}`);
    check = pickupCheck({ status: "verified", iConfirmed: true, theyConfirmed: true });
    now = overview({ rides: [mine("picked_up")] });
    announce.mockClear();
    await press("Yes, It Matches");
    expect(shown().getByRole("header", { name: "Pickup Verified" })).toBeTruthy();
    expect(announce.mock.calls).toEqual([["Pickup Verified"]]);
    expect(shown().queryByRole("button", { name: "Yes, It Matches" })).toBeNull();
    const before = reads();
    await wait();
    await wait();
    expect(reads()).toBe(before);
    await go("/rides/ride/r1");
    expect(day().getByText(t("statusPickedUp"))).toBeTruthy();
    expect(count(`GET ${DASHBOARD}`)).toBe(dashboards);
  });

  test("the other side confirming last turns this screen too, and the overview is read again", async () => {
    check = pickupCheck({ status: "driver_confirmed", iConfirmed: true });
    await open();
    await shown().findByText("Waiting for the Rider");
    const before = count(`GET ${DASHBOARD}`);
    check = pickupCheck({ status: "verified", iConfirmed: true, theyConfirmed: true });
    await wait();
    expect(shown().getByRole("header", { name: "Pickup Verified" })).toBeTruthy();
    expect(count(`GET ${DASHBOARD}`)).toBe(before + 1);
    await wait();
    expect(reads()).toBe(2);
  });

  test("a confirm on one that's already verified shows Pickup Verified", async () => {
    await open();
    await shown().findByRole("button", { name: "Yes, It Matches" });
    check = pickupCheck({ status: "verified", iConfirmed: true, theyConfirmed: true });
    await press("Yes, It Matches");
    expect(shown().getByRole("header", { name: "Pickup Verified" })).toBeTruthy();
  });

  test("one that ran out has no phrase, stops the reads and offers Start Again", async () => {
    await open();
    await shown().findByLabelText("Blue Rocket");
    check = pickupCheck({ status: "expired" });
    await wait();
    phraseGone();
    expect(shown().queryByRole("button", { name: "Yes, It Matches" })).toBeNull();
    await wait();
    await wait();
    expect(reads()).toBe(2);
    expect(count(`POST ${CHECK}`)).toBe(0);
    check = pickupCheck({ id: "c2", color: "Green", word: "Kite" });
    await press("Start Again");
    expect(shown().getByLabelText("Green Kite")).toBeTruthy();
    await wait();
    expect(reads()).toBe(3);
  });

  test.each([
    ["a refused start", null, `POST ${CHECK}`, "Start Pickup Check"],
    ["a refused confirm", {}, `POST ${CONFIRM}`, "Yes, It Matches"],
  ] as const)("%s shows the server's words, and can be tried again", async (_name, held, call, name) => {
    check = pickupCheck(held);
    answers[call] = problem(403, "not_allowed", "Not Right Now");
    await open();
    await shown().findByRole("button", { name });
    await press(name);
    expect(shown().getByText("Not Right Now")).toBeTruthy();
    answers = {};
    check = pickupCheck({ iConfirmed: name === "Yes, It Matches" });
    await press(name);
    nowhere("Not Right Now");
    expect(count(call)).toBe(2);
  });

  test("a refusal goes once the check has moved on", async () => {
    answers[`POST ${CONFIRM}`] = problem(403, "not_allowed", "There Is No Pickup Check to Confirm. Start One First.");
    await open();
    await shown().findByRole("button", { name: "Yes, It Matches" });
    await press("Yes, It Matches");
    await wait();
    expect(shown().getByText(/There Is No Pickup Check/)).toBeTruthy();
    check = pickupCheck({ status: "expired" });
    await wait();
    nowhere(/There Is No Pickup Check/);
    expect(shown().getByRole("button", { name: "Start Again" })).toBeTruthy();
  });

  test.each([
    ["offline", offline, () => t("youAreOffline")],
    ["not answering", problem(503, "unavailable", "Not open."), () => t("notAvailable")],
    ["broken", problem(500, "server_problem", "Broke."), () => t("somethingWentWrong")],
    ["slowing the app down", problem(429, "too_many_requests", "Wait a moment."), () => "Wait a moment."],
  ])("a confirm with the server %s says so while reads fail too, isn't a yes, and can be sent again", async (_name, failure, words) => {
    await open();
    await shown().findByRole("button", { name: "Yes, It Matches" });
    answers[`POST ${CONFIRM}`] = answers[`GET ${CHECK}`] = failure;
    await press("Yes, It Matches");
    expect(shown().getByText(words())).toBeTruthy();
    nowhere(/^Waiting for the/);
    await press("Yes, It Matches");
    expect(count(`POST ${CONFIRM}`)).toBe(2);
  });

  test.each([
    ["read", `GET ${CHECK}`, null],
    ["confirm", `POST ${CONFIRM}`, "Yes, It Matches"],
  ])("a ride the server no longer finds on a %s takes the phrase away, with its words, and stops", async (_name, call, name) => {
    await open();
    await shown().findByLabelText("Blue Rocket");
    answers[call] = answers[`GET ${CHECK}`] = gone;
    if (name) await press(name);
    else await wait();
    expect(shown().getByText("We Can't Find That Ride")).toBeTruthy();
    phraseGone();
    const before = reads();
    await wait();
    expect(reads()).toBe(before);
  });

  test("one that changed holds Yes, It Matches for a second, so a tap meant for the last phrase sends nothing", async () => {
    await open();
    await shown().findByRole("button", { name: "Yes, It Matches" });
    check = pickupCheck({ id: "c2", color: "Green", word: "Kite" });
    await wait();
    expect(shown().getByLabelText("Green Kite")).toBeTruthy();
    const yes = () => shown().getByRole("button", { name: "Yes, It Matches" });
    expect(yes()).toBeDisabled();
    await press("Yes, It Matches");
    await wait(999);
    await press("Yes, It Matches");
    expect(count(`POST ${CONFIRM}`)).toBe(0);
    await wait(1);
    expect(yes()).toBeEnabled();
    await press("Yes, It Matches");
    expect(sent.filter(({ call }) => call === `POST ${CONFIRM}`).map(({ body }) => body)).toEqual([JSON.stringify({ checkId: "c2" })]);
  });

  test.each([
    ["one that has changed", problem(400, "bad_request", "This Pickup Check Has Changed."), () => "This Pickup Check Has Changed."],
    ["a refusal", problem(403, "not_allowed", "Not Right Now"), () => "Not Right Now"],
    ["a ride it can't find", gone, () => "We Can't Find That Ride"],
  ])("a confirm that ends with %s reads the check once at once, and shows it under the words", async (_name, failure, words) => {
    await open();
    await shown().findByRole("button", { name: "Yes, It Matches" });
    answers[`POST ${CONFIRM}`] = failure;
    check = pickupCheck({ id: "c2", color: "Green", word: "Kite" });
    await press("Yes, It Matches");
    expect(reads()).toBe(2);
    expect(shown().getByText(words())).toBeTruthy();
    expect(shown().getByLabelText("Green Kite")).toBeTruthy();
    phraseGone();
    await wait();
    expect(reads()).toBe(3);
    expect(shown().getByText(words())).toBeTruthy();
  });

  const lost = [
    ["offline", offline],
    ["not answering", problem(503, "unavailable", "Not open.")],
    ["broken", problem(500, "server_problem", "Broke.")],
  ] as const;
  const UNHEARD = "Your Confirm Did Not Go Through. Try Again.";
  const noProblemLine = () => {
    for (const words of [UNHEARD, t("youAreOffline"), t("notAvailable"), t("somethingWentWrong"), "Not Right Now"]) nowhere(words);
  };

  test.each(lost)("a confirm whose answer was lost, %s, says it didn't go through once a read shows this side hasn't confirmed", async (_name, failure) => {
    await open();
    await shown().findByRole("button", { name: "Yes, It Matches" });
    answers[`POST ${CONFIRM}`] = answers[`GET ${CHECK}`] = failure;
    await press("Yes, It Matches");
    nowhere(UNHEARD);
    answers[`GET ${CHECK}`] = undefined;
    await wait();
    expect(shown().getByText(UNHEARD)).toBeTruthy();
    for (const words of [t("youAreOffline"), t("notAvailable"), t("somethingWentWrong")]) nowhere(words);
    // It's still true once the other side has confirmed.
    check = pickupCheck({ status: "passenger_confirmed", theyConfirmed: true });
    await wait();
    expect(shown().getByText(UNHEARD)).toBeTruthy();
    // Gone with the next tap, before that one is answered.
    const finish = later(`POST ${CONFIRM}`);
    await press("Yes, It Matches");
    nowhere(UNHEARD);
    check = pickupCheck({ status: "verified", iConfirmed: true, theyConfirmed: true });
    await finish(ok({ pickupCheck: check, dashboard: now }));
    expect(shown().getByRole("header", { name: "Pickup Verified" })).toBeTruthy();
    noProblemLine();
  });

  test.each([
    ["this side shows as confirmed", { status: "driver_confirmed", iConfirmed: true }],
    ["the pickup is verified", { status: "verified", iConfirmed: true, theyConfirmed: true }],
    ["the check runs out", { status: "expired" }],
    ["a new check has come", { id: "c2", color: "Green", word: "Kite" }],
  ] as const)("and those words go when %s", async (_name, next) => {
    await open();
    await shown().findByRole("button", { name: "Yes, It Matches" });
    answers[`POST ${CONFIRM}`] = offline;
    await press("Yes, It Matches");
    expect(shown().getByText(UNHEARD)).toBeTruthy();
    check = pickupCheck(next);
    await wait();
    noProblemLine();
  });

  test("a start with no answer stops saying so once a read is answered", async () => {
    check = pickupCheck(null);
    await open();
    await shown().findByRole("button", { name: "Start Pickup Check" });
    answers[`POST ${CHECK}`] = offline;
    await press("Start Pickup Check");
    expect(shown().getByText(t("youAreOffline"))).toBeTruthy();
    await wait();
    noProblemLine();
    expect(shown().getByRole("button", { name: "Start Pickup Check" })).toBeEnabled();
  });

  test.each(lost)("a confirm whose answer was lost, %s, says nothing once a new check has come", async (_name, failure) => {
    await open();
    await shown().findByRole("button", { name: "Yes, It Matches" });
    answers[`POST ${CONFIRM}`] = failure;
    check = pickupCheck({ id: "c2", color: "Green", word: "Kite" });
    await press("Yes, It Matches");
    expect(reads()).toBe(2);
    expect(shown().getByLabelText("Green Kite")).toBeTruthy();
    phraseGone();
    noProblemLine();
  });

  test.each([...lost, ["refused", problem(403, "not_allowed", "Not Right Now")] as const])(
    "a confirm that counted has no words above it, though its answer was %s",
    async (_name, failure) => {
      await open();
      await shown().findByRole("button", { name: "Yes, It Matches" });
      answers[`POST ${CONFIRM}`] = failure;
      check = pickupCheck({ status: "driver_confirmed", iConfirmed: true });
      await press("Yes, It Matches");
      expect(shown().getByText("Waiting for the Rider")).toBeTruthy();
      noProblemLine();
    },
  );

  test.each([...lost, ["refused", problem(403, "not_allowed", "Not Right Now")] as const])(
    "nothing is above Pickup Verified when the last confirm's answer was %s",
    async (_name, failure) => {
      check = pickupCheck({ status: "passenger_confirmed", theyConfirmed: true });
      await open();
      await shown().findByRole("button", { name: "Yes, It Matches" });
      answers[`POST ${CONFIRM}`] = failure;
      check = pickupCheck({ status: "verified", iConfirmed: true, theyConfirmed: true });
      await press("Yes, It Matches");
      expect(shown().getByRole("header", { name: "Pickup Verified" })).toBeTruthy();
      noProblemLine();
    },
  );

  test("nothing is above Pickup Verified after a pull with no answer", async () => {
    check = pickupCheck({ status: "verified", iConfirmed: true, theyConfirmed: true });
    await open();
    await shown().findByRole("header", { name: "Pickup Verified" });
    answers[`GET ${CHECK}`] = offline;
    await pull();
    expect(shown().getByRole("header", { name: "Pickup Verified" })).toBeTruthy();
    noProblemLine();
  });

  test("a read with no pickup check in its answer is BandWagon not answering, and Try Again reads it", async () => {
    answers[`GET ${CHECK}`] = () => ok({});
    await open();
    expect(await shown().findByRole("header", { name: t("notAvailable") })).toBeTruthy();
    answers = {};
    await press(t("tryAgain"));
    expect(await shown().findByLabelText("Blue Rocket")).toBeTruthy();
  });

  test.each([
    ["start", null, `POST ${CHECK}`, "Start Pickup Check", "BandWagon Isn't Answering Right Now"],
    ["confirm", {}, `POST ${CONFIRM}`, "Yes, It Matches", UNHEARD],
  ] as const)("a %s with no pickup check in its answer counts as no answer, and can be tried again", async (_name, held, call, name, words) => {
    check = pickupCheck(held);
    answers[call] = () => ok({});
    await open();
    await shown().findByRole("button", { name });
    await press(name);
    expect(shown().getByText(words)).toBeTruthy();
    expect(shown().getByRole("button", { name })).toBeEnabled();
    nowhere("Pickup Verified");
  });

  test("tells the driver, and nobody else, that a verified check covers one rider", async () => {
    const LINE = "This check covers one rider. Any other rider still needs their own Ride Pass or Check Off.";
    check = pickupCheck({ status: "verified" });
    await open();
    expect(await shown().findByText(LINE)).toBeTruthy();
    check = pickupCheck({ status: "verified", myRole: "rider" });
    await pull();
    expect(shown().getByRole("header", { name: "Pickup Verified" })).toBeTruthy();
    nowhere(LINE);
  });

  test("that's verified has one button, back to that ride", async () => {
    check = pickupCheck({ status: "verified" });
    const app = await open();
    await shown().findByRole("header", { name: "Pickup Verified" });
    expect(shown().getAllByRole("button")).toHaveLength(1);
    await press("Back to the Ride");
    expect(app.getPathname()).toBe("/rides/ride/r1");
    const { __internal_expo_router_no_animation: _mark, ...params } = app.getSearchParams();
    expect(params).toEqual({ id: "r1" });
    expect(await day().findByRole("header", { name: "Away Game" })).toBeTruthy();
  });

  test.each([
    ["none started", null],
    ["one that ran out", { status: "expired" }],
  ] as const)("with %s where none is required says so, with nothing to start", async (_name, held) => {
    check = pickupCheck(held, { required: false });
    await open();
    expect(await shown().findByText("This Ride Does Not Need a Pickup Check")).toBeTruthy();
    noButtons();
  });

  test("that can't be read offline says so, and Try Again reads it", async () => {
    answers[`GET ${CHECK}`] = offline;
    await open();
    expect(await shown().findByRole("header", { name: t("youAreOffline") })).toBeTruthy();
    answers = {};
    await press(t("tryAgain"));
    expect(await shown().findByLabelText("Blue Rocket")).toBeTruthy();
  });
});

describe("reading again", () => {
  test("happens every 3 seconds, never with two out at once", async () => {
    await open();
    await shown().findByLabelText("Blue Rocket");
    await wait(2999);
    expect(reads()).toBe(1);
    const finish = later(`GET ${CHECK}`);
    await wait(1);
    expect(reads()).toBe(2);
    await wait();
    await wait();
    expect(reads()).toBe(2);
    await finish(ok({ pickupCheck: check }));
    await wait();
    expect(reads()).toBe(3);
  });

  test("offline keeps the phrase up, says so and goes on", async () => {
    await open();
    await shown().findByLabelText("Blue Rocket");
    answers[`GET ${CHECK}`] = offline;
    await wait();
    expect(shown().getByText(t("youAreOffline"))).toBeTruthy();
    expect(shown().getByLabelText("Blue Rocket")).toBeTruthy();
    answers = {};
    await wait();
    nowhere(t("youAreOffline"));
  });

  test("waits while a confirm is out, and an older read can't undo it", async () => {
    await open();
    await shown().findByLabelText("Blue Rocket");
    const finishRead = later(`GET ${CHECK}`);
    await wait();
    const finishConfirm = later(`POST ${CONFIRM}`);
    await press("Yes, It Matches");
    await wait();
    await pull();
    expect(reads()).toBe(2);
    await finishConfirm(ok({ pickupCheck: pickupCheck({ status: "driver_confirmed", iConfirmed: true }), dashboard: now }));
    await finishRead(ok({ pickupCheck: pickupCheck() }));
    expect(shown().getByText("Waiting for the Rider")).toBeTruthy();
    check = pickupCheck({ status: "driver_confirmed", iConfirmed: true });
    await wait();
    expect(reads()).toBe(3);
  });
});

describe("the phrase is gone, and the reads stop,", () => {
  const nothingMore = async () => {
    const before = reads();
    await wait();
    await wait();
    expect(reads()).toBe(before);
  };

  test.each([
    ["the app becomes inactive", () => appState("inactive")],
    ["the app goes to the background", () => appState("background")],
    ["another tab is opened", () => go("/alerts")],
    ["the person goes back", () => act(async () => router.back())],
    ["the person signs out", () => act(async () => mockSession.signOut())],
  ])("once %s", async (_name, leave) => {
    await open();
    await shown().findByLabelText("Blue Rocket");
    await leave();
    phraseGone();
    await nothingMore();
  });

  test.each(["inactive", "background"])("and one first drawn with the app %s waits for it to come back", async (state) => {
    await openTab();
    const { value: _value, ...current } = Object.getOwnPropertyDescriptor(AppState, "currentState")!;
    const before = AppState.currentState;
    Object.defineProperty(AppState, "currentState", { ...current, value: state });
    try {
      await go("/pass/check/r1");
      await screen.findByTestId("check-scroll");
      await wait();
      expect(reads()).toBe(0);
      phraseGone();
      await appState("active");
      expect(await shown().findByLabelText("Blue Rocket")).toBeTruthy();
      expect(reads()).toBe(1);
    } finally {
      Object.defineProperty(AppState, "currentState", { ...current, value: before });
    }
  });

  test("and it's read again on coming back", async () => {
    await open();
    await shown().findByLabelText("Blue Rocket");
    await appState("inactive");
    await appState("active");
    expect(await shown().findByLabelText("Blue Rocket")).toBeTruthy();
    expect(reads()).toBe(2);
  });

  test.each(["inactive", "background"])("and with the app %s it's kept for coming back offline, where it can't be read", async (state) => {
    await open();
    await shown().findByLabelText("Blue Rocket");
    answers[`GET ${CHECK}`] = offline;
    await appState(state);
    phraseGone();
    await nothingMore();
    await appState("active");
    expect(shown().getByLabelText("Blue Rocket")).toBeTruthy();
    expect(shown().getByText(t("youAreOffline"))).toBeTruthy();
    expect(shown().queryByRole("button", { name: t("tryAgain") })).toBeNull();
    answers = {};
    check = pickupCheck({ id: "c2", color: "Green", word: "Kite" });
    await wait();
    expect(shown().getByLabelText("Green Kite")).toBeTruthy();
    phraseGone();
  });

  test("and leaving the screen while the app is away, or a lock on coming back, keeps none", async () => {
    mockStore.set("bandwagon.faceIdLock", "on");
    await open();
    await shown().findByLabelText("Blue Rocket");
    answers[`GET ${CHECK}`] = offline;
    await lockAndUnlock(listeners, async () => phraseGone());
    expect(await shown().findByRole("header", { name: t("youAreOffline") })).toBeTruthy();
    phraseGone();
    answers = {};
    await press(t("tryAgain"));
    await shown().findByLabelText("Blue Rocket");
    answers[`GET ${CHECK}`] = offline;
    await appState("inactive");
    await go("/alerts");
    await appState("active");
    await go("/pass/check/r1");
    expect(await shown().findByRole("header", { name: t("youAreOffline") })).toBeTruthy();
    phraseGone();
  });

  test("when the app locks, even with an answer still to come", async () => {
    mockStore.set("bandwagon.faceIdLock", "on");
    await open();
    await shown().findByLabelText("Blue Rocket");
    const finish = later(`GET ${CHECK}`);
    await wait();
    // The check itself doesn't hear about it, so it's the lock and not the background that's tested.
    await lockAndUnlock(beforeTheCheck, async () => {
      await finish(ok({ pickupCheck: check }));
      phraseGone();
      await nothingMore();
    });
    expect(await shown().findByLabelText("Blue Rocket")).toBeTruthy();
  });

  test("when the community changes, and the new one is asked", async () => {
    await open();
    await shown().findByLabelText("Blue Rocket");
    answers[`GET ${CHECK}`] = gone;
    await act(async () => mockSession.pickCommunity("south"));
    expect(await shown().findByText("We Can't Find That Ride")).toBeTruthy();
    phraseGone();
    expect(sent.filter(({ call }) => call === `GET ${CHECK}`).at(-1)?.community).toBe("south");
    await nothingMore();
  });

  test.each([
    ["another tab is opened", () => go("/alerts")],
    ["the app becomes inactive", () => appState("inactive")],
    ["the community changes", () => act(async () => mockSession.pickCommunity("south"))],
    ["the person signs out", () => act(async () => mockSession.signOut())],
  ])("and a confirm answered after %s shows nothing", async (_name, leave) => {
    await open();
    await shown().findByRole("button", { name: "Yes, It Matches" });
    const finish = later(`POST ${CONFIRM}`);
    await press("Yes, It Matches");
    answers[`GET ${CHECK}`] = gone;
    await leave();
    await finish(ok({ pickupCheck: pickupCheck({ status: "verified", iConfirmed: true, theyConfirmed: true }), dashboard: overview({ rides: [mine("picked_up", { eventTitle: "Late Answer" })] }) }));
    nowhere("Pickup Verified");
    nowhere("Late Answer");
    phraseGone();
  });

  test("and leaving with a confirm out reads the overview again once it verified the pickup", async () => {
    await open();
    await shown().findByRole("button", { name: "Yes, It Matches" });
    const finish = later(`POST ${CONFIRM}`);
    await press("Yes, It Matches");
    await go("/alerts");
    const before = count(`GET ${DASHBOARD}`);
    await finish(ok({ pickupCheck: pickupCheck({ status: "verified", iConfirmed: true, theyConfirmed: true }), dashboard: now }));
    expect(count(`GET ${DASHBOARD}`)).toBe(before + 1);
  });
});

test("the phrase reaches no report, console, storage, route or request", async () => {
  const app = await open();
  await shown().findByLabelText("Blue Rocket");
  answers[`POST ${CONFIRM}`] = problem(500, "server_problem", "Broke on Blue Rocket");
  await press("Yes, It Matches");
  expect(shown().getByText("Your Confirm Did Not Go Through. Try Again.")).toBeTruthy();
  const secure = jest.requireMock("expo-secure-store") as { setItemAsync: jest.Mock };
  const everywhere = JSON.stringify([
    logs.map((log) => log.mock.calls.map((call) => call.map(String))),
    secure.setItemAsync.mock.calls,
    [...mockStore],
    app.getPathname(),
    app.getSearchParams(),
    sent,
  ]);
  expect(everywhere).not.toMatch(/Rocket|Blue/);
  expect(mockReport).not.toHaveBeenCalled();
  expect(nodes(screen.container as unknown as Node).some(({ props }) => /Rocket/.test(String(props.testID)))).toBe(false);
});
