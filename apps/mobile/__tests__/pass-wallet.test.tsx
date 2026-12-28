// Add to Apple Wallet: who sees it, that a tap asks for one link and opens only that
// link, and that the link is kept nowhere.
import { act, fireEvent, renderRouter, screen, waitFor, within } from "expo-router/testing-library";
import { router } from "expo-router";
import { AppState, Linking } from "react-native";

import type { RidePassesResponse } from "../src/api/types";
import { t } from "../src/strings";
import { overview, pass, passesStatus, ride, ridePasses, usedPass } from "../test-support/rides";
import { nodes, type Node } from "../test-support/tree";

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
const LINK = `${PASSES}/Sam%20Sample/wallet-link`;
const URL_GIVEN = "https://bandwagon.club/api/wallet-pass/made-up-ticket";
const SAM = "Add Sam Sample's Pass to Apple Wallet";

let passes: RidePassesResponse;
let link: () => Reply | Promise<Reply>;
let sent: { path: string; method: string; community?: string; body?: string }[];
let listeners: Set<Listener>;
/** Everyone who heard about the app's state before the pass opened. */
let beforeThePass: Listener[];
let logs: jest.SpyInstance[];

const ok = (body: unknown): Reply => ({ status: 200, body });
const gives = (url: unknown) => () => ok({ url, expiresAt: "2099-01-05T18:01:00.000Z" });
const problem = (status: number, code: string, message: string) => (): Reply => ({ status, body: { error: { code, message } } });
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
const openURL = jest.mocked(Linking.openURL);

beforeEach(() => {
  jest.restoreAllMocks();
  mockReport.mockClear();
  mockStore.clear();
  mockStore.set("bandwagon.sessionToken", "token-1");
  passes = ridePasses([pass("Sam Sample")], {}, true);
  link = gives(URL_GIVEN);
  sent = [];
  listeners = new Set();
  jest.spyOn(AppState, "addEventListener").mockImplementation(((_type: string, listener: Listener) => {
    listeners.add(listener);
    return { remove: () => listeners.delete(listener) };
  }) as never);
  openURL.mockReset().mockResolvedValue(undefined);
  faceId().mockReset().mockResolvedValue({ success: true });
  logs = (["log", "info", "warn", "error", "debug"] as const).map((name) => jest.spyOn(console, name));
  global.fetch = jest.fn(async (url: string, init: { method: string; headers: Record<string, string>; body?: string }) => {
    const path = url.replace("https://bandwagon.club", "");
    sent.push({ path, method: init.method, community: init.headers["x-bandwagon-organization"], body: init.body });
    const routes: Record<string, () => Reply | Promise<Reply>> = {
      "/api/v1/session": () =>
        ok({
          person: { id: "me", displayName: "Test Parent", type: "adult" },
          householdId: null,
          communities: [community("north", "North Band"), community("south", "South Team")],
        }),
      "/api/v1/dashboard": () => ok({ dashboard: overview({ rides: [ride("Away Game", "2027-01-05T18:00:00.000Z", "arrived", { id: "r1" })] }) }),
      "/api/v1/ride-passes/riders": () => ok({ rides: [] }),
      [PASSES]: () => ok(passes),
      [`${PASSES}/status`]: () => ok(passesStatus(passes)),
      [LINK]: () => link(),
    };
    const reply = await (routes[path] ?? (() => ok({})))();
    return { ok: reply.status < 400, status: reply.status, headers: { get: () => null }, text: async () => JSON.stringify(reply.body) };
  }) as unknown as typeof fetch;
});

/** Holds the link back. Call what it returns to let it through. */
function later() {
  let finish!: (reply: Reply) => void;
  link = () => new Promise((done) => (finish = done));
  return (reply: Reply) => act(async () => finish(reply));
}

const go = (path: string) => act(async () => router.navigate(path as never));
const shown = () => within(screen.getByTestId("pass-show-scroll"));
const button = (name = SAM) => shown().findByRole("button", { name });
const asked = () => sent.filter(({ path }) => path.endsWith("/wallet-link"));
const appState = (state: string, to: Iterable<Listener> = listeners) =>
  act(async () => [...to].forEach((listener) => listener(state)));

async function open() {
  const app = await renderRouter("./src/app");
  await screen.findByTestId("home-scroll");
  await go("/pass");
  beforeThePass = [...listeners];
  await go("/pass/show/r1");
  await screen.findByTestId("pass-show-scroll");
  await shown().findByRole("header", { name: "Away Game" });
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

describe("Add to Apple Wallet", () => {
  test("is there for each pass that still has a code, named for its rider", async () => {
    passes = ridePasses([pass("Sam Sample"), usedPass("Kim Sample"), pass("Pat Sample"), pass("Lee Sample", { code: null, qr: null })], {}, true);
    await open();
    expect(shown().getAllByRole("button").map((one) => one.props.accessibilityLabel)).toEqual([SAM, "Show Pat Sample's Pass", "Add Pat Sample's Pass to Apple Wallet"]);
    expect(shown().getAllByText("Add to Apple Wallet")).toHaveLength(2);
    expect(asked()).toHaveLength(0);
  });

  test("isn't there when the server can't make one", async () => {
    passes = ridePasses([pass("Sam Sample")], {}, false);
    await open();
    expect(shown().queryByText("Add to Apple Wallet")).toBeNull();
  });

  test("goes once the pass is used", async () => {
    await open();
    await button();
    passes = ridePasses([usedPass("Sam Sample")], {}, true);
    await act(async () => void jest.advanceTimersByTime(5000));
    expect(shown().queryByText("Add to Apple Wallet")).toBeNull();
  });

  test("asks for one link, however often it's tapped, and opens exactly that address", async () => {
    await open();
    const finish = later();
    const one = await button();
    await act(async () => {
      one.props.onClick?.();
      one.props.onClick?.();
    });
    await fireEvent.press(await button());
    expect(asked()).toEqual([{ path: LINK, method: "POST", community: "north", body: undefined }]);
    await finish(gives(URL_GIVEN)());
    expect(openURL.mock.calls).toEqual([[URL_GIVEN]]);
    // Each tap after that is a new link, since one works only once.
    link = gives(`${URL_GIVEN}-2`);
    await fireEvent.press(await button());
    expect(openURL.mock.calls).toEqual([[URL_GIVEN], [`${URL_GIVEN}-2`]]);
  });

  test("asks for one at a time across two riders", async () => {
    passes = ridePasses([pass("Sam Sample"), pass("Pat Sample")], {}, true);
    await open();
    const finish = later();
    await fireEvent.press(await button());
    await fireEvent.press(await button("Add Pat Sample's Pass to Apple Wallet"));
    expect(asked()).toHaveLength(1);
    await finish(gives(URL_GIVEN)());
  });

  test.each([
    ["plain http", "http://bandwagon.club/api/wallet-pass/x"],
    ["another host", "https://example.test/api/wallet-pass/x"],
    ["a host that starts the same", "https://bandwagon.club.example.test/x"],
    ["our name as a user name", "https://bandwagon.club@example.test/x"],
    ["another port", "https://bandwagon.club:8443/x"],
    ["another kind of link", "tel:5550100"],
    ["something before it", " https://bandwagon.club/x"],
    ["no address", ""],
    ["nothing", null],
    ["a list", [URL_GIVEN]],
  ])("never opens %s, and says it went wrong", async (_name, url) => {
    link = gives(url);
    await open();
    await fireEvent.press(await button());
    expect(await shown().findByText(t("somethingWentWrong"))).toBeTruthy();
    expect(openURL).not.toHaveBeenCalled();
    expect(mockReport).not.toHaveBeenCalled();
  });

  test.each([
    ["used pass", problem(403, "not_allowed", "This Pass Has Been Used or Its Ride Is Over"), () => "This Pass Has Been Used or Its Ride Is Over"],
    ["too many links", problem(429, "too_many_requests", "You've made a lot of Wallet passes. Try again later."), () => "You've made a lot of Wallet passes. Try again later."],
    ["no signal", offline, () => t("youAreOffline")],
    ["a server that's broken", problem(500, "server_problem", "Broke."), () => t("somethingWentWrong")],
  ])("with %s says why, and a new tap clears it", async (_name, failure, words) => {
    link = failure;
    await open();
    await fireEvent.press(await button());
    expect(await shown().findByText(words())).toBeTruthy();
    expect(openURL).not.toHaveBeenCalled();
    link = gives(URL_GIVEN);
    await fireEvent.press(await button());
    expect(openURL).toHaveBeenCalledTimes(1);
    expect(shown().queryByText(words())).toBeNull();
  });

  test("that iOS can't open says so", async () => {
    openURL.mockRejectedValue(new Error(`Unable to open URL: ${URL_GIVEN}`));
    await open();
    await fireEvent.press(await button());
    expect(await shown().findByText(t("somethingWentWrong"))).toBeTruthy();
    expect(mockReport).not.toHaveBeenCalled();
  });

  test.each([
    ["another tab is opened", () => go("/alerts")],
    ["the person goes back", () => act(async () => router.back())],
    ["the app becomes inactive", () => appState("inactive")],
    ["the community changes", () => act(async () => mockSession.pickCommunity("south"))],
    ["the person signs out", () => act(async () => mockSession.signOut())],
  ])("opens nothing when the link comes after %s", async (_name, leave) => {
    await open();
    const finish = later();
    await fireEvent.press(await button());
    await leave();
    await finish(gives(URL_GIVEN)());
    expect(openURL).not.toHaveBeenCalled();
  });

  test("opens nothing when the link comes after a lock", async () => {
    mockStore.set("bandwagon.faceIdLock", "on");
    await open();
    const finish = later();
    await fireEvent.press(await button());
    // The pass itself doesn't hear about it, so it's the lock and not the background that's tested.
    await lockAndUnlock(beforeThePass, () => finish(gives(URL_GIVEN)()));
    expect(openURL).not.toHaveBeenCalled();
  });
});

test("the link reaches no report, console, storage, screen, route or other request", async () => {
  const app = await open();
  await fireEvent.press(await button());
  openURL.mockRejectedValue(new Error(`Unable to open URL: ${URL_GIVEN}`));
  await fireEvent.press(await button());
  link = problem(500, "server_problem", `Broke on ${URL_GIVEN}`);
  await fireEvent.press(await button());
  link = gives("https://example.test/made-up-ticket");
  await fireEvent.press(await button());
  expect(await shown().findByText(t("somethingWentWrong"))).toBeTruthy();
  const secure = jest.requireMock("expo-secure-store") as { setItemAsync: jest.Mock };
  const everywhere = JSON.stringify([
    logs.map((log) => log.mock.calls.map((call) => call.map(String))),
    secure.setItemAsync.mock.calls,
    [...mockStore],
    app.getPathname(),
    app.getSearchParams(),
    sent,
    nodes(screen.container as unknown as Node).map(({ props, children }) => [
      props.accessibilityLabel,
      props.testID,
      children.filter((child) => typeof child === "string"),
    ]),
  ]);
  expect(everywhere).not.toMatch(/ticket/);
  expect(mockReport).not.toHaveBeenCalled();
});
