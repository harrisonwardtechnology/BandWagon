// The rider's side of the Pass tab. A code and its picture are only in memory while
// the pass is in front, and the screen turns once the server says the rider is in.
import { act, fireEvent, renderRouter, screen, waitFor, within } from "expo-router/testing-library";
import { router } from "expo-router";
import { AccessibilityInfo, AppState } from "react-native";

import type { RideOverview, RidePassesResponse } from "../src/api/types";
import { passRides } from "../src/pass/rides";
import { rideDay, rideDayAndTime, rideTime } from "../src/rides/format";
import { t } from "../src/strings";
import { overview, pass, passesStatus, ride, ridePasses, usedPass } from "../test-support/rides";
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
/** Drawn above every screen, so a test can change the community or sign out with the pass still in front. */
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

const PASSES = "/api/v1/rides/r1/passes";
const STATUS = `${PASSES}/status`;
const SAM = "Ride Pass for Sam Sample";
const PAT = "Ride Pass for Pat Sample";

let now: RideOverview;
/** What is true on the server. Both pass routes answer from it. */
let passes: RidePassesResponse;
/** Set to answer a route some other way. */
let answers: Record<string, (() => Reply | Promise<Reply>) | undefined>;
let sent: { path: string; method: string; community?: string }[];
let listeners: Set<Listener>;
/** Everyone who heard about the app's state before the pass opened: the session, the store and the cover. */
let beforeThePass: Listener[];
let logs: jest.SpyInstance[];

const ok = (body: unknown): Reply => ({ status: 200, body });
const refused = (code: string, message: string) => (): Reply => ({ status: 403, body: { error: { code, message } } });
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
let communities: ReturnType<typeof community>[];

const faceId = () => jest.requireMock("expo-local-authentication").authenticateAsync as jest.Mock;

beforeEach(() => {
  jest.restoreAllMocks();
  mockReport.mockClear();
  mockStore.clear();
  mockStore.set("bandwagon.sessionToken", "token-1");
  communities = [community("north", "North Band"), community("south", "South Team")];
  now = overview({ rides: [ride("Away Game", "2027-01-05T18:00:00.000Z", "driver_en_route", { id: "r1", passengerNames: ["Sam Sample"] })] });
  passes = ridePasses([pass("Sam Sample")]);
  answers = {};
  sent = [];
  listeners = new Set();
  jest.spyOn(AppState, "addEventListener").mockImplementation(((_type: string, listener: Listener) => {
    listeners.add(listener);
    return { remove: () => listeners.delete(listener) };
  }) as never);
  faceId().mockReset().mockResolvedValue({ success: true });
  logs = (["log", "info", "warn", "error", "debug"] as const).map((name) => jest.spyOn(console, name));
  global.fetch = jest.fn(async (url: string, init: { method: string; headers: Record<string, string> }) => {
    const path = url.replace("https://bandwagon.club", "");
    sent.push({ path, method: init.method, community: init.headers["x-bandwagon-organization"] });
    const routes: Record<string, () => Reply | Promise<Reply>> = {
      "/api/v1/session": () =>
        ok({ person: { id: "me", displayName: "Test Parent", type: "adult" }, householdId: null, communities }),
      "/api/v1/dashboard": () => ok({ dashboard: now }),
      "/api/v1/ride-passes/riders": () => ok({ rides: [] }),
      [PASSES]: () => ok(passes),
      [STATUS]: () => ok(passesStatus(passes)),
    };
    const reply = await (answers[path] ?? routes[path] ?? (() => ok({})))();
    return { ok: reply.status < 400, status: reply.status, headers: { get: () => null }, text: async () => JSON.stringify(reply.body) };
  }) as unknown as typeof fetch;
});

/** Holds a route's answer back. Call what it returns to let it through. */
function later(path: string) {
  let finish!: (reply: Reply) => void;
  answers[path] = () => new Promise((done) => (finish = done));
  return (reply: Reply) => {
    answers[path] = undefined;
    return act(async () => finish(reply));
  };
}

const go = (path: string) => act(async () => router.navigate(path as never));
const shown = () => within(screen.getByTestId("pass-show-scroll"));
const picture = (label = SAM) => shown().findByLabelText(label);
const reads = (path: string) => sent.filter((call) => call.path === path).length;
const wait = (ms = 5000) => act(async () => void jest.advanceTimersByTime(ms));
const appState = (state: string, to: Iterable<Listener> = listeners) =>
  act(async () => [...to].forEach((listener) => listener(state)));
const pull = () => act(async () => screen.getByTestId("pass-show-scroll").props.refreshControl.props.onRefresh());

/** Nothing anywhere in the tree, hidden screens included, holds a code or its picture. */
const passGone = (what = /picture-|code-|#p=/) => {
  const props = nodes(screen.container as unknown as Node).map((node) => ({ ...node.props, children: null, refreshControl: null }));
  const seen = new WeakSet<object>();
  const text = JSON.stringify(props, (_key, value) => {
    if (typeof value !== "object" || value === null) return value;
    if (seen.has(value)) return undefined;
    seen.add(value);
    return value;
  });
  expect(text).not.toMatch(what);
  expect(screen.queryByLabelText(SAM, { includeHiddenElements: true })).toBeNull();
};

async function tab() {
  const app = await renderRouter("./src/app");
  await screen.findByTestId("home-scroll");
  await go("/pass");
  await screen.findByTestId("pass-scroll");
  return app;
}

async function open() {
  const app = await tab();
  beforeThePass = [...listeners];
  await go("/pass/show/r1");
  await screen.findByTestId("pass-show-scroll");
  return app;
}

/** Away for a minute and back, which locks, then a Face ID that works. `heard` is who hears about it. */
async function lockAndUnlock(heard: Iterable<Listener>, whileLocked: () => Promise<unknown>) {
  const to = [...heard];
  let clock = Date.now();
  const clockSpy = jest.spyOn(Date, "now").mockImplementation(() => clock);
  faceId().mockResolvedValueOnce({ success: false });
  await appState("background", to);
  clock += 60_000;
  await appState("active", to);
  await screen.findByRole("header", { name: t("locked") });
  await whileLocked();
  await fireEvent.press(within(screen.getByTestId("lock-screen")).getByRole("button", { name: t("tryAgain") }));
  await waitFor(() => expect(screen.queryByRole("header", { name: t("locked") })).toBeNull());
  clockSpy.mockRestore();
}

describe("the rides to show a pass for", () => {
  test("are the ones the person's riders are on that aren't over, the soonest first", () => {
    const rides = [
      ride("no time", null),
      ride("later", "2027-01-07T18:00:00.000Z"),
      ride("all day", null, "confirmed", { eventStartsAt: "2027-01-06T00:00:00.000Z", eventAllDay: true }),
      ride("sooner", "2027-01-05T18:00:00.000Z", "arrived"),
      ride("no time either", null),
      ride("driving", "2027-01-04T18:00:00.000Z", "confirmed", { role: "driver" }),
      ...(["completed", "cancelled", "no_show"] as const).map((status) => ride(status, "2027-01-04T18:00:00.000Z", status)),
    ];
    const before = rides.map(({ id }) => id);
    expect(passRides(rides).map(({ id }) => id)).toEqual(["sooner", "all day", "later", "no time", "no time either"]);
    expect(rides.map(({ id }) => id)).toEqual(before);
  });

  test("are listed, and a tap opens one with only its ID in the route", async () => {
    now = overview({ rides: [...now.rides, ride("My Drive", "2027-01-05T18:00:00.000Z", "confirmed", { role: "driver" })] });
    const app = await tab();
    expect(await screen.findByRole("header", { name: t("passesTitle") })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /My Drive/ })).toBeNull();
    expect(reads(PASSES)).toBe(0);
    await fireEvent.press(await screen.findByRole("button", { name: /^Away Game.*On the Way.*Sam Sample/ }));
    expect(app.getPathname()).toBe("/pass/show/r1");
    expect(app.getSearchParams()).toEqual({ rideId: "r1" });
  });

  test("say so plainly when there are none", async () => {
    now = overview();
    await tab();
    expect(await screen.findByText(t("noPasses"))).toBeTruthy();
  });

  test("say so when they can't be read, and Try Again reads them", async () => {
    answers["/api/v1/dashboard"] = offline;
    await tab();
    const list = () => within(screen.getByTestId("pass-scroll"));
    expect(await list().findByRole("header", { name: t("youAreOffline") })).toBeTruthy();
    answers = {};
    await fireEvent.press(list().getByRole("button", { name: t("tryAgain") }));
    expect(await list().findByRole("button", { name: /^Away Game/ })).toBeTruthy();
  });

  test("ask someone with no community to join one", async () => {
    communities = [];
    await renderRouter("./src/app");
    await screen.findByRole("header", { name: t("noCommunities") });
    await go("/pass");
    expect(within(screen.getByTestId("pass-scroll")).getByRole("header", { name: t("noCommunities") })).toBeTruthy();
  });
});

describe("a pass", () => {
  test("shows the rider's name and picture, and the ride", async () => {
    await open();
    const image = await picture();
    expect(image.props.accessibilityRole).toBe("image");
    expect(image.props.source).toMatchObject({ uri: "data:image/png;base64,picture-Sam-Sample" });
    expect(shown().queryByRole("button", { name: /^Show / })).toBeNull();
    for (const name of ["Sam Sample", "Away Game"]) expect(shown().getByRole("header", { name })).toBeTruthy();
    for (const line of [rideDayAndTime("2026-01-05T18:00:00.000Z"), "Driver: Dana Driver", "Car: Blue Test Van", t("passHow")]) {
      expect(shown().getByText(line)).toBeTruthy();
    }
    // The code itself is never words on the screen.
    expect(shown().queryByText(/code-|#p=/)).toBeNull();
    expect(sent.filter(({ path }) => path === PASSES)).toEqual([{ path: PASSES, method: "GET", community: "north" }]);
  });

  test("is a square of a fixed size on white, and iOS is told not to keep the picture", async () => {
    await open();
    const image = await picture();
    const { width, height } = flat(image.props.style);
    expect(typeof width).toBe("number");
    expect(height).toBe(width);
    expect(image.props.source).toMatchObject({ cache: "reload" });
    const card = nodes(screen.container as unknown as Node).find((node) => node.props.testID === "pass-card");
    expect(flat(card?.props.style).backgroundColor).toBe("#ffffff");
  });

  test("for an all-day event with no time shows the day and no clock time", async () => {
    passes = ridePasses([pass("Sam Sample")], { pickupAt: null, eventStartsAt: "2027-01-06T00:00:00.000Z", eventAllDay: true });
    await open();
    await picture();
    expect(shown().getByText(rideDay(new Date(2027, 0, 6).toISOString()))).toBeTruthy();
    expect(shown().queryByText(/\d:\d\d/)).toBeNull();
  });

  test("before On My Way says it will work once the driver is on the way", async () => {
    passes = ridePasses([pass("Sam Sample")], { status: "confirmed" });
    await open();
    expect(await shown().findByText(t("passNotYet"))).toBeTruthy();
    expect(shown().queryByText(t("passHow"))).toBeNull();
  });

  describe("that turns on later", () => {
    const EARLY = /Turns On/;
    const opening = (opensAt: string | null, status?: "confirmed") => {
      passes = ridePasses([pass("Sam Sample")], { opensAt, ...(status && { status }) });
    };

    // Noon, so a few seconds later is still today.
    const noon = new Date(2027, 0, 5, 12).getTime();

    test("says when in place of how to scan it, and the line goes once the time comes", async () => {
      jest.setSystemTime(noon);
      await tab();
      const at = new Date(Date.now() + 7000).toISOString();
      opening(at);
      await go("/pass/show/r1");
      expect(await picture()).toBeTruthy();
      // The time alone, since it's today.
      expect(shown().getByText(`Your Pass Turns On at ${rideTime(at)}.`)).toBeTruthy();
      expect(shown().queryByText(t("passHow"))).toBeNull();
      await wait();
      expect(shown().getByText(EARLY)).toBeTruthy();
      await wait();
      expect(shown().queryByText(EARLY)).toBeNull();
      expect(shown().getByText(t("passHow"))).toBeTruthy();
      expect(reads(PASSES)).toBe(1);
    });

    test.each([
      ["a moment before it", -1, EARLY],
      ["right at it", 0, t("passHow")],
    ])("%s", async (_name, fromOpening, words) => {
      const at = Date.now() + 60_000;
      opening(new Date(at).toISOString());
      await tab();
      jest.spyOn(Date, "now").mockReturnValue(at + fromOpening);
      await go("/pass/show/r1");
      expect(await shown().findByText(words)).toBeTruthy();
    });

    test("on another day says the day too", async () => {
      jest.setSystemTime(noon);
      const at = new Date(noon + 86_400_000).toISOString();
      opening(at);
      await open();
      expect(await shown().findByText(`Your Pass Turns On at ${rideDayAndTime(at)}.`)).toBeTruthy();
    });

    test("isn't said for a ride with no time", async () => {
      opening(null);
      await open();
      expect(await shown().findByText(t("passHow"))).toBeTruthy();
      expect(shown().queryByText(EARLY)).toBeNull();
    });

    test("offline still says so, and never that a driver can scan it", async () => {
      opening(new Date(Date.now() + 3_600_000).toISOString());
      await open();
      await picture();
      answers[STATUS] = offline;
      await wait();
      expect(shown().getByText(EARLY)).toBeTruthy();
      expect(shown().getByText(/won't turn/)).toBeTruthy();
      expect(shown().queryByText(/can still scan/)).toBeNull();
    });
  });

  test("of a ride that's over says so, has no picture and isn't watched", async () => {
    passes = ridePasses([pass("Sam Sample", { code: null, qr: null })], { status: "completed" });
    await open();
    expect(await shown().findByText(t("passRideOver"))).toBeTruthy();
    passGone();
    await wait();
    expect(reads(STATUS)).toBe(0);
  });

  describe("with two riders on the ride", () => {
    const open2 = async () => {
      passes = ridePasses([pass("Sam Sample"), pass("Pat Sample")]);
      await open();
      await picture();
    };
    const drawnPictures = () =>
      nodes(screen.container as unknown as Node).flatMap(({ props }) => (props.source as { uri?: string } | undefined)?.uri ?? []);
    const show = (name: string) => fireEvent.press(shown().getByRole("button", { name: `Show ${name}'s Pass` }));

    test("draws one picture, the first rider's, with a button for the other", async () => {
      await open2();
      expect(drawnPictures()).toEqual(["data:image/png;base64,picture-Sam-Sample"]);
      for (const name of ["Sam Sample", "Pat Sample"]) expect(shown().getByRole("header", { name })).toBeTruthy();
      expect(shown().getAllByRole("button").map(({ props }) => props.accessibilityLabel)).toEqual(["Show Pat Sample's Pass"]);
    });

    test("shows the other one on a tap, takes the first out of the tree and asks the server nothing", async () => {
      await open2();
      await show("Pat Sample");
      expect(await picture(PAT)).toBeTruthy();
      expect(drawnPictures()).toEqual(["data:image/png;base64,picture-Pat-Sample"]);
      passGone(/Sam-Sample|#p=/);
      expect(shown().queryByRole("button", { name: "Show Pat Sample's Pass" })).toBeNull();
      await show("Sam Sample");
      expect(drawnPictures()).toEqual(["data:image/png;base64,picture-Sam-Sample"]);
      expect(reads(PASSES)).toBe(1);
    });

    test("opens the next rider's once the open one is checked in, and has no picture once all are", async () => {
      await open2();
      passes = ridePasses([usedPass("Sam Sample"), pass("Pat Sample")]);
      await wait();
      expect(shown().getByText("You're Checked In")).toBeTruthy();
      expect(drawnPictures()).toEqual(["data:image/png;base64,picture-Pat-Sample"]);
      expect(shown().queryByRole("button", { name: /^Show / })).toBeNull();
      passes = ridePasses([usedPass("Sam Sample"), usedPass("Pat Sample")]);
      await wait();
      passGone();
      expect(shown().getAllByText("You're Checked In")).toHaveLength(2);
      expect(shown().queryByRole("button", { name: /^Show / })).toBeNull();
    });

    test("goes back to the first when the second was opened and checked in", async () => {
      await open2();
      await show("Pat Sample");
      passes = ridePasses([pass("Sam Sample"), usedPass("Pat Sample")]);
      await wait();
      expect(drawnPictures()).toEqual(["data:image/png;base64,picture-Sam-Sample"]);
    });

    test("keeps the open one open when the other is checked in", async () => {
      await open2();
      await show("Pat Sample");
      passes = ridePasses([usedPass("Sam Sample"), pass("Pat Sample")]);
      await wait();
      expect(drawnPictures()).toEqual(["data:image/png;base64,picture-Pat-Sample"]);
    });

    test("draws neither while the app is away, and the same one on coming back", async () => {
      await open2();
      await show("Pat Sample");
      await appState("inactive");
      passGone();
      await appState("active");
      expect(drawnPictures()).toEqual(["data:image/png;base64,picture-Pat-Sample"]);
    });
  });

  test("where the community has passes off says so, and isn't watched", async () => {
    passes = ridePasses([]);
    await open();
    expect(await shown().findByText(t("passesOff"))).toBeTruthy();
    await wait();
    expect(reads(STATUS)).toBe(0);
  });

  test.each([
    ["not_allowed", "Ride Passes Are Off in This Community"],
    ["not_found", "We Can't Find That Ride"],
  ])("the server refuses with %s shows its words", async (code, message) => {
    answers[PASSES] = refused(code, message);
    await open();
    expect(await shown().findByText(message)).toBeTruthy();
    await wait();
    expect(reads(STATUS)).toBe(0);
  });

  test("that can't be read offline says so, and Try Again reads it", async () => {
    answers[PASSES] = offline;
    await open();
    expect(await shown().findByRole("header", { name: t("youAreOffline") })).toBeTruthy();
    answers = {};
    await fireEvent.press(shown().getByRole("button", { name: t("tryAgain") }));
    expect(await picture()).toBeTruthy();
  });
});

describe("watching for the check-in", () => {
  test("asks for the status every 5 seconds and for the pass only once", async () => {
    await open();
    await picture();
    await wait(4999);
    expect(reads(STATUS)).toBe(0);
    await wait(1);
    expect(reads(STATUS)).toBe(1);
    await wait();
    await wait();
    expect(reads(STATUS)).toBe(3);
    expect(reads(PASSES)).toBe(1);
    expect(sent.at(-1)).toEqual({ path: STATUS, method: "GET", community: "north" });
  });

  test("turns to You're Checked In, says so out loud, drops the code and stops", async () => {
    const announce = jest.mocked(AccessibilityInfo.announceForAccessibility).mockClear();
    await open();
    await picture();
    passes = ridePasses([usedPass("Sam Sample")]);
    await wait();
    expect(await shown().findByText("You're Checked In")).toBeTruthy();
    passGone();
    expect(announce.mock.calls).toEqual([["Sam Sample. You're Checked In"]]);
    await wait();
    await wait();
    expect(reads(STATUS)).toBe(1);
    expect(reads(PASSES)).toBe(1);
  });

  test("goes on until every rider is in, and drops each one's code as they are", async () => {
    passes = ridePasses([pass("Sam Sample"), pass("Pat Sample")]);
    await open();
    await picture();
    passes = ridePasses([usedPass("Sam Sample"), pass("Pat Sample")]);
    await wait();
    expect(shown().queryByLabelText(SAM)).toBeNull();
    expect(await picture("Ride Pass for Pat Sample")).toBeTruthy();
    passes = ridePasses([usedPass("Sam Sample"), usedPass("Pat Sample")]);
    await wait();
    expect(shown().getAllByText("You're Checked In")).toHaveLength(2);
    await wait();
    expect(reads(STATUS)).toBe(2);
  });

  test("reads the pass again once when the ride's status changes", async () => {
    passes = ridePasses([pass("Sam Sample", { code: null, qr: null })], { status: "confirmed" });
    await open();
    await shown().findByText(t("passNotYet"));
    passes = ridePasses([pass("Sam Sample")]);
    await wait();
    expect(await picture()).toBeTruthy();
    expect(shown().getByText(t("passHow"))).toBeTruthy();
    await wait();
    await wait();
    expect(reads(PASSES)).toBe(2);
  });

  test("reads it only once for a change, even when that read fails", async () => {
    passes = ridePasses([pass("Sam Sample")], { status: "confirmed" });
    await open();
    await picture();
    passes = ridePasses([pass("Sam Sample")]);
    answers[PASSES] = offline;
    await wait();
    // The pass still scans with this phone offline, so it stays up.
    expect(shown().getByText(t("youAreOffline"))).toBeTruthy();
    expect(await picture()).toBeTruthy();
    await wait();
    await wait();
    expect(shown().queryByText(t("youAreOffline"))).toBeNull();
    expect(reads(PASSES)).toBe(2);
  });

  test("drops the code when the ride is over, with nothing more to ask", async () => {
    await open();
    await picture();
    passes = ridePasses([pass("Sam Sample", { code: null, qr: null })], { status: "cancelled" });
    answers[PASSES] = offline;
    await wait();
    expect(shown().getByText(t("passRideOver"))).toBeTruthy();
    expect(shown().queryByText(t("youAreOffline"))).toBeNull();
    passGone();
    await wait();
    expect(reads(STATUS)).toBe(1);
    expect(reads(PASSES)).toBe(1);
  });

  test("offline keeps the pass up, says so, and goes on asking", async () => {
    await open();
    await picture();
    answers[STATUS] = offline;
    await wait();
    expect(shown().getByText(t("youAreOffline"))).toBeTruthy();
    expect(shown().getByText("Your driver can still scan this pass.")).toBeTruthy();
    expect(shown().getByText("This screen won't turn to You're Checked In until you're back online.")).toBeTruthy();
    expect(shown().queryByText(t("passHow"))).toBeNull();
    expect(await picture()).toBeTruthy();
    answers = {};
    await wait();
    expect(shown().getByText(t("passHow"))).toBeTruthy();
    expect(shown().queryByText(/won't turn/)).toBeNull();
    passes = ridePasses([usedPass("Sam Sample")]);
    await wait();
    expect(shown().getByText("You're Checked In")).toBeTruthy();
    expect(shown().queryByText(t("youAreOffline"))).toBeNull();
  });

  test("a server that isn't answering keeps the pass up too, and says this screen won't turn", async () => {
    await open();
    await picture();
    answers[STATUS] = () => ({ status: 503, body: { error: { code: "unavailable", message: "Not open." } } });
    await wait();
    for (const words of [t("notAvailable"), "Your driver can still scan this pass.", "This screen won't turn to You're Checked In until BandWagon answers again."]) {
      expect(shown().getByText(words)).toBeTruthy();
    }
    expect(shown().queryByText(t("passHow"))).toBeNull();
    expect(await picture()).toBeTruthy();
  });

  test("offline before On My Way keeps its words and says this screen won't turn", async () => {
    passes = ridePasses([pass("Sam Sample")], { status: "confirmed" });
    await open();
    await picture();
    answers[STATUS] = offline;
    await wait();
    expect(shown().getByText(t("passNotYet"))).toBeTruthy();
    expect(shown().getByText(/won't turn/)).toBeTruthy();
    expect(shown().queryByText(/can still scan/)).toBeNull();
  });

  test.each([
    ["offline", offline],
    ["not answering", refused("unavailable", "Not open.")],
  ])("the last check-in also moves the ride on, and nothing more is asked with the server %s", async (_name, failure) => {
    await open();
    await picture();
    // The status answer carries both, as the server sends them.
    passes = ridePasses([usedPass("Sam Sample")], { status: "picked_up" });
    answers[PASSES] = failure;
    await wait();
    expect(shown().getByText("You're Checked In")).toBeTruthy();
    expect(shown().getByText(t("statusPickedUp"))).toBeTruthy();
    expect(shown().queryByText(t("youAreOffline"))).toBeNull();
    expect(shown().queryByText(t("notAvailable"))).toBeNull();
    expect(reads(PASSES)).toBe(1);
    await wait();
    expect(reads(STATUS)).toBe(1);
  });

  test("a pull that fails shows no error once everyone is checked in", async () => {
    passes = ridePasses([usedPass("Sam Sample")], { status: "picked_up" });
    await open();
    await shown().findByText("You're Checked In");
    answers[PASSES] = offline;
    await pull();
    expect(reads(PASSES)).toBe(2);
    expect(shown().getByText("You're Checked In")).toBeTruthy();
    expect(shown().queryByText(t("youAreOffline"))).toBeNull();
    expect(shown().queryByText(/won't turn/)).toBeNull();
  });

  test("a ride the server no longer finds takes the pass away, with its words, and stops", async () => {
    await open();
    await picture();
    answers[STATUS] = refused("not_found", "We Can't Find That Ride");
    await wait();
    expect(shown().getByText("We Can't Find That Ride")).toBeTruthy();
    passGone();
    await wait();
    expect(reads(STATUS)).toBe(1);
  });

  test("drops the pass of a rider the status no longer names", async () => {
    passes = ridePasses([pass("Sam Sample"), pass("Pat Sample")]);
    await open();
    await picture();
    passes = ridePasses([pass("Pat Sample")]);
    await wait();
    expect(shown().queryByText("Sam Sample")).toBeNull();
    expect(await picture(PAT)).toBeTruthy();
  });

  describe("a status answer that leaves out a rider", () => {
    const namesNobody = () => ok({ ...passesStatus(passes), passes: [] });

    test("reads the passes again once, and what that says is shown and still watched", async () => {
      await open();
      await picture();
      answers[STATUS] = namesNobody;
      const finish = later(PASSES);
      await wait();
      // Nothing says passes are off until the passes themselves have been read.
      expect(shown().queryByText(t("passesOff"))).toBeNull();
      passGone();
      await finish(ok(passes));
      expect(await picture()).toBeTruthy();
      await wait();
      await wait();
      expect(reads(PASSES)).toBe(2);
      expect(await picture()).toBeTruthy();
      answers = {};
      passes = ridePasses([usedPass("Sam Sample")]);
      await wait();
      expect(shown().getByText("You're Checked In")).toBeTruthy();
    });

    test("says passes are off when the read has none", async () => {
      await open();
      await picture();
      passes = ridePasses([]);
      await wait();
      expect(shown().getByText(t("passesOff"))).toBeTruthy();
      expect(reads(PASSES)).toBe(2);
    });

    test("with that read failing says why, and Try Again reads it", async () => {
      await open();
      await picture();
      answers[STATUS] = namesNobody;
      answers[PASSES] = offline;
      await wait();
      expect(shown().queryByText(t("passesOff"))).toBeNull();
      expect(shown().getByRole("header", { name: t("youAreOffline") })).toBeTruthy();
      answers = {};
      await fireEvent.press(shown().getByRole("button", { name: t("tryAgain") }));
      expect(await picture()).toBeTruthy();
    });

    test("still loses the code once the ride is over", async () => {
      await open();
      await picture();
      answers[STATUS] = namesNobody;
      await wait();
      await picture();
      passes = ridePasses([pass("Sam Sample")], { status: "cancelled" });
      await wait();
      expect(shown().getByText(t("passRideOver"))).toBeTruthy();
      passGone();
      expect(reads(PASSES)).toBe(2);
    });

    test("beside one who is in reads them again too", async () => {
      passes = ridePasses([pass("Sam Sample"), usedPass("Pat Sample")]);
      await open();
      await picture();
      answers[STATUS] = () => ok(passesStatus(ridePasses([usedPass("Pat Sample")])));
      await wait();
      expect(reads(PASSES)).toBe(2);
      expect(await picture()).toBeTruthy();
    });
  });

  test.each([
    ["no ride", () => ({ passes: [] })],
    ["no passes", () => ({ ride: passes.ride })],
    ["passes that aren't a list", () => ({ ride: passes.ride, passes: {} })],
    ["nothing", () => null],
  ])("an answer with %s counts as no answer", async (_name, body) => {
    answers[PASSES] = () => ok(body());
    await open();
    expect(await shown().findByRole("header", { name: t("notAvailable") })).toBeTruthy();
    answers = {};
    await fireEvent.press(shown().getByRole("button", { name: t("tryAgain") }));
    await picture();
    answers[STATUS] = () => ok(body());
    await wait();
    expect(shown().getByText(t("notAvailable"))).toBeTruthy();
    expect(await picture()).toBeTruthy();
    expect(reads(PASSES)).toBe(2);
  });

  test("never has two requests out at once", async () => {
    await open();
    await picture();
    const finish = later(STATUS);
    await wait();
    await wait();
    expect(reads(STATUS)).toBe(1);
    await finish(ok(passesStatus(passes)));
    await wait();
    expect(reads(STATUS)).toBe(2);
  });

  test("a pull reads the pass again, and an older status answer changes nothing", async () => {
    await open();
    await picture();
    const finish = later(STATUS);
    await wait();
    await pull();
    expect(reads(PASSES)).toBe(2);
    await finish(ok(passesStatus(ridePasses([usedPass("Sam Sample")]))));
    expect(shown().queryByText("You're Checked In")).toBeNull();
    expect(await picture()).toBeTruthy();
    expect(screen.getByTestId("pass-show-scroll").props.refreshControl.props.refreshing).toBe(false);
  });
});

const nothingMore = async () => {
  const before = sent.filter(({ path }) => path.startsWith(PASSES)).length;
  await wait();
  await wait();
  expect(sent.filter(({ path }) => path.startsWith(PASSES))).toHaveLength(before);
};

describe("an interruption", () => {
  // The library's own made-up AppState has a function here, so jest can't replace it.
  const current = Object.getOwnPropertyDescriptor(AppState, "currentState")!;
  afterEach(() => void Object.defineProperty(AppState, "currentState", current));
  const notAnswering = refused("unavailable", "Not open.");

  test.each(["inactive", "background"])("with the app %s draws no code or picture and asks nothing, then the pass is back at once and read once", async (state) => {
    await open();
    await picture();
    await appState(state);
    expect(screen.getByTestId("privacy-cover")).toBeTruthy();
    passGone();
    await nothingMore();
    const finish = later(PASSES);
    await appState("active");
    // Before the read is answered.
    expect(shown().getByLabelText(SAM)).toBeTruthy();
    expect(reads(PASSES)).toBe(2);
    passes = ridePasses([pass("Sam Sample", { qr: "data:image/png;base64,picture-new" })]);
    await finish(ok(passes));
    expect((await picture()).props.source).toMatchObject({ uri: "data:image/png;base64,picture-new" });
    await wait();
    expect(reads(STATUS)).toBe(1);
    expect(reads(PASSES)).toBe(2);
  });

  test.each([
    ["inactive", "offline", offline, "youAreOffline"],
    ["background", "offline", offline, "youAreOffline"],
    ["inactive", "not answering", notAnswering, "notAvailable"],
  ] as const)("with the app %s keeps the same pass up on coming back %s, says so and goes on asking", async (state, _name, failure, words) => {
    await open();
    await picture();
    answers[PASSES] = answers[STATUS] = failure;
    await appState(state);
    passGone();
    await appState("active");
    expect((await picture()).props.source).toMatchObject({ uri: "data:image/png;base64,picture-Sam-Sample" });
    expect(shown().getByText(t(words))).toBeTruthy();
    expect(shown().getByText("Your driver can still scan this pass.")).toBeTruthy();
    expect(shown().queryByRole("button", { name: t("tryAgain") })).toBeNull();
    await appState(state);
    passGone();
    await appState("active");
    expect(await picture()).toBeTruthy();
    answers = {};
    passes = ridePasses([usedPass("Sam Sample")]);
    await wait();
    expect(shown().getByText("You're Checked In")).toBeTruthy();
    passGone();
  });

  test("ends with the server's words and no pass when it refuses the read on coming back", async () => {
    await open();
    await picture();
    await appState("inactive");
    answers[PASSES] = refused("not_found", "We Can't Find That Ride");
    await appState("active");
    expect(shown().getByText("We Can't Find That Ride")).toBeTruthy();
    passGone();
    await nothingMore();
  });

  test("long enough to lock drops the pass, and only a new read after the unlock brings it back", async () => {
    mockStore.set("bandwagon.faceIdLock", "on");
    await open();
    await picture();
    answers[PASSES] = offline;
    await lockAndUnlock(listeners, async () => {
      passGone();
      await nothingMore();
    });
    expect(await shown().findByRole("header", { name: t("youAreOffline") })).toBeTruthy();
    passGone();
    answers = {};
    await fireEvent.press(shown().getByRole("button", { name: t("tryAgain") }));
    expect(await picture()).toBeTruthy();
  });

  test("with a sign-out in it leaves no pass", async () => {
    await open();
    await picture();
    await appState("background");
    await act(async () => mockSession.signOut());
    passGone();
    await appState("active");
    await screen.findByRole("button", { name: t("passkeyButton") });
    passGone();
    await nothingMore();
  });

  test("with a change of community in it leaves no pass, and the new one is asked only on coming back", async () => {
    await open();
    await picture();
    await appState("background");
    Object.defineProperty(AppState, "currentState", { ...current, value: "background" });
    await act(async () => mockSession.pickCommunity("south"));
    passGone();
    expect(reads(PASSES)).toBe(1);
    answers[PASSES] = refused("not_found", "We Can't Find That Ride");
    await appState("active");
    expect(shown().getByText("We Can't Find That Ride")).toBeTruthy();
    passGone();
    expect(sent.filter(({ path }) => path === PASSES).map((call) => call.community)).toEqual(["north", "south"]);
  });

  test("in which the screen is left leaves no pass", async () => {
    await open();
    await picture();
    await appState("background");
    await go("/alerts");
    await appState("active");
    passGone();
    await nothingMore();
    answers[PASSES] = offline;
    await go("/pass/show/r1");
    expect(await shown().findByRole("header", { name: t("youAreOffline") })).toBeTruthy();
    passGone();
  });
});

describe("the code and picture are gone, and the watching stops,", () => {
  test("when another tab is opened, and it's read again on coming back", async () => {
    await open();
    await picture();
    await go("/alerts");
    passGone();
    await nothingMore();
    await go("/pass/show/r1");
    expect(await picture()).toBeTruthy();
    expect(reads(PASSES)).toBe(2);
  });

  test("when the person goes back to the list", async () => {
    await open();
    await picture();
    await act(async () => router.back());
    passGone();
    await nothingMore();
  });

  test("when the app locks", async () => {
    mockStore.set("bandwagon.faceIdLock", "on");
    await open();
    await picture();
    // The pass itself doesn't hear about it, so it's the lock and not the background that's tested.
    await lockAndUnlock(beforeThePass, async () => {
      passGone();
      await nothingMore();
    });
    expect(await picture()).toBeTruthy();
    expect(reads(PASSES)).toBe(2);
  });

  test("when the person signs out", async () => {
    await open();
    await picture();
    await act(async () => mockSession.signOut());
    await screen.findByRole("button", { name: t("passkeyButton") });
    passGone();
    await nothingMore();
  });

  test("when the community changes, and the new one is asked", async () => {
    await open();
    await picture();
    answers[PASSES] = refused("not_found", "We Can't Find That Ride");
    await act(async () => mockSession.pickCommunity("south"));
    expect(await shown().findByText("We Can't Find That Ride")).toBeTruthy();
    passGone();
    expect(sent.filter(({ path }) => path === PASSES).map((call) => call.community)).toEqual(["north", "south"]);
    await nothingMore();
  });

  test.each([
    ["another tab is opened", async () => void (await go("/alerts"))],
    ["the app becomes inactive", async () => void (await appState("inactive"))],
    ["the person signs out", async () => void (await act(async () => mockSession.signOut()))],
  ])("when the answer comes after %s", async (_name, leave) => {
    const finish = later(PASSES);
    await open();
    await leave();
    await finish(ok(passes));
    passGone();
    await nothingMore();
  });

  test("when the answer comes after a lock", async () => {
    mockStore.set("bandwagon.faceIdLock", "on");
    const finish = later(PASSES);
    await open();
    await lockAndUnlock(beforeThePass, async () => {
      await finish(ok(passes));
      passGone();
    });
  });
});

test("nothing with a code reaches a report, the console, storage, a route or another request", async () => {
  const app = await open();
  await picture();
  answers[STATUS] = () => ({ status: 500, body: { error: { code: "server_problem", message: `Broke on ${passes.passes[0].code}` } } });
  await wait();
  expect(shown().getByText(t("notAvailable"))).toBeTruthy();
  answers[PASSES] = answers[STATUS];
  await pull();
  passes = ridePasses([usedPass("Sam Sample")]);
  answers = {};
  await wait();
  await shown().findByText("You're Checked In");

  const secure = jest.requireMock("expo-secure-store") as { setItemAsync: jest.Mock };
  const everywhere = JSON.stringify([
    mockReport.mock.calls.map(([error]) => String((error as Error)?.stack)),
    logs.map((log) => log.mock.calls.map((call) => call.map(String))),
    secure.setItemAsync.mock.calls,
    [...mockStore],
    app.getPathname(),
    app.getSearchParams(),
    (global.fetch as jest.Mock).mock.calls,
  ]);
  expect(everywhere).not.toMatch(/code-|picture-|#p=/);
  expect(mockReport).not.toHaveBeenCalled();
});
