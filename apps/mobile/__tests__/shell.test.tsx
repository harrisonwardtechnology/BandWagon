import { act, fireEvent, renderRouter, screen, waitFor, within } from "expo-router/testing-library";
import { router } from "expo-router";
import { AccessibilityInfo, Alert, AppState, Linking } from "react-native";

import { t } from "../src/strings";
import { event, overview as dashboard, request, ride } from "../test-support/rides";
import { flat, nodes, type Node } from "../test-support/tree";

const mockStore = new Map<string, string>();
jest.mock("expo-secure-store", () => ({
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: 6,
  getItemAsync: jest.fn(async (key: string) => mockStore.get(key) ?? null),
  setItemAsync: jest.fn(async (key: string, value: string) => void mockStore.set(key, value)),
  deleteItemAsync: jest.fn(async (key: string) => void mockStore.delete(key)),
}));
// This phone has run the app before. A first start is fresh-install.test.tsx's job.
jest.mock("../src/session/freshInstall", () => ({ clearIfFreshInstall: async () => {} }));
jest.mock("../src/config", () => ({ apiBaseUrl: () => "https://bandwagon.club" }));
jest.mock("react-native-passkeys", () => ({}));
jest.mock("expo-local-authentication", () => ({ authenticateAsync: jest.fn() }));
// Sign In only offers its buttons on an iPhone that can pass the app check.
jest.mock("@expo/app-integrity", () => ({ isSupported: true }));
jest.mock("expo-status-bar", () => ({ StatusBar: () => null }));

const secureStore = jest.requireMock("expo-secure-store") as { setItemAsync: jest.Mock; deleteItemAsync: jest.Mock };

const community = (id: string, name: string, accentColor = "#5b1a8a") => ({
  id,
  slug: id,
  displayName: name,
  primaryHostname: null,
  branding: { communityName: null, tagline: "Tagline", welcomeText: null, logoUrl: null, accentColor },
});
const NORTH = community("north", "North Band");
const SOUTH = community("south", "South Team", "#777777");

const DAY = 24 * 60 * 60 * 1000;
const from = (days: number) => new Date(Date.now() + days * DAY).toISOString();
const shown = (iso: string) =>
  new Date(iso).toLocaleString(undefined, {
    weekday: "short",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });

const EVENT_AT = from(3);
const RIDE_AT = from(2);
const NORTH_DASHBOARD = dashboard({
  events: [event("Past Practice", from(-0.5)), event("Later Concert", from(9)), event("Band Practice", EVENT_AT, { locationName: "Band Hall" })],
  rides: [
    ride("Later Ride", from(8)),
    ride("Cancelled Ride", from(1), "cancelled"),
    ride("Finished Ride", from(1), "completed"),
    ride("Old Ride", from(-3)),
    ride("Practice Ride", RIDE_AT),
  ],
  // One request in each status the server has.
  requests: (["draft", "pending_approval", "open", "matched", "cancelled", "completed"] as const).map((status) => request(status, status)),
});
const SOUTH_DASHBOARD = dashboard({ events: [event("South Game", from(4))] });

type Sent = { path: string; method: string; headers: Record<string, string> };
type Reply = { status: number; body: unknown };
let sent: Sent[] = [];
let communities = [NORTH, SOUTH];
let dashboards: (organization: string) => Reply | Promise<Reply>;
let sessions: () => Reply | Promise<Reply>;

const ok = (body: unknown): Reply => ({ status: 200, body });
const answers: Record<string, unknown> = { north: NORTH_DASHBOARD, south: SOUTH_DASHBOARD };
const good = (organization: string) => ok({ dashboard: answers[organization] });
const offline = (): Reply => {
  throw new TypeError("Network request failed");
};

beforeEach(() => {
  mockStore.clear();
  mockStore.set("bandwagon.sessionToken", "token-1");
  jest.clearAllMocks();
  secureStore.deleteItemAsync.mockReset().mockImplementation(async (key: string) => void mockStore.delete(key));
  secureStore.setItemAsync.mockReset().mockImplementation(async (key: string, value: string) => void mockStore.set(key, value));
  jest.restoreAllMocks();
  sent = [];
  communities = [NORTH, SOUTH];
  answers.north = NORTH_DASHBOARD;
  dashboards = good;
  sessions = () =>
    ok({ person: { id: "p", displayName: "Test Person", type: "adult" }, householdId: null, communities });
  global.fetch = jest.fn(async (url: string, init: { method: string; headers: Record<string, string> }) => {
    const path = url.replace("https://bandwagon.club", "");
    sent.push({ path, method: init.method, headers: init.headers });
    const reply =
      path === "/api/v1/dashboard"
        ? await dashboards(init.headers["x-bandwagon-organization"])
        : init.method === "DELETE"
          ? ok({ ok: true })
          : await sessions();
    return {
      ok: reply.status < 400,
      status: reply.status,
      headers: { get: () => null },
      text: async () => JSON.stringify(reply.body),
    };
  }) as unknown as typeof fetch;
});

const asked = () => sent.filter((call) => call.path === "/api/v1/dashboard").map((c) => c.headers["x-bandwagon-organization"]);
const press = (name: string) => fireEvent.press(screen.getByRole("button", { name }));

async function start() {
  const app = await renderRouter("./src/app");
  await screen.findByTestId("home-scroll");
  return app;
}

/** Home once the first community's dashboard is in. */
async function loaded() {
  const app = await start();
  await screen.findByText("Band Practice");
  return app;
}

async function go(path: string) {
  await act(async () => router.navigate(path as never));
}

test("five tabs in order, each with a label, an accessibility label and an SF Symbol", async () => {
  await loaded();
  const tabs = nodes(screen.container as unknown as Node).filter((n) => n.props.tabBarItemAccessibilityLabel);
  const labels = ["Home", "Rides", "Pass", "Alerts", "Account"];
  expect(tabs.map((n) => n.props.title)).toEqual(labels);
  expect(tabs.map((n) => n.props.tabBarItemAccessibilityLabel)).toEqual(labels);
  expect(tabs.map((n) => n.props.icon.sf)).toEqual(["house", "car", "ticket", "bell", "person.crop.circle"]);
});

test("a signed-in person lands on Home", async () => {
  const app = await loaded();
  expect(app.getPathname()).toBe("/home");
});

test("Home shows the next event, the next ride and the open requests", async () => {
  await loaded();
  expect(screen.getByRole("header", { name: t("nextEvent") })).toBeTruthy();
  expect(screen.getByText(shown(EVENT_AT))).toBeTruthy();
  expect(screen.getByText("Band Hall")).toBeTruthy();
  expect(screen.getByRole("header", { name: t("nextRide") })).toBeTruthy();
  expect(screen.getByText("Practice Ride")).toBeTruthy();
  expect(screen.getByText(shown(RIDE_AT))).toBeTruthy();
  expect(screen.getByText("Driver: Test Driver")).toBeTruthy();
  // Waiting for approval or for a driver. A matched one shows as its ride.
  expect(screen.getByText("2 Open Requests")).toBeTruthy();
  for (const other of ["Past Practice", "Later Concert", "Later Ride", "Cancelled Ride", "Finished Ride", "Old Ride"]) {
    expect(screen.queryByText(other)).toBeNull();
  }
  expect(asked()).toEqual(["north"]);
});

test("a ride already under way comes before the next one, and one request reads as one", async () => {
  answers.north = dashboard({
    rides: [ride("Tomorrow", from(1)), ride("Under Way", from(-0.02), "driver_en_route")],
    requests: [request("1", "open")],
  });
  await start();
  expect(await screen.findByText("Under Way")).toBeTruthy();
  expect(screen.queryByText("Tomorrow")).toBeNull();
  expect(screen.getByText("1 Open Request")).toBeTruthy();
});

test("an all-day event shows its date with no time, and stays for the whole day", async () => {
  const today = new Date();
  const stored = new Date(Date.UTC(today.getFullYear(), today.getMonth(), today.getDate())).toISOString();
  dashboards = () => ok({ dashboard: dashboard({ events: [event("Contest Day", stored, { allDay: true })] }) });
  await start();
  expect(await screen.findByText("Contest Day")).toBeTruthy();
  const date = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  expect(
    screen.getByText(date.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" })),
  ).toBeTruthy();
});

test("an empty dashboard says so in each part", async () => {
  dashboards = () => ok({ dashboard: dashboard() });
  await start();
  expect(await screen.findByText(t("noEvents"))).toBeTruthy();
  expect(screen.getByText(t("noRides"))).toBeTruthy();
  expect(screen.getByText(t("noRequests"))).toBeTruthy();
});

test("Home shows that it's loading until the dashboard arrives", async () => {
  let answer!: (reply: Reply) => void;
  dashboards = () => new Promise((done) => (answer = done));
  await start();
  expect(screen.getByLabelText(t("loading"))).toBeTruthy();
  await act(async () => answer(good("north")));
  expect(await screen.findByText("Band Practice")).toBeTruthy();
  expect(screen.queryByLabelText(t("loading"))).toBeNull();
});

test("switching community asks again with the new community's header", async () => {
  await loaded();
  await press("North Band");
  expect(screen.getByRole("header", { name: t("switchCommunity") })).toBeTruthy();
  // The sheet lists the others, not the one already showing.
  expect(screen.getAllByRole("button", { name: "North Band" })).toHaveLength(1);
  await press("South Team");
  expect(await screen.findByText("South Game")).toBeTruthy();
  expect(screen.queryByText("Band Practice")).toBeNull();
  expect(screen.queryByRole("header", { name: t("switchCommunity") })).toBeNull();
  expect(asked()).toEqual(["north", "south"]);
  expect(mockStore.get("bandwagon.lastCommunityId")).toBe("south");
});

test("closing the sheet changes nothing", async () => {
  await loaded();
  await press("North Band");
  await press(t("cancel"));
  expect(screen.queryByRole("header", { name: t("switchCommunity") })).toBeNull();
  expect(asked()).toEqual(["north"]);
});

test("a slow answer for the community just left doesn't replace the new one", async () => {
  let late!: (reply: Reply) => void;
  dashboards = (organization) =>
    organization === "north" ? new Promise<Reply>((done) => (late = done)) : good(organization);
  await start();
  await press("North Band");
  await press("South Team");
  expect(await screen.findByText("South Game")).toBeTruthy();
  await act(async () => late(good("north")));
  expect(screen.getByText("South Game")).toBeTruthy();
  expect(screen.queryByText("Band Practice")).toBeNull();
});

test("the community's color is on the header, and a weak one falls back to navy and gold", async () => {
  await loaded();
  const header = () => flat(screen.getByTestId("community-header").props.style).backgroundColor;
  expect(header()).toBe("#5b1a8a");
  await press("North Band");
  await press("South Team");
  await screen.findByText("South Game");
  expect(header()).toBe("#071a33");
  expect(flat(screen.getByText("South Team").props.style).color).toBe("#f5a800");
});

test("one community has no switcher", async () => {
  communities = [NORTH];
  await loaded();
  expect(screen.getByRole("header", { name: "North Band" })).toBeTruthy();
  expect(screen.queryByRole("button", { name: "North Band" })).toBeNull();
});

test("no communities says so and links to the website", async () => {
  communities = [];
  const open = jest.spyOn(Linking, "openURL").mockResolvedValue(undefined);
  await renderRouter("./src/app");
  expect(await screen.findByRole("header", { name: "You're Not in a Community Yet" })).toBeTruthy();
  await fireEvent.press(screen.getByRole("link", { name: t("openWebsite") }));
  expect(open).toHaveBeenCalledWith("https://bandwagon.club");
  expect(asked()).toEqual([]);
});

const sessionAsks = () => sent.filter((call) => call.path === "/api/v1/session" && call.method === "GET").length;

async function startWithNoCommunities() {
  communities = [];
  await renderRouter("./src/app");
  await screen.findByRole("header", { name: t("noCommunities") });
}

const pull = (scrollId: string) =>
  act(async () => screen.getByTestId(scrollId).props.refreshControl.props.onRefresh());

test("Check Again finds a community joined since, with no restart", async () => {
  await startWithNoCommunities();
  communities = [NORTH];
  await press("Check Again");
  expect(await screen.findByText("Band Practice")).toBeTruthy();
  expect(screen.getByRole("header", { name: "North Band" })).toBeTruthy();
  expect(screen.queryByRole("header", { name: t("noCommunities") })).toBeNull();
  expect(sessionAsks()).toBe(2);
  expect(asked()).toEqual(["north"]);
});

test("Rides with no community has a Check Again that finds one joined since", async () => {
  await startWithNoCommunities();
  await go("/rides");
  const rides = () => within(screen.getByTestId("rides-scroll"));
  communities = [NORTH];
  await fireEvent.press(rides().getByRole("button", { name: "Check Again" }));
  await waitFor(() => expect(rides().queryByRole("header", { name: t("noCommunities") })).toBeNull());
  expect(sessionAsks()).toBe(2);
});

test("pulling down on the no-community screen checks too", async () => {
  await startWithNoCommunities();
  communities = [NORTH];
  await pull("state-empty-scroll");
  expect(await screen.findByText("Band Practice")).toBeTruthy();
});

test("checking keeps the screen up, and it stays when there's still no community", async () => {
  await startWithNoCommunities();
  let answer!: (reply: Reply) => void;
  const still = sessions();
  sessions = () => new Promise((done) => (answer = done));
  await press("Check Again");
  expect(screen.getByRole("header", { name: t("noCommunities") })).toBeTruthy();
  expect(screen.getByLabelText(t("loading"))).toBeTruthy();
  expect(screen.getByRole("button", { name: "Check Again" }).props.accessibilityState).toMatchObject({ disabled: true });
  await act(async () => answer(await still));
  expect(screen.queryByLabelText(t("loading"))).toBeNull();
  expect(screen.getByRole("header", { name: t("noCommunities") })).toBeTruthy();
});

test("a check that can't reach the server says so, and Try Again checks again", async () => {
  await startWithNoCommunities();
  const working = sessions;
  sessions = offline;
  await press("Check Again");
  expect(await screen.findByRole("header", { name: t("youAreOffline") })).toBeTruthy();
  sessions = working;
  communities = [NORTH];
  await press(t("tryAgain"));
  expect(await screen.findByText("Band Practice")).toBeTruthy();
});

test("pulling down on Home picks up a newly joined community and stays on this one", async () => {
  communities = [SOUTH];
  await start();
  await screen.findByText("South Game");
  communities = [NORTH, SOUTH];
  await pull("home-scroll");
  expect(await screen.findByRole("button", { name: "South Team" })).toBeTruthy();
  expect(screen.getByText("South Game")).toBeTruthy();
  expect(new Set(asked())).toEqual(new Set(["south"]));
});

test("pulling down after leaving the community on screen moves to one that's left", async () => {
  await loaded();
  communities = [SOUTH];
  await pull("home-scroll");
  expect(await screen.findByText("South Game")).toBeTruthy();
  expect(screen.queryByText("Band Practice")).toBeNull();
  expect(asked().at(-1)).toBe("south");
});

test("a check still in flight at sign-out doesn't bring the account back", async () => {
  const app = await loaded();
  let answer!: (reply: Reply) => void;
  const late = sessions();
  sessions = () => new Promise((done) => (answer = done));
  await pull("home-scroll");
  await go("/account");
  await press(t("signOut"));
  await screen.findByRole("button", { name: t("passkeyButton") });
  await act(async () => answer(await late));
  expect(app.getPathname()).toBe("/sign-in");
});

test.each([
  ["youAreOffline", offline],
  ["notAvailable", () => ({ status: 503, body: { error: { code: "unavailable", message: "Not open." } } })],
  ["notAvailable", () => ({ status: 500, body: "not the problem shape" })],
] as const)("Home shows %s with Try Again", async (title, failure) => {
  dashboards = failure;
  await start();
  expect(await screen.findByRole("header", { name: t(title) })).toBeTruthy();
  dashboards = good;
  await press(t("tryAgain"));
  expect(await screen.findByText("Band Practice")).toBeTruthy();
  expect(screen.queryByRole("header", { name: t(title) })).toBeNull();
});

test("a ride with no pickup time shows when its event starts", async () => {
  answers.north = dashboard({ rides: [ride("No Time Set", null, "confirmed", { eventStartsAt: EVENT_AT })] });
  await start();
  expect(await screen.findByText("No Time Set")).toBeTruthy();
  expect(screen.getByText(shown(EVENT_AT))).toBeTruthy();
});

test("an all-day ride with no pickup time stays next for its whole day, and shows that day", async () => {
  const today = new Date();
  const stored = new Date(Date.UTC(today.getFullYear(), today.getMonth(), today.getDate())).toISOString();
  answers.north = dashboard({ rides: [ride("Contest Ride", null, "confirmed", { eventStartsAt: stored, eventAllDay: true })] });
  await start();
  expect(await screen.findByText("Contest Ride")).toBeTruthy();
  expect(screen.getByText(today.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" }))).toBeTruthy();
});

test("Try Again after being removed from the community on screen moves to one that's left", async () => {
  dashboards = (organization) =>
    organization === "north"
      ? { status: 403, body: { error: { code: "not_allowed", message: "You don't have access to that community." } } }
      : good(organization);
  await start();
  await screen.findByRole("header", { name: t("notAvailable") });
  communities = [SOUTH];
  await press(t("tryAgain"));
  expect(await screen.findByText("South Game")).toBeTruthy();
  expect(sessionAsks()).toBe(2);
});

test("Try Again after being removed from the only community says there's none", async () => {
  communities = [NORTH];
  dashboards = () => ({ status: 403, body: { error: { code: "not_allowed", message: "You don't have access to that community." } } });
  await start();
  await screen.findByRole("header", { name: t("notAvailable") });
  communities = [];
  await press(t("tryAgain"));
  expect(await screen.findByRole("header", { name: t("noCommunities") })).toBeTruthy();
});

test.each([
  ["youAreOffline", offline],
  ["notAvailable", () => ({ status: 503, body: { error: { code: "unavailable", message: "Not open." } } })],
] as const)("VoiceOver is told %s, and told again when Try Again ends there too", async (title, failure) => {
  const announce = jest.spyOn(AccessibilityInfo, "announceForAccessibility").mockImplementation(() => {});
  dashboards = failure;
  await start();
  await screen.findByRole("header", { name: t(title) });
  expect(announce.mock.calls).toEqual([[t(title)]]);
  await press(t("tryAgain"));
  await waitFor(() => expect(announce.mock.calls).toEqual([[t(title)], [t(title)]]));
});

test("VoiceOver isn't interrupted for a screen that's only coming soon, or for no communities", async () => {
  const announce = jest.spyOn(AccessibilityInfo, "announceForAccessibility").mockImplementation(() => {});
  await startWithNoCommunities();
  await go("/pass");
  await screen.findByRole("header", { name: t("passComing") });
  expect(announce).not.toHaveBeenCalled();
});

test("pulling down asks for the dashboard again", async () => {
  await loaded();
  answers.north = dashboard({ events: [event("New Rehearsal", from(1))] });
  await act(async () => screen.getByTestId("home-scroll").props.refreshControl.props.onRefresh());
  expect(await screen.findByText("New Rehearsal")).toBeTruthy();
  expect(screen.getByTestId("home-scroll").props.refreshControl.props.refreshing).toBe(false);
  expect(asked()).toEqual(["north", "north"]);
});

/** Hears what the app is told about being in front, and tells it. */
function appState() {
  const listeners = new Set<(state: string) => void>();
  jest.spyOn(AppState, "addEventListener").mockImplementation(((_type: string, listener: (state: string) => void) => {
    listeners.add(listener);
    return { remove: () => listeners.delete(listener) };
  }) as never);
  const change = (state: string) => act(async () => [...listeners].forEach((listener) => listener(state)));
  const away = async () => {
    for (const state of ["inactive", "background", "inactive", "active"]) await change(state);
  };
  return { change, away };
}

test("coming back to the app asks for the dashboard once more, with Home left up", async () => {
  const { change, away } = appState();
  await loaded();
  answers.north = dashboard({ events: [event("New Rehearsal", from(1))] });
  await away();
  expect(await screen.findByText("New Rehearsal")).toBeTruthy();
  expect(asked()).toEqual(["north", "north"]);
  // A system sheet or a glance at the app switcher isn't coming back.
  await change("inactive");
  await change("active");
  expect(asked()).toHaveLength(2);
  await away();
  expect(asked()).toHaveLength(3);
});

test("the answer from before coming back is dropped when it arrives late", async () => {
  const { away } = appState();
  let late!: (reply: Reply) => void;
  dashboards = () => new Promise<Reply>((done) => (late = done));
  await start();
  const first = late;
  dashboards = () => ok({ dashboard: dashboard({ events: [event("New Rehearsal", from(1))] }) });
  await away();
  expect(await screen.findByText("New Rehearsal")).toBeTruthy();
  await act(async () => first(good("north")));
  expect(screen.getByText("New Rehearsal")).toBeTruthy();
  expect(screen.queryByText("Band Practice")).toBeNull();
});

test("a phone removed on the website is signed out on coming back", async () => {
  const { away } = appState();
  const app = await loaded();
  dashboards = () => ({ status: 401, body: { error: { code: "not_signed_in", message: "Sign in to keep going." } } });
  await away();
  await screen.findByRole("button", { name: t("passkeyButton") });
  expect(app.getPathname()).toBe("/sign-in");
  expect(mockStore.has("bandwagon.sessionToken")).toBe(false);
  // Signed out, coming back asks for nothing.
  const before = sent.length;
  await away();
  expect(sent).toHaveLength(before);
});

test("coming back to a lock asks for nothing until it's unlocked, then once", async () => {
  const { change } = appState();
  const { authenticateAsync } = jest.requireMock("expo-local-authentication") as { authenticateAsync: jest.Mock };
  mockStore.set("bandwagon.faceIdLock", "on");
  authenticateAsync.mockResolvedValue({ success: true });
  await loaded();
  let now = Date.now();
  const clock = jest.spyOn(Date, "now").mockImplementation(() => now);
  authenticateAsync.mockResolvedValue({ success: false });
  await change("background");
  now += 60_000;
  await change("active");
  expect(screen.getByRole("header", { name: t("locked") })).toBeTruthy();
  expect(asked()).toHaveLength(1);
  authenticateAsync.mockResolvedValue({ success: true });
  await press(t("tryAgain"));
  await waitFor(() => expect(screen.queryByRole("header", { name: t("locked") })).toBeNull());
  await waitFor(() => expect(asked()).toHaveLength(2));
  clock.mockRestore();
});

test("nothing from the dashboard is saved on the phone", async () => {
  await loaded();
  await press("North Band");
  await press("South Team");
  await screen.findByText("South Game");
  expect(secureStore.setItemAsync.mock.calls.map((call) => call[0])).toEqual(["bandwagon.lastCommunityId"]);
});

test.each([
  ["/pass", "passComing", "passComingText"],
] as const)("%s says what's coming and has nothing to press", async (path, title, text) => {
  await loaded();
  await go(path);
  expect(await screen.findByRole("header", { name: t(title) })).toBeTruthy();
  expect(screen.getByText(t(text))).toBeTruthy();
  const inside = nodes(screen.getByTestId(`coming-${path.slice(1)}-scroll`) as unknown as Node);
  expect(inside.filter((n) => ["button", "link"].includes(n.props.accessibilityRole) || n.props.onPress)).toEqual([]);
});

test("Account shows who is signed in, and Sign Out goes to Sign In", async () => {
  const app = await loaded();
  await go("/account");
  expect(await screen.findByText("Test Person")).toBeTruthy();
  await press(t("signOut"));
  await screen.findByRole("button", { name: t("passkeyButton") });
  expect(app.getPathname()).toBe("/sign-in");
  expect(mockStore.has("bandwagon.sessionToken")).toBe(false);
});

test("a sign-out the Keychain refuses says something went wrong", async () => {
  const alert = jest.spyOn(Alert, "alert").mockImplementation(() => {});
  await loaded();
  await go("/account");
  secureStore.deleteItemAsync.mockRejectedValue(new Error("keychain"));
  secureStore.setItemAsync.mockRejectedValue(new Error("keychain"));
  await press(t("signOut"));
  await waitFor(() => expect(alert).toHaveBeenCalledWith(t("somethingWentWrong")));
});

/** At the largest text size: the screen scrolls, and no text or control is capped. */
function expectRoomToGrow(scrollId: string) {
  const scroll = screen.getByTestId(scrollId);
  expect(flat(scroll.props.contentContainerStyle).flexGrow).toBe(1);
  const inside = nodes(scroll as unknown as Node);
  for (const node of inside) {
    expect(node.props.allowFontScaling).not.toBe(false);
    expect(node.props.maxFontSizeMultiplier).toBeUndefined();
    expect(node.props.numberOfLines).toBeUndefined();
    if (node.type === "Text") expect(flat(node.props.style).height).toBeUndefined();
  }
  for (const control of inside.filter((n) => ["button", "link"].includes(n.props.accessibilityRole))) {
    expect(control.props.accessibilityLabel).toBeTruthy();
    expect(Number(flat(control.props.style).minHeight)).toBeGreaterThanOrEqual(44);
  }
}

test("every screen passes at the largest text size", async () => {
  await loaded();
  expectRoomToGrow("home-scroll");
  await press("North Band");
  expectRoomToGrow("community-sheet-scroll");
  await press(t("cancel"));
  await go("/account");
  await screen.findByText("Test Person");
  expectRoomToGrow("account-scroll");
});
