// The driver's side of the Pass tab: who rides now, the scanner and Check Off. What the
// camera reads goes to the server once and nowhere else.
import { act, fireEvent, renderRouter, screen, waitFor, within } from "expo-router/testing-library";
import { router } from "expo-router";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { AccessibilityInfo, Alert, AppState, Linking } from "react-native";

import type { RideOverview, RidePassRidersResponse } from "../src/api/types";
import { rideDay, rideDayAndTime } from "../src/rides/format";
import { t } from "../src/strings";
import { camera, permissions } from "../test-support/camera";
import { checkIn, drive, overview, ride, rider } from "../test-support/rides";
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

const RIDERS = "/api/v1/ride-passes/riders";
const SCAN = "/api/v1/ride-passes/scan";
const CHECK_OFF = "/api/v1/rides/d1/riders/Sam-Sample/check-in";
const CODE = "https://bandwagon.club/app/rides/scan#p=code-Sam";

let now: RideOverview;
let drives: RidePassRidersResponse["rides"];
let answers: Record<string, (() => Reply | Promise<Reply>) | undefined>;
let sent: { path: string; method: string; community?: string; body?: string }[];
let listeners: Set<Listener>;
/** Everyone who heard about the app's state before the Pass tab opened. */
let beforePass: Listener[];
let logs: jest.SpyInstance[];

const ok = (body: unknown): Reply => ({ status: 200, body });
const problem = (status: number, code: string, message: string) => (): Reply => ({ status, body: { error: { code, message } } });
const offline = (): Reply => {
  throw new TypeError("Network request failed");
};
const refusal = (message: string) => () => ok({ result: "refused", message });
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
  camera.reset();
  mockReport.mockClear();
  mockStore.clear();
  mockStore.set("bandwagon.sessionToken", "token-1");
  now = overview({ rides: [ride("Away Game", "2027-01-05T18:00:00.000Z", "arrived", { id: "d1", role: "driver" })] });
  drives = [drive([rider("Sam Sample"), rider("Pat Sample", { needsPass: true }), rider("Kim Sample", { checkedInAt: "2026-01-05T18:00:00.000Z" })])];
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
    const path = url.replace("https://bandwagon.club", "");
    sent.push({ path, method: init.method, community: init.headers["x-bandwagon-organization"], body: init.body });
    const routes: Record<string, () => Reply> = {
      "/api/v1/session": () =>
        ok({
          person: { id: "me", displayName: "Test Driver", type: "adult" },
          householdId: null,
          communities: [community("north", "North Band"), community("south", "South Team")],
        }),
      "/api/v1/dashboard": () => ok({ dashboard: now }),
      [RIDERS]: () => ok({ rides: drives }),
      [SCAN]: () => ok(checkIn("Sam Sample", { ridersLeft: 2 })),
      [CHECK_OFF]: () => ok(checkIn("Sam Sample", { ridersLeft: 1 })),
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
const tab = () => within(screen.getByTestId("pass-scroll"));
const scanner = () => within(screen.getByTestId("scan-scroll"));
const to = (path: string) => sent.filter((call) => call.path === path);
const read = (data = CODE) => act(async () => camera.read(data));
const appState = (state: string, heard: Iterable<Listener> = listeners) =>
  act(async () => [...heard].forEach((listener) => listener(state)));
/** The words on the result, whichever kind it is. */
const result = (color: string) => {
  const card = nodes(screen.container as unknown as Node).find((node) => node.props.testID === "scan-result");
  expect(flat(card?.props.style).backgroundColor).toBe(color);
  return within(screen.getByTestId("scan-result"));
};
const GREEN = "#1b6e3c";
const RED = "#a4161a";

async function openTab() {
  const app = await renderRouter("./src/app");
  await screen.findByTestId("home-scroll");
  beforePass = [...listeners];
  await go("/pass");
  await screen.findByTestId("pass-scroll");
  return app;
}

async function openScanner() {
  const app = await openTab();
  await fireEvent.press(await tab().findByRole("button", { name: t("scanRiders") }));
  await screen.findByTestId("scan-scroll");
  return app;
}

const startCamera = async () => fireEvent.press(await scanner().findByRole("button", { name: t("startScanning") }));

async function scanning() {
  const app = await openScanner();
  await startCamera();
  await waitFor(() => expect(camera.running()).toBe(1));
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

const nowhere = (words: string | RegExp) => expect(screen.queryByText(words, { includeHiddenElements: true })).toBeNull();

describe("Your Riders", () => {
  test("lists each rider on the rides driven now, and whether they're in", async () => {
    await openTab();
    expect(await tab().findByRole("header", { name: "Your Riders" })).toBeTruthy();
    expect(tab().getByRole("header", { name: "Away Game" })).toBeTruthy();
    expect(tab().getByText(rideDayAndTime("2026-01-05T18:00:00.000Z"))).toBeTruthy();
    for (const words of ["Sam Sample", t("riderWaiting"), "Pat Sample", t("riderNeedsPass"), "Kim Sample", t("riderCheckedIn")]) {
      expect(tab().getByText(words)).toBeTruthy();
    }
    expect(to(RIDERS)).toEqual([{ path: RIDERS, method: "GET", community: "north", body: undefined }]);
  });

  test("shows the day and no clock time for an all-day event with no time", async () => {
    drives = [drive([rider("Sam Sample")], { pickupAt: null, eventStartsAt: "2027-01-06T00:00:00.000Z", eventAllDay: true })];
    await openTab();
    expect(await tab().findByText(rideDay(new Date(2027, 0, 6).toISOString()))).toBeTruthy();
    expect(tab().queryByText(/\d:\d\d/)).toBeNull();
  });

  test("isn't there for someone driving nothing now, who sees their passes", async () => {
    drives = [];
    now = overview({ rides: [ride("Home Game", "2027-01-05T18:00:00.000Z")] });
    await openTab();
    expect(await tab().findByRole("button", { name: /^Home Game/ })).toBeTruthy();
    expect(tab().queryByRole("header", { name: t("yourRiders") })).toBeNull();
    expect(tab().queryByRole("button", { name: t("scanRiders") })).toBeNull();
  });

  test("comes with the passes for someone who does both", async () => {
    now = overview({ rides: [...now.rides, ride("Home Game", "2027-01-05T18:00:00.000Z")] });
    await openTab();
    expect(await tab().findByRole("header", { name: t("yourRiders") })).toBeTruthy();
    expect(tab().getByRole("header", { name: t("passesTitle") })).toBeTruthy();
  });

  test("before On My Way says to tap that first, with no Check Off", async () => {
    drives = [drive([rider("Sam Sample")], { status: "confirmed" })];
    await openTab();
    expect(await tab().findByText(t("tapOnMyWayFirst"))).toBeTruthy();
    expect(tab().queryByRole("button", { name: /^Check Off/ })).toBeNull();
  });

  test("offline says so to a driver, and Try Again reads it", async () => {
    answers[RIDERS] = offline;
    await openTab();
    expect(await tab().findByRole("header", { name: t("youAreOffline") })).toBeTruthy();
    answers = {};
    await fireEvent.press(tab().getByRole("button", { name: t("tryAgain") }));
    expect(await tab().findByText("Sam Sample")).toBeTruthy();
  });

  test("that can't be read still offers Scan Riders to a driver, and a scan works", async () => {
    answers[RIDERS] = offline;
    await scanning();
    await read();
    expect(result(GREEN).getByText("Sam Sample")).toBeTruthy();
    await act(async () => router.back());
    expect(await tab().findByRole("button", { name: t("tryAgain") })).toBeTruthy();
    expect(tab().getByRole("button", { name: t("scanRiders") })).toBeTruthy();
  });

  test.each([
    ["no rides", {}],
    ["rides that aren't a list", { rides: {} }],
    ["a ride with no riders", { rides: [drive([rider("Sam Sample")]), { ...drive([]), rideId: "d2", riders: undefined }] }],
    ["a ride that's nothing", { rides: [null] }],
    ["nothing", null],
  ])("answered with %s says BandWagon isn't answering, and Try Again reads it", async (_name, body) => {
    answers[RIDERS] = () => ok(body);
    await openTab();
    expect(await tab().findByRole("header", { name: t("notAvailable") })).toBeTruthy();
    answers = {};
    await fireEvent.press(tab().getByRole("button", { name: t("tryAgain") }));
    expect(await tab().findByText("Sam Sample")).toBeTruthy();
    answers[RIDERS] = () => ok(body);
    await act(async () => screen.getByTestId("pass-scroll").props.refreshControl.props.onRefresh());
    expect(tab().getByText("Sam Sample")).toBeTruthy();
    expect(tab().getByText(t("notAvailable"))).toBeTruthy();
  });

  test("that is read and empty offers no Scan Riders, even with a ride to drive", async () => {
    drives = [];
    await openTab();
    await tab().findByText(t("noPasses"));
    expect(tab().queryByRole("button", { name: t("scanRiders") })).toBeNull();
  });

  test("a failed read says nothing to someone who drives nothing", async () => {
    now = overview({ rides: [ride("Home Game", "2027-01-05T18:00:00.000Z")] });
    answers[RIDERS] = offline;
    await openTab();
    expect(await tab().findByRole("button", { name: /^Home Game/ })).toBeTruthy();
    expect(tab().queryByText(t("youAreOffline"))).toBeNull();
    expect(tab().queryByRole("button", { name: t("scanRiders") })).toBeNull();
  });

  test("a pull reads it again, and offline then keeps the list and says so", async () => {
    await openTab();
    await tab().findByText("Sam Sample");
    answers[RIDERS] = offline;
    await act(async () => screen.getByTestId("pass-scroll").props.refreshControl.props.onRefresh());
    expect(to(RIDERS)).toHaveLength(2);
    expect(tab().getByText("Sam Sample")).toBeTruthy();
    expect(tab().getByText(t("youAreOffline"))).toBeTruthy();
  });

  test("a community the person has left takes the list away", async () => {
    await openTab();
    await tab().findByText("Sam Sample");
    answers[RIDERS] = problem(403, "not_allowed", "No access.");
    await act(async () => screen.getByTestId("pass-scroll").props.refreshControl.props.onRefresh());
    nowhere("Sam Sample");
  });

  test.each(["inactive", "background"])("is dropped when the app becomes %s, and read again on coming back", async (state) => {
    await openTab();
    await tab().findByText("Sam Sample");
    await appState(state);
    nowhere("Sam Sample");
    await appState("active");
    expect(await tab().findByText("Sam Sample")).toBeTruthy();
    expect(to(RIDERS)).toHaveLength(2);
  });

  test("is dropped when another tab is opened, and read again on coming back", async () => {
    await openTab();
    await tab().findByText("Sam Sample");
    await go("/alerts");
    nowhere("Sam Sample");
    await go("/pass");
    expect(await tab().findByText("Sam Sample")).toBeTruthy();
  });

  test.each([
    ["another tab is opened", () => go("/alerts")],
    ["the app becomes inactive", () => appState("inactive")],
  ])("answered after %s shows nothing", async (_name, leave) => {
    const finish = later(RIDERS);
    await openTab();
    await leave();
    await finish(ok({ rides: drives }));
    nowhere("Sam Sample");
  });

  test("is dropped when the app locks", async () => {
    mockStore.set("bandwagon.faceIdLock", "on");
    await openTab();
    await tab().findByText("Sam Sample");
    await lockAndUnlock(beforePass, async () => nowhere("Sam Sample"));
    expect(await tab().findByText("Sam Sample")).toBeTruthy();
  });

  test("is dropped on a sign-out", async () => {
    await openTab();
    await tab().findByText("Sam Sample");
    await act(async () => mockSession.signOut());
    await screen.findByRole("button", { name: t("passkeyButton") });
    nowhere("Sam Sample");
  });

  test("is read for the new community on a switch, and a late answer for the old one is dropped", async () => {
    const finish = later(RIDERS);
    await openTab();
    answers[RIDERS] = () => ok({ rides: [] });
    await act(async () => mockSession.pickCommunity("south"));
    await finish(ok({ rides: drives }));
    nowhere("Sam Sample");
    expect(to(RIDERS).map((call) => call.community)).toEqual(["north", "south"]);
  });
});

describe("the camera", () => {
  test("isn't asked for by opening the tab or the scan screen, only by Start Scanning", async () => {
    await openScanner();
    expect(await scanner().findByRole("button", { name: t("startScanning") })).toBeTruthy();
    await appState("background");
    await appState("active");
    expect(permissions.requestCameraPermissionsAsync).not.toHaveBeenCalled();
    expect(camera.running()).toBe(0);
    await startCamera();
    await waitFor(() => expect(camera.running()).toBe(1));
    expect(permissions.requestCameraPermissionsAsync).toHaveBeenCalledTimes(1);
  });

  test("reads QR codes only, with no sound, and says what it is", async () => {
    await scanning();
    expect(camera.props()).toMatchObject({ barcodeScannerSettings: { barcodeTypes: ["qr"] }, mute: true, accessibilityLabel: t("cameraView") });
  });

  test("refused by the person says so in plain words, and Open Settings opens them", async () => {
    camera.answer = "denied";
    const openSettings = jest.spyOn(Linking, "openSettings").mockResolvedValue();
    await openScanner();
    await startCamera();
    expect(await scanner().findByRole("header", { name: t("cameraOffTitle") })).toBeTruthy();
    expect(scanner().getByText(t("cameraOffText"))).toBeTruthy();
    expect(scanner().queryByRole("button", { name: t("startScanning") })).toBeNull();
    expect(camera.running()).toBe(0);
    await fireEvent.press(scanner().getByRole("button", { name: t("openSettings") }));
    expect(openSettings).toHaveBeenCalledTimes(1);
  });

  test("turned off before says so at once without asking, and Check Off still works", async () => {
    camera.permission = "denied";
    await openScanner();
    expect(await scanner().findByRole("header", { name: t("cameraOffTitle") })).toBeTruthy();
    expect(permissions.requestCameraPermissionsAsync).not.toHaveBeenCalled();
    await act(async () => router.back());
    expect(await tab().findByRole("button", { name: "Check Off Sam Sample" })).toBeTruthy();
  });

  test("turned back on in Settings offers Start Scanning again", async () => {
    camera.permission = "denied";
    await openScanner();
    await scanner().findByRole("header", { name: t("cameraOffTitle") });
    await appState("background");
    camera.permission = "granted";
    await appState("active");
    expect(await scanner().findByRole("button", { name: t("startScanning") })).toBeTruthy();
  });

  test("still starts when iOS's own question makes the app inactive for a moment", async () => {
    const asked = permissions.requestCameraPermissionsAsync.getMockImplementation()!;
    permissions.requestCameraPermissionsAsync.mockImplementationOnce(async () => {
      [...listeners].forEach((listener) => listener("inactive"));
      return asked();
    });
    // The answer can come before the app is active again.
    await scanning();
    await appState("active");
    expect(camera.running()).toBe(1);
  });

  test("doesn't start when the person has left before answering", async () => {
    let answer!: () => void;
    const asked = permissions.requestCameraPermissionsAsync.getMockImplementation()!;
    permissions.requestCameraPermissionsAsync.mockImplementationOnce(async () => {
      await new Promise<void>((done) => (answer = done));
      return asked();
    });
    await openScanner();
    await startCamera();
    await go("/alerts");
    await act(async () => answer());
    expect(camera.running()).toBe(0);
  });

  test("that iOS stops says so, and Start Scanning starts it again", async () => {
    await scanning();
    await act(async () => camera.fail());
    expect(camera.running()).toBe(0);
    expect(scanner().getByText(t("cameraStopped"))).toBeTruthy();
    await startCamera();
    await waitFor(() => expect(camera.running()).toBe(1));
    expect(scanner().queryByText(t("cameraStopped"))).toBeNull();
  });

  test.each([
    ["the app becomes inactive", () => appState("inactive")],
    ["the app goes to the background", () => appState("background")],
    ["another tab is opened", () => go("/alerts")],
    ["the person goes back", () => act(async () => router.back())],
    ["the community changes", () => act(async () => mockSession.pickCommunity("south"))],
    ["the person signs out", () => act(async () => mockSession.signOut())],
  ])("is off once %s", async (_name, leave) => {
    await scanning();
    await leave();
    expect(camera.running()).toBe(0);
  });
});

describe("a scan", () => {
  test("goes to the server once, exactly as read, however often the camera reads it", async () => {
    const finish = later(SCAN);
    await scanning();
    // Many reads before anything is drawn again, and one more from a camera that's stopping.
    const last = camera.props()!.onBarcodeScanned!;
    await act(async () => {
      for (let count = 0; count < 5; count += 1) camera.read(` ${CODE} `);
    });
    expect(camera.running()).toBe(0);
    const again = () => act(async () => last({ data: CODE } as never));
    await again();
    expect(to(SCAN)).toEqual([{ path: SCAN, method: "POST", community: "north", body: JSON.stringify({ code: ` ${CODE} ` }) }]);
    await finish(ok(checkIn("Sam Sample")));
    await again();
    expect(to(SCAN)).toHaveLength(1);
    expect(camera.running()).toBe(0);
  });

  test("that checks a rider in turns green with the name and how many are left, and says so", async () => {
    const announce = jest.mocked(AccessibilityInfo.announceForAccessibility).mockClear();
    await scanning();
    await read();
    for (const words of ["Checked In", "Sam Sample", "2 Riders Left"]) expect(result(GREEN).getByText(words)).toBeTruthy();
    expect(announce.mock.calls).toEqual([["Checked In. Sam Sample. 2 Riders Left"]]);
    expect(camera.running()).toBe(0);
  });

  test.each([
    [1, "1 Rider Left"],
    [0, "Everyone Is In. Have a Safe Drive."],
  ])("with %s left says so", async (ridersLeft, words) => {
    answers[SCAN] = () => ok(checkIn("Sam Sample", { ridersLeft }));
    await scanning();
    await read();
    expect(result(GREEN).getByText(words)).toBeTruthy();
  });

  test("has a title no larger than the app's other titles, which grows with the person's text size", async () => {
    await scanning();
    await read();
    const title = scanner().getByRole("header", { name: "Checked In" });
    expect(flat(title.props.style).fontSize).toBe(28);
    expect(title.props.maxFontSizeMultiplier).toBeUndefined();
  });

  test("of a rider who was in already says that, and isn't green", async () => {
    answers[SCAN] = () => ok(checkIn("Sam Sample", { result: "already", message: "Sam Sample already checked in.", ridersLeft: 1 }));
    await scanning();
    await read();
    expect(result("#1d4e89").getByText("Already Checked In")).toBeTruthy();
    expect(result("#1d4e89").getByText("Sam Sample")).toBeTruthy();
  });

  test("the server refuses turns red with its words and never a name", async () => {
    // A name the server should never send with a refusal still isn't shown.
    answers[SCAN] = () => ok({ result: "refused", message: "This rider isn't on your ride.", riderName: "Sam Sample", ridersLeft: 2 });
    await scanning();
    await read();
    expect(result(RED).getByText("Stop")).toBeTruthy();
    expect(result(RED).getByText("This rider isn't on your ride.")).toBeTruthy();
    expect(scanner().queryByText(/Sam Sample|Left/)).toBeNull();
    expect(camera.running()).toBe(0);
  });

  test.each([
    ["offline", offline, () => t("youAreOffline")],
    ["not answering", problem(503, "unavailable", "Not open."), () => t("notAvailable")],
    ["broken", problem(500, "server_problem", "Broke."), () => t("somethingWentWrong")],
    ["slowing the app down", problem(429, "too_many_requests", "You're going a little fast. Wait a moment and try again."), () => "You're going a little fast. Wait a moment and try again."],
    ["refusing the community", problem(403, "not_allowed", "You don't have access to that community."), () => "You don't have access to that community."],
    ["sending something new", () => ok({ result: "maybe", message: "Hm." }), () => t("somethingWentWrong")],
  ])("with the server %s is no refusal, and Try Again scans again", async (_name, failure, words) => {
    answers[SCAN] = failure;
    await scanning();
    await read();
    expect(scanner().getByRole("header", { name: t("checkInUnsure") })).toBeTruthy();
    expect(scanner().getByText(words())).toBeTruthy();
    expect(scanner().queryByText(t("scanStop"))).toBeNull();
    const card = nodes(screen.container as unknown as Node).find((node) => node.props.testID === "scan-result");
    expect([RED, GREEN]).not.toContain(flat(card?.props.style).backgroundColor);
    answers = {};
    await fireEvent.press(scanner().getByRole("button", { name: t("tryAgain") }));
    expect(camera.running()).toBe(1);
    await read();
    expect(result(GREEN).getByText("Sam Sample")).toBeTruthy();
  });

  test.each([
    ["400 characters is sent", "x".repeat(400), 1],
    ["401 characters isn't", "x".repeat(401), 0],
  ])("of %s", async (_name, data, times) => {
    answers[SCAN] = refusal("This isn't a BandWagon pass we recognize.");
    await scanning();
    await read(data);
    expect(to(SCAN)).toHaveLength(times);
    expect(result(RED).getByText(times ? "This isn't a BandWagon pass we recognize." : "That Is Not a BandWagon Pass")).toBeTruthy();
    expect(camera.running()).toBe(0);
  });

  test.each(["https://example.test/pay", "WIFI:S:Made-Up;T:WPA;P:secret-word;;", "🎺🚌"])("of something else (%s) is sent, never opened and never shown", async (data) => {
    const open = jest.spyOn(Linking, "openURL");
    answers[SCAN] = refusal("This isn't a BandWagon pass we recognize.");
    await scanning();
    await read(data);
    expect(to(SCAN).map(({ body }) => body)).toEqual([JSON.stringify({ code: data })]);
    expect(result(RED).getByText("This isn't a BandWagon pass we recognize.")).toBeTruthy();
    expect(open).not.toHaveBeenCalled();
    nowhere(data);
  });

  test("is followed by Scan Next Rider, which starts the camera with nothing left on screen", async () => {
    await scanning();
    await read();
    await fireEvent.press(scanner().getByRole("button", { name: "Scan Next Rider" }));
    expect(camera.running()).toBe(1);
    nowhere("Sam Sample");
    answers[SCAN] = () => ok(checkIn("Kim Sample"));
    await read(`${CODE}-2`);
    expect(result(GREEN).getByText("Kim Sample")).toBeTruthy();
    expect(to(SCAN)).toHaveLength(2);
    expect(permissions.requestCameraPermissionsAsync).toHaveBeenCalledTimes(1);
  });

  test.each(["checked_in", "already"] as const)("answered %s reads the ride overview again, since a check-in can move the ride on", async (answer) => {
    answers[SCAN] = () => ok(checkIn("Sam Sample", { result: answer }));
    await scanning();
    const before = to("/api/v1/dashboard").length;
    await read();
    expect(to("/api/v1/dashboard")).toHaveLength(before + 1);
  });

  test("shows on Your Riders when the driver goes back", async () => {
    await scanning();
    await read();
    drives = [drive([rider("Sam Sample", { checkedInAt: "2026-01-05T18:00:00.000Z" })])];
    await act(async () => router.back());
    expect(await tab().findByText(t("riderCheckedIn"))).toBeTruthy();
  });

  test.each([
    ["the app becomes inactive", () => appState("inactive"), () => appState("active")],
    ["another tab is opened", () => go("/alerts"), () => go("/pass/scan")],
    ["the community changes", () => act(async () => mockSession.pickCommunity("south")), async () => {}],
  ])("answered after %s changes nothing", async (_name, leave, back) => {
    const finish = later(SCAN);
    await scanning();
    await read();
    await leave();
    await finish(ok(checkIn("Sam Sample")));
    nowhere("Sam Sample");
    await back();
    expect(await scanner().findByRole("button", { name: t("startScanning") })).toBeTruthy();
    expect(screen.queryByTestId("scan-result")).toBeNull();
  });

  test("answered after a lock changes nothing", async () => {
    mockStore.set("bandwagon.faceIdLock", "on");
    const finish = later(SCAN);
    await scanning();
    await read();
    // The scanner itself doesn't hear about it, so it's the lock and not the background that's tested.
    await lockAndUnlock(beforePass, async () => {
      await finish(ok(checkIn("Sam Sample")));
      nowhere("Sam Sample");
    });
    expect(await scanner().findByRole("button", { name: t("startScanning") })).toBeTruthy();
  });

  test("answered after a sign-out changes nothing", async () => {
    const finish = later(SCAN);
    await scanning();
    await read();
    await act(async () => mockSession.signOut());
    await finish(ok(checkIn("Sam Sample")));
    await screen.findByRole("button", { name: t("passkeyButton") });
    nowhere("Sam Sample");
  });
});

describe("Check Off", () => {
  let alert: jest.SpyInstance;
  beforeEach(() => {
    alert = jest.spyOn(Alert, "alert").mockImplementation(() => {});
  });
  // The question is part of the screen, so the privacy cover is over it.
  afterEach(() => expect(alert).not.toHaveBeenCalled());

  const QUESTION = "Check Off Sam Sample?";
  const tapCheckOff = async (name = "Sam Sample") => fireEvent.press(await tab().findByRole("button", { name: `Check Off ${name}` }));
  const yes = () => tab().getByRole("button", { name: "Yes, Check Off" });
  const wait = (ms: number) => act(async () => void jest.advanceTimersByTime(ms));
  /** Once the button can be pressed. */
  const sayYes = async () => {
    await wait(1000);
    await fireEvent.press(yes());
  };

  test("is offered only for a rider who isn't in and doesn't need a pass", async () => {
    await openTab();
    await tab().findByText("Sam Sample");
    expect(tab().getAllByRole("button", { name: /^Check Off/ }).map((one) => one.props.accessibilityLabel)).toEqual(["Check Off Sam Sample"]);
  });

  test("asks in the rider's row, out loud too, and Not Now puts the row back and sends nothing", async () => {
    const announce = jest.mocked(AccessibilityInfo.announceForAccessibility).mockClear();
    await openTab();
    await tapCheckOff();
    expect(tab().getByText(QUESTION)).toBeTruthy();
    expect(tab().getByText(t("checkOffText"))).toBeTruthy();
    expect(yes()).toBeTruthy();
    expect(announce.mock.calls).toEqual([[`${QUESTION} ${t("checkOffText")}`]]);
    expect(tab().queryByRole("button", { name: "Check Off Sam Sample" })).toBeNull();
    await fireEvent.press(tab().getByRole("button", { name: "Not Now" }));
    expect(tab().queryByText(QUESTION)).toBeNull();
    expect(tab().getByRole("button", { name: "Check Off Sam Sample" })).toBeTruthy();
    expect(to(CHECK_OFF)).toHaveLength(0);
  });

  test("asks about one rider at a time, on any ride", async () => {
    drives = [drive([rider("Sam Sample"), rider("Lee Sample")]), drive([rider("Kim Sample")], { rideId: "d2" })];
    await openTab();
    await tapCheckOff();
    for (const name of ["Lee Sample", "Kim Sample"]) {
      await tapCheckOff(name);
      expect(tab().getAllByText(/^Check Off .*\?$/).map((one) => one.props.children)).toEqual([`Check Off ${name}?`]);
      expect(tab().getAllByRole("button", { name: "Yes, Check Off" })).toHaveLength(1);
    }
    expect(sent.filter(({ method }) => method === "POST")).toEqual([]);
  });

  test("sends once with no body on a double tap, turns green, and the list is read again", async () => {
    const finish = later(CHECK_OFF);
    await openTab();
    await tapCheckOff();
    await wait(1000);
    const button = yes();
    // Both before anything is drawn again.
    const { onClick } = button.props as { onClick(event: object): void };
    const touch = { currentTarget: button, target: button, nativeEvent: {} };
    await act(async () => {
      onClick(touch);
      onClick(touch);
    });
    expect(tab().queryByText(QUESTION)).toBeNull();
    expect(tab().getByRole("button", { name: "Check Off Sam Sample" }).props.accessibilityState).toEqual({ disabled: true });
    expect(to(CHECK_OFF)).toEqual([{ path: CHECK_OFF, method: "POST", community: "north", body: undefined }]);
    drives = [drive([rider("Sam Sample", { checkedInAt: "2026-01-05T18:00:00.000Z" })])];
    await finish(ok(checkIn("Sam Sample", { ridersLeft: 1 })));
    expect(result(GREEN).getByText("Sam Sample")).toBeTruthy();
    expect(result(GREEN).getByText("1 Rider Left")).toBeTruthy();
    await fireEvent.press(tab().getByRole("button", { name: t("backToRiders") }));
    expect(tab().getByText(t("riderCheckedIn"))).toBeTruthy();
    expect(tab().queryByRole("button", { name: /^Check Off/ })).toBeNull();
  });

  test("holds Yes for a second, so the second tap of a double tap on Check Off sends nothing", async () => {
    await openTab();
    await tapCheckOff();
    expect(yes()).toBeDisabled();
    await fireEvent.press(yes());
    await wait(999);
    await fireEvent.press(yes());
    expect(to(CHECK_OFF)).toHaveLength(0);
    expect(tab().getByText(QUESTION)).toBeTruthy();
    await wait(1);
    expect(yes()).toBeEnabled();
    await fireEvent.press(yes());
    expect(to(CHECK_OFF)).toHaveLength(1);
  });

  test("holds Yes again for a second rider, and never Not Now", async () => {
    drives = [drive([rider("Sam Sample"), rider("Lee Sample")])];
    await openTab();
    await tapCheckOff();
    await wait(1000);
    await tapCheckOff("Lee Sample");
    expect(yes()).toBeDisabled();
    await fireEvent.press(yes());
    expect(sent.filter(({ method }) => method === "POST")).toEqual([]);
    const notNow = tab().getByRole("button", { name: "Not Now" });
    expect(notNow).toBeEnabled();
    await fireEvent.press(notNow);
    expect(tab().queryByText("Check Off Lee Sample?")).toBeNull();
  });

  test("holds Yes again when the same rider is asked about right after Not Now", async () => {
    await openTab();
    await tapCheckOff();
    await wait(1000);
    await fireEvent.press(tab().getByRole("button", { name: "Not Now" }));
    await tapCheckOff();
    expect(yes()).toBeDisabled();
    await fireEvent.press(yes());
    expect(to(CHECK_OFF)).toHaveLength(0);
    await sayYes();
    expect(to(CHECK_OFF)).toHaveLength(1);
  });

  test("the server refuses turns red with its words and no name", async () => {
    answers[CHECK_OFF] = refusal("This rider needs Verified Pickup.");
    await openTab();
    await tapCheckOff();
    await sayYes();
    expect(result(RED).getByText("This rider needs Verified Pickup.")).toBeTruthy();
    nowhere(/Sam Sample/);
  });

  test("that fails is no refusal, and Try Again sends the same one", async () => {
    answers[CHECK_OFF] = offline;
    await openTab();
    await tapCheckOff();
    await sayYes();
    expect(tab().getByRole("header", { name: t("checkInUnsure") })).toBeTruthy();
    answers = {};
    await fireEvent.press(tab().getByRole("button", { name: t("tryAgain") }));
    expect(to(CHECK_OFF)).toHaveLength(2);
    expect(result(GREEN).getByText("Sam Sample")).toBeTruthy();
  });

  test("can't be opened for a second rider while the first is out, and Try Again sends the first rider", async () => {
    const SECOND = "/api/v1/rides/d1/riders/Lee-Sample/check-in";
    answers[SECOND] = () => ok(checkIn("Lee Sample"));
    drives = [drive([rider("Sam Sample"), rider("Lee Sample")])];
    let fail!: (error: Error) => void;
    answers[CHECK_OFF] = () => new Promise((_done, reject) => (fail = reject));
    await openTab();
    await tapCheckOff("Lee Sample");
    await tapCheckOff();
    await sayYes();
    await tapCheckOff("Lee Sample");
    expect(tab().queryByText("Check Off Lee Sample?")).toBeNull();
    await act(async () => fail(new TypeError("Network request failed")));
    answers[CHECK_OFF] = undefined;
    await fireEvent.press(tab().getByRole("button", { name: t("tryAgain") }));
    expect(to(CHECK_OFF)).toHaveLength(2);
    expect(to(SECOND)).toHaveLength(0);
    expect(result(GREEN).getByText("Sam Sample")).toBeTruthy();
  });

  test.each([
    ["the app becomes inactive", () => appState("inactive"), () => appState("active")],
    ["the app goes to the background", () => appState("background"), () => appState("active")],
    ["another tab is opened", () => go("/alerts"), () => go("/pass")],
    ["the community changes", () => act(async () => mockSession.pickCommunity("south")), async () => {}],
  ])("has its question closed once %s, and nothing is sent", async (_name, leave, back) => {
    await openTab();
    await tapCheckOff();
    await leave();
    nowhere(/^Check Off .*\?$/);
    await back();
    expect(await tab().findByRole("button", { name: "Check Off Sam Sample" })).toBeTruthy();
    nowhere(/^Check Off .*\?$/);
    expect(to(CHECK_OFF)).toHaveLength(0);
  });

  test("has its question closed by a lock, and nothing is sent", async () => {
    mockStore.set("bandwagon.faceIdLock", "on");
    await openTab();
    await tapCheckOff();
    await lockAndUnlock(beforePass, async () => nowhere(QUESTION));
    expect(await tab().findByRole("button", { name: "Check Off Sam Sample" })).toBeTruthy();
    nowhere(QUESTION);
    expect(to(CHECK_OFF)).toHaveLength(0);
  });

  test("has its question closed by a sign-out, and nothing is sent", async () => {
    await openTab();
    await tapCheckOff();
    await act(async () => mockSession.signOut());
    await screen.findByRole("button", { name: t("passkeyButton") });
    nowhere(QUESTION);
    expect(to(CHECK_OFF)).toHaveLength(0);
  });

  test("whose answer comes after the driver has left shows nothing", async () => {
    const finish = later(CHECK_OFF);
    await openTab();
    await tapCheckOff();
    await sayYes();
    await go("/alerts");
    const before = to(RIDERS).length;
    await finish(ok(checkIn("Sam Sample")));
    nowhere("Sam Sample");
    // Nor is the list read for a tab nobody is looking at.
    expect(to(RIDERS)).toHaveLength(before);
  });
});

test("nothing the camera read reaches a report, the console, storage, the screen, a route or another request", async () => {
  const app = await scanning();
  for (const failure of [problem(500, "server_problem", `Broke on ${CODE}`), problem(400, "bad_request", `Bad: ${CODE}`), offline]) {
    answers[SCAN] = failure;
    await read();
    expect(scanner().getByRole("header", { name: t("checkInUnsure") })).toBeTruthy();
    nowhere(/code-Sam/);
    await fireEvent.press(scanner().getByRole("button", { name: t("tryAgain") }));
  }
  answers = {};
  await read();
  expect(result(GREEN).getByText("Sam Sample")).toBeTruthy();

  const secure = jest.requireMock("expo-secure-store") as { setItemAsync: jest.Mock };
  const everywhere = JSON.stringify([
    logs.map((log) => log.mock.calls.map((call) => call.map(String))),
    secure.setItemAsync.mock.calls,
    [...mockStore],
    app.getPathname(),
    app.getSearchParams(),
    sent.filter(({ path }) => path !== SCAN),
    nodes(screen.container as unknown as Node).map(({ props }) => [props.accessibilityLabel, props.testID, props.source]),
  ]);
  expect(everywhere).not.toMatch(/code-Sam|#p=/);
  expect(mockReport).not.toHaveBeenCalled();
});

// ---- Only One Way to Ask ----

const src = join(__dirname, "../src");
const files = (readdirSync(src, { recursive: true }) as string[]).filter((name) => /\.tsx?$/.test(name));
const using = (words: RegExp) => files.filter((name) => words.test(readFileSync(join(src, name), "utf8"))).sort();

test("only camera.ts can make iOS ask for the camera, and nothing asks for the microphone", () => {
  expect(using(/requestCameraPermissions|useCameraPermissions/)).toEqual(["pass/camera.ts"]);
  expect(using(/askForCamera/)).toEqual(["app/(app)/pass/scan.tsx", "pass/camera.ts"]);
  // These open a camera or ask by themselves.
  expect(using(/MicrophonePermissions|launchScanner|scanDocumentAsync|recordAsync|takePicture/)).toEqual([]);
  expect(using(/expo-camera/)).toEqual(["app/(app)/pass/scan.tsx", "pass/camera.ts"]);
  expect(using(/expo-camera\//)).toEqual([]);
});
