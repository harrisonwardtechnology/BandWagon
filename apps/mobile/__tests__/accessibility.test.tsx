// Renders every screen and state there is, and checks each one the same way.
import { render } from "@testing-library/react-native";
import { act, fireEvent, renderRouter, screen, waitFor, within } from "expo-router/testing-library";
import { router } from "expo-router";
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { Alert, AppState, Linking, Pressable, ScrollView, Switch, Text, View } from "react-native";

import { clearPending } from "../src/auth/code";
import { endOffer } from "../src/auth/offer";
import { t } from "../src/strings";
import { contrastRatio } from "../src/theme";
import { camera } from "../test-support/camera";
import { carpool, checkIn, drive, event, openRequest, overview, pass, passesStatus, pickupCheck, place, request, ride, ridePasses, rider, usedPass } from "../test-support/rides";
import { iphone } from "../test-support/notifications";
import { flat, nodes, type Node } from "../test-support/tree";

// accessibility-dark.test.tsx runs this whole file again with "dark".
const mockScheme = (globalThis as { sweepScheme?: "light" | "dark" }).sweepScheme ?? "light";
jest.mock("react-native/Libraries/Utilities/useColorScheme", () => ({ __esModule: true, default: () => mockScheme }));
const mockStore = new Map<string, string>();
jest.mock("expo-secure-store", () => ({
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: 6,
  getItemAsync: jest.fn(async (key: string) => mockStore.get(key) ?? null),
  setItemAsync: jest.fn(async (key: string, value: string) => void mockStore.set(key, value)),
  deleteItemAsync: jest.fn(async (key: string) => void mockStore.delete(key)),
}));
let mockSupported = true;
jest.mock("@expo/app-integrity", () => ({
  get isSupported() {
    return mockSupported;
  },
  generateKeyAsync: jest.fn(async () => "key-1"),
  attestKeyAsync: jest.fn(async () => "attestation"),
  generateAssertionAsync: jest.fn(async () => "assertion"),
}));
jest.mock("expo-local-authentication", () => ({ authenticateAsync: jest.fn(async () => ({ success: false })) }));
jest.mock("expo-file-system", () => ({
  Paths: { cache: "file:///cache" },
  File: class {
    exists = false;
  },
}));
jest.mock("expo-sharing", () => ({}));
jest.mock("react-native-passkeys", () => ({ create: jest.fn() }));
jest.mock("expo-application", () => require("../test-support/notifications").application);
let mockServer = "https://bandwagon.club";
jest.mock("../src/config", () => ({ apiBaseUrl: () => mockServer }));
jest.mock("expo-status-bar", () => ({ StatusBar: () => null }));
// The iPhone's own picker draws itself, so there's nothing of ours in it to check.
jest.mock("@react-native-community/datetimepicker", () => {
  const { View } = jest.requireActual("react-native");
  return { __esModule: true, default: (props: object) => <View testID="pickup-picker" {...props} /> };
});
/** Set to make the Rides screen break while drawing. */
let mockBroken = false;
jest.mock("../src/app/(app)/rides/index", () => {
  const Rides = jest.requireActual("../src/app/(app)/rides/index").default;
  return {
    __esModule: true,
    default: () => {
      if (mockBroken) throw new Error("Rides broke");
      return <Rides />;
    },
  };
});

// ---- The Check ----

const PRESS_HANDLERS = ["onPress", "onClick", "onResponderRelease"];
const CONTROL_ROLES = ["button", "link", "switch"];

/** Everything wrong with what's drawn, as a list, so a failure names all of it. */
function problems(root: Node): string[] {
  const found: string[] = [];
  const words = (node: Node) =>
    nodes(node)
      .flatMap((one) => one.children.filter((child) => typeof child === "string"))
      .join(" ")
      .slice(0, 40);

  const visit = (node: Node, scrolls: boolean, hidden: boolean, behind: string | null) => {
    const { type, props } = node;
    const style = flat(props.style);
    const background = typeof style.backgroundColor === "string" ? style.backgroundColor : behind;
    const name = `${type} "${props.accessibilityLabel ?? words(node)}"`;
    // A hidden part is only a picture, so whatever draws over it speaks for it.
    const unseen = hidden || props.accessibilityElementsHidden === true;
    const field = type === "TextInput";
    const pressable =
      !field && (PRESS_HANDLERS.some((handler) => props[handler]) || CONTROL_ROLES.includes(props.accessibilityRole) || /Switch/.test(type));

    if (!unseen && (pressable || field)) {
      if (!props.accessibilityLabel) found.push(`${name}: no accessibility label`);
      if (pressable && !CONTROL_ROLES.includes(props.accessibilityRole)) found.push(`${name}: no accessibility role`);
      if (!(Number(style.minHeight) >= 44)) found.push(`${name}: under 44 points tall`);
      // A field is as wide as the screen.
      if (pressable && !(Number(style.minWidth) >= 44)) found.push(`${name}: under 44 points wide`);
    }
    const holdsText = nodes(node).some((one) => one.type === "Text" || one.type === "TextInput");
    // A number is a fixed height. "100%" only fills the space there is.
    // The lock's full window overlay is a window, sized to the iPhone's screen.
    if (holdsText && type !== "RNSFullWindowOverlay" && [style.height, style.maxHeight].some((size) => typeof size === "number")) found.push(`${name}: fixed height`);
    if (props.numberOfLines !== undefined) found.push(`${name}: limited lines`);
    if (props.allowFontScaling === false || props.maxFontSizeMultiplier !== undefined) found.push(`${name}: capped text`);
    if (!scrolls && !unseen && (type === "Text" || field || pressable)) found.push(`${name}: not in a scroll view`);
    // With no color of its own, text is black, which Dark Mode can't show.
    const written = field || (type === "Text" && node.children.some((child) => typeof child === "string"));
    if (written && !unseen) {
      if (typeof style.color !== "string") found.push(`${name}: no text color`);
      else if (background && contrastRatio(style.color, background) < 4.5) found.push(`${name}: hard to read`);
    }

    const inside = scrolls || type === "RCTScrollView";
    // Its children are part of the control, not controls of their own.
    for (const child of node.children) if (typeof child !== "string") visit(child, inside, unseen || pressable, background);
  };
  visit(root, false, false, null);
  return found;
}

const drawn = () => screen.container as unknown as Node;
const sweep = () => expect(problems(drawn())).toEqual([]);

test("the check finds each kind of fault", async () => {
  await render(
    <View>
      <Pressable onPress={() => {}} style={{ height: 30 }}>
        <Text>Tap</Text>
      </Pressable>
      <Switch value />
      <ScrollView>
        <Text numberOfLines={1}>One line</Text>
        <View style={{ backgroundColor: "#071a33" }}>
          <Text style={{ color: "#3b4a5f" }}>Dim</Text>
        </View>
      </ScrollView>
    </View>,
  );
  const found = problems(drawn()).join("\n");
  for (const fault of [
    "no accessibility label",
    "no accessibility role",
    "under 44 points tall",
    "under 44 points wide",
    "fixed height",
    "limited lines",
    "not in a scroll view",
    "no text color",
    "hard to read",
  ]) {
    expect(found).toContain(fault);
  }
  expect(found).toMatch(/Switch[^\n]*no accessibility label/);
});

// ---- A Server to Draw Against ----

type Reply = { status: number; body: unknown };
let routes: Record<string, () => Reply>;

const ok = (body: unknown): Reply => ({ status: 200, body });
const unavailable = (): Reply => ({ status: 503, body: { error: { code: "unavailable", message: "Not open." } } });
const offline = (): Reply => {
  throw new TypeError("Network request failed");
};

const community = (id: string, displayName: string) => ({
  id,
  slug: id,
  displayName,
  primaryHostname: null,
  branding: { communityName: null, tagline: "Tagline", welcomeText: null, logoUrl: null, accentColor: "#5b1a8a" },
});
const COMMUNITIES = [community("north", "North Band"), community("south", "South Team")];
const soon = () => new Date(Date.now() + 86_400_000).toISOString();
const DASHBOARD = overview({
  events: [event("Band Practice", soon(), { locationName: "Band Hall" })],
  rides: [ride("r", soon(), "confirmed", { eventTitle: null })],
  requests: [request("q", "open")],
});
const session = (communities: unknown[]) => () =>
  ok({ person: { id: "p", displayName: "Test Person", type: "adult" }, householdId: null, communities });

const deletion = (status: string) => ({
  id: "req-1",
  type: "delete_account",
  status,
  scheduledFor: "2027-03-05T18:00:00.000Z",
  requestedAt: "2026-12-01T00:00:00.000Z",
  completedAt: null,
  cancelledAt: null,
});
const BLOCKER = { key: "organization_owner", message: "Transfer ownership first.", items: ["North Band"] };
const account = (requests: unknown[], deletionBlockers: unknown[]) => () => ok({ requests, deletionBlockers });

beforeEach(async () => {
  await clearPending();
  endOffer();
  mockStore.clear();
  mockStore.set("bandwagon.sessionToken", "token-1");
  mockServer = "https://bandwagon.club";
  mockSupported = true;
  mockBroken = false;
  jest.restoreAllMocks();
  iphone.reset();
  camera.reset();
  routes = {
    "/api/v1/session": session(COMMUNITIES),
    "/api/v1/dashboard": () => ok({ dashboard: DASHBOARD }),
    "/api/v1/devices": () =>
      ok({ devices: [{ id: "a", label: "iPhone 17", lastSeenAt: "2026-01-02T00:00:00.000Z", current: true, signedIn: true, alertsOn: true }, { id: "b", label: "iPhone 12", lastSeenAt: "2026-01-01T00:00:00.000Z", current: false, signedIn: false, alertsOn: false }] }),
    "/api/v1/ride-passes/riders": () => ok({ rides: [] }),
    "/api/v1/alert-settings": () => ok(ALERTS),
    "/api/v1/alert-settings/test": () => ok({ sent: true }),
    "/api/v1/devices/current/push-token": () => ok({ device: {} }),
    "/api/v1/account": account([], []),
    "/api/v1/attest/challenge": () => ok({ challenge: "nonce" }),
    "/api/v1/attest/register": () => ok({ ok: true }),
    "/api/v1/auth/code/request": () => ok({ challengeId: "challenge" }),
    "/api/v1/auth/code/verify": () => ok({ token: "token-2" }),
    "/api/v1/client-errors": () => ok({ ok: true }),
  };
  global.fetch = jest.fn(async (url: string) => {
    const reply = await routes[url.replace(mockServer, "")]();
    return {
      ok: reply.status < 400,
      status: reply.status,
      headers: { get: () => null },
      text: async () => JSON.stringify(reply.body),
    };
  }) as unknown as typeof fetch;
});

const press = (name: string) => fireEvent.press(screen.getByRole("button", { name }));
const go = (path: string) => act(async () => router.navigate(path as never));
const header = (name: string) => screen.findByRole("header", { name });

async function home() {
  const app = await renderRouter("./src/app");
  await screen.findByText("Band Practice");
  return app;
}

// ---- The Sweep ----

test("every route file is one the sweep knows about", () => {
  const files = (dir: string): string[] =>
    readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
      entry.isDirectory() ? files(join(dir, entry.name)).map((name) => `${entry.name}/${name}`) : [entry.name],
    );
  // Add a new screen here and to a test below.
  expect(files(join(__dirname, "../src/app")).filter((name) => !name.endsWith("_layout.tsx")).sort()).toEqual(
    [
      "(app)/account/about.tsx",
      "(app)/account/delete.tsx",
      "(app)/account/index.tsx",
      "(app)/account/invite-trusted-adult.tsx",
      "(app)/account/passkeys.tsx",
      "(app)/account/phones.tsx",
      "(app)/account/privacy.tsx",
      "(app)/account/trusted-adults.tsx",
      "(app)/alerts.tsx",
      "(app)/home.tsx",
      "(app)/pass/check/[rideId].tsx",
      "(app)/pass/index.tsx",
      "(app)/pass/scan.tsx",
      "(app)/pass/show/[rideId].tsx",
      "(app)/rides/ask.tsx",
      "(app)/rides/index.tsx",
      "(app)/rides/offer/[id].tsx",
      "(app)/rides/request/[id].tsx",
      "(app)/rides/ride/[id].tsx",
      "(auth)/code.tsx",
      "(auth)/sign-in.tsx",
      "index.tsx",
    ].sort(),
  );
});

test("Sign In, the code screen and the passkey offer", async () => {
  mockStore.delete("bandwagon.sessionToken");
  await renderRouter("./src/app");
  await screen.findByRole("button", { name: t("passkeyButton") });
  sweep();

  await fireEvent.changeText(screen.getByLabelText(t("addressLabel")), "person@example.test");
  await press(t("sendCode"));
  await header(t("checkMessages"));
  sweep();

  // With its error, its hint and the resend button showing.
  routes["/api/v1/auth/code/verify"] = () => ({ status: 400, body: { error: { code: "bad_request", message: "No." } } });
  await fireEvent.changeText(screen.getByLabelText(t("codeLabel")), "123456");
  for (let i = 0; i < 3; i++) await press(t("codeSubmit"));
  await screen.findByText(t("passkeyHint"));
  sweep();

  routes["/api/v1/auth/code/verify"] = () => ok({ token: "token-2" });
  await press(t("codeSubmit"));
  await header(t("passkeyOfferTitle"));
  sweep();
});

test("Sign In after a sign-out the server didn't hear", async () => {
  await home();
  await go("/account");
  routes["/api/v1/session"] = routes["/api/v1/devices/current/push-token"] = offline;
  await press(t("signOut"));
  await screen.findByText(t("signOutUnheardTitle"));
  sweep();
});

test("an iPhone that can't pass the app check", async () => {
  mockStore.delete("bandwagon.sessionToken");
  mockSupported = false;
  await renderRouter("./src/app");
  await screen.findByText(t("integrityUnsupported"));
  sweep();
  await go("/code");
  await screen.findByText(t("integrityUnsupported"), { includeHiddenElements: true });
  sweep();
});

test("the lock screen", async () => {
  mockStore.set("bandwagon.faceIdLock", "on");
  await renderRouter("./src/app");
  await header(t("locked"));
  sweep();
});

test("the cover over the app switcher", async () => {
  const listeners: ((state: string) => void)[] = [];
  jest.spyOn(AppState, "addEventListener").mockImplementation(((_type: string, listener: (state: string) => void) => {
    listeners.push(listener);
    return { remove: () => {} };
  }) as never);
  await home();
  await act(async () => listeners.forEach((listener) => listener("background")));
  expect(screen.getByTestId("privacy-cover")).toBeTruthy();
  sweep();
});

test.each([
  ["youAreOffline", offline],
  ["notAvailable", unavailable],
] as const)("a start that ends at %s", async (title, failure) => {
  routes["/api/v1/session"] = failure;
  await renderRouter("./src/app");
  await header(t(title));
  sweep();
});

test("a start that's still loading", async () => {
  global.fetch = jest.fn(() => new Promise<Response>(() => {}));
  const app = await renderRouter("./src/app");
  await screen.findByLabelText(t("loading"));
  sweep();
  await app.unmount();
});

test("each tab and the community sheet", async () => {
  await home();
  sweep();
  await press("North Band");
  await header(t("switchCommunity"));
  sweep();
  await press(t("cancel"));
  for (const [path, title] of [
    ["/rides", "upcomingEvents"],
    ["/pass", "passesTitle"],
    ["/alerts", "alertsIntroTitle"],
    ["/account", "tabAccount"],
  ] as const) {
    await go(path);
    await header(t(title));
    sweep();
  }
});

// ---- Alerts ----

const ALERTS = {
  settings: { push: true, email: true, text: false, textCriticalOnly: true, reminderPush: true, reminderEmail: false, reminderText: false },
  thisPhone: { alertsOn: true },
  serverReady: true,
  recent: [{ type: "driver_arriving", channel: "push", status: "accepted", at: "2026-12-20T18:30:00.000Z" }],
};

async function alertsTab(shows: string) {
  await home();
  await go("/alerts");
  await header(shows);
}

/** Like the real server: once told to forget the token, it says alerts are off. */
const forgetsToken = () => {
  routes["/api/v1/devices/current/push-token"] = () => {
    routes["/api/v1/alert-settings"] = () => ok({ ...ALERTS, thisPhone: { alertsOn: false } });
    return ok({ device: {} });
  };
};

test("Alerts before the person was asked, with its switches and recent alerts", async () => {
  await alertsTab(t("alertsIntroTitle"));
  await screen.findByRole("switch", { name: t("switchEmail") });
  await header("Driver Update");
  sweep();
});

test.each(["granted", "undetermined"] as const)("Alerts with no community, permission %s", async (permission) => {
  iphone.permission = permission;
  routes["/api/v1/session"] = session([]);
  await renderRouter("./src/app");
  await header(t("noCommunities"));
  await go("/alerts");
  if (permission === "undetermined") await header(t("alertsIntroTitle"));
  // Home behind it has a Check Again of its own.
  else await waitFor(() => expect(within(screen.getByTestId("alerts-scroll")).getByRole("button", { name: t("checkAgain") })).toBeTruthy());
  sweep();
});

test("Alerts turned off in Settings, with its switches and recent alerts", async () => {
  iphone.permission = "denied";
  forgetsToken();
  await alertsTab(t("alertsDeniedTitle"));
  await screen.findByRole("switch", { name: t("switchEmail") });
  await header("Driver Update");
  expect(screen.queryByText(t("alertsMayStillCome"))).toBeNull();
  sweep();
});

test("Alerts turned off with the server not told", async () => {
  iphone.permission = "denied";
  await alertsTab(t("alertsDeniedTitle"));
  await screen.findByText(t("alertsMayStillCome"));
  sweep();
});

test("Alerts on, with its switches, a test sent and recent alerts, then switched off", async () => {
  iphone.permission = "granted";
  await alertsTab(t("alertsOnTitle"));
  await header("Driver Update");
  await press(t("sendTestAlert"));
  await screen.findByText(t("testAlertSent"));
  sweep();
  forgetsToken();
  await fireEvent.press(screen.getByRole("switch", { name: t("alertsThisPhone") }));
  await header(t("alertsOffTitle"));
  sweep();
});

test("Alerts with nothing recent, a server that isn't ready and a refused change", async () => {
  iphone.permission = "granted";
  routes["/api/v1/alert-settings"] = () => ok({ ...ALERTS, serverReady: false, recent: [] });
  await alertsTab(t("alertsOnTitle"));
  await screen.findByText(t("noRecentAlerts"));
  sweep();
  routes["/api/v1/alert-settings"] = refusal;
  await fireEvent.press(screen.getByRole("switch", { name: t("switchEmail") }));
  await screen.findAllByText("Not You.");
  sweep();
});

test("Alerts that aren't arriving", async () => {
  iphone.permission = "granted";
  routes["/api/v1/alert-settings"] = () => ok({ ...ALERTS, thisPhone: { alertsOn: false } });
  await alertsTab(t("alertsNotArriving"));
  sweep();
});

test("Alerts on a device that can't have them", async () => {
  iphone.permission = "granted";
  iphone.environment = null;
  iphone.releaseType = 1;
  await alertsTab(t("alertsNoDevice"));
  sweep();
});

test("Alerts while the settings are still loading", async () => {
  iphone.permission = "granted";
  const answering = global.fetch;
  global.fetch = jest.fn((url: string, init?: RequestInit) =>
    url.endsWith("/api/v1/alert-settings") ? new Promise<Response>(() => {}) : answering(url, init),
  ) as unknown as typeof fetch;
  await alertsTab(t("alertsChecking"));
  sweep();
});

test("Alerts when this iPhone's switch can't be read", async () => {
  iphone.permission = "granted";
  const store = jest.requireMock("expo-secure-store") as { getItemAsync: jest.Mock };
  const read = store.getItemAsync.getMockImplementation()!;
  store.getItemAsync.mockImplementation(async (key: string) => {
    if (key === "bandwagon.alertsOff") throw new Error("Keychain");
    return read(key);
  });
  try {
    await home();
    await go("/alerts");
    await screen.findByRole("button", { name: t("tryAgain") });
    sweep();
  } finally {
    store.getItemAsync.mockImplementation(read);
  }
});

test.each([
  ["youAreOffline", offline],
  ["notAvailable", unavailable],
] as const)("Alerts when the settings end at %s", async (title, failure) => {
  iphone.permission = "granted";
  routes["/api/v1/alert-settings"] = failure;
  await alertsTab(t(title));
  sweep();
});

// ---- Rides ----

const person = (id: string, displayName: string, actingFor = false) => ({
  id,
  displayName,
  isSelf: id === "p",
  actingFor,
  mayDo: actingFor ? (["request_rides"] as const).slice() : [],
});
const RIDES = overview({
  people: [person("p", "Test Person"), person("h", "Helped Child", true)],
  events: DASHBOARD.events,
  rides: DASHBOARD.rides,
  requests: [
    request("q", "pending_approval", {
      needsApproval: true,
      pickupArea: "Test Town",
      offers: [{ id: "o", driverName: "Dana Driver", status: "offered", seatsOffered: 2, proposedPickupAt: soon() }],
    }),
    request("empty", "open"),
  ],
});
const RIDES_WITH_CHILD = overview({ events: DASHBOARD.events, people: [person("k", "Test Child")] });
const refusal = (): Reply => ({ status: 403, body: { error: { code: "not_allowed", message: "Not You." } } });

async function ridesTab(dashboard = RIDES) {
  routes["/api/v1/dashboard"] = () => ok({ dashboard });
  await renderRouter("./src/app");
  await screen.findByTestId("home-scroll");
  await go("/rides");
  await header(t("upcomingEvents"));
}

test("Rides with requests and rides, with nothing, and its Drive view", async () => {
  await ridesTab();
  sweep();
  await press(t("drive"));
  await header(t("driverSetupTitle"));
  sweep();
});

const DRIVING = overview({
  rides: [ride("d", soon(), "confirmed", { role: "driver" })],
  openRequests: [
    openRequest("new", { eventStartsAt: soon(), requestedPickupAt: soon() }),
    openRequest("mine", { eventTitle: "Other Game", myOffer: { id: "f", seatsOffered: 2 } }),
  ],
  driver: { ready: true, seatCapacity: 4 },
});
const notReady = (setupUrl?: string) => overview({ driver: { ready: false, seatCapacity: null, setupUrl } });

test.each([
  ["with rides and requests", DRIVING, "Away Game"],
  ["with nothing", overview({ driver: { ready: true, seatCapacity: null } }), t("noDrives")],
  ["before driver setup", notReady("https://bandwagon.club/app/driver"), t("openDriverSetup")],
  ["before driver setup, with nowhere to go", notReady(), t("driverSetupText")],
])("Drive %s", async (_name, dashboard, shows) => {
  await ridesTab(dashboard);
  await press(t("drive"));
  await screen.findByText(shows);
  sweep();
});

test("offering a ride, and refused", async () => {
  await ridesTab(DRIVING);
  await go("/rides/offer/new");
  await screen.findByLabelText(t("offerNote"));
  sweep();
  await press(t("addPickupTime"));
  await screen.findByTestId("pickup-picker");
  sweep();
  routes["/api/v1/ride-requests/new/offers"] = refusal;
  await press(t("offerRide"));
  await screen.findByText("Not You.");
  sweep();
});

test.each([
  ["already offered on", DRIVING, "mine", "You Offered 2 Seats"],
  ["that's gone", DRIVING, "gone", t("requestGone")],
  ["before driver setup", notReady("https://bandwagon.club/app/driver"), "new", t("driverSetupText")],
])("the offer screen for a request %s", async (_name, dashboard, id, shows) => {
  await ridesTab(dashboard);
  await go(`/rides/offer/${id}`);
  await screen.findByText(shows);
  sweep();
});

const ENDED = { position: null, status: "cancelled", endReason: "ride_cancelled" } as const;
const LINES = overview({
  people: [person("p", "Test Person"), person("k", "Test Child")],
  events: DASHBOARD.events,
  carpools: [
    carpool("open", { eventTitle: "Band Practice", eventStartsAt: DASHBOARD.events[0].startsAt, remainingSeats: 2 }),
    carpool("full", { waitlistLength: 2 }),
    carpool("closed", { waitlistsEnabled: false }),
  ],
  waitlists: [
    place("offer", { status: "offered", standbyOfferExpiresAt: soon() }),
    place("late", { status: "offered", standbyOfferExpiresAt: "2020-01-01T00:00:00.000Z" }),
    place("waiting", { awaitingApproval: true }),
    place("over", ENDED),
  ],
});

test("Rides with carpools and places in line, and a refusal", async () => {
  routes["/api/v1/waitlist-entries/offer/standby"] = refusal;
  await ridesTab(LINES);
  sweep();
  await press(t("takeSeatFor").replace("{name}", "Test Child").replace("{ride}", "the Ride to Away Game"));
  await screen.findByText("Not You.");
  sweep();
});

test("a driver's ride with people waiting", async () => {
  const waitlist = [{ id: "a", passengerName: "Sam Sample", seatsNeeded: 1, position: 1, status: "waiting" as const, pickupArea: "Test Town" }];
  await ridesTab(overview({ rides: [ride("d", soon(), "confirmed", { role: "driver", waitlist })] }));
  await go("/rides/ride/d");
  await header(t("driverWaitingTitle"));
  sweep();
});

test("Rides with nothing to show", async () => {
  await ridesTab(overview());
  sweep();
});

test("Rides with no community", async () => {
  routes["/api/v1/session"] = session([]);
  await renderRouter("./src/app");
  await header(t("noCommunities"));
  await go("/rides");
  await screen.findByTestId("rides-scroll");
  sweep();
});

test.each([
  ["youAreOffline", offline],
  ["notAvailable", unavailable],
] as const)("the ride screens showing %s", async (title, failure) => {
  routes["/api/v1/dashboard"] = failure;
  await renderRouter("./src/app");
  await header(t(title));
  for (const [path, testID] of [
    ["/rides", "rides-scroll"],
    ["/rides/ask", "ask-scroll"],
    ["/rides/offer/o", "offer-scroll"],
    ["/rides/request/q", "request-scroll"],
    ["/rides/ride/d", "ride-scroll"],
  ]) {
    await go(path);
    await screen.findByTestId(testID);
    sweep();
  }
});

test("a ride on its day: the driver's, with its addresses, refusals and the website step", async () => {
  const RIDE = ride("d", soon(), "arrived", {
    role: "driver",
    passengerNames: ["Test Child"],
    pickupVerificationRequired: true,
    pickupLocationId: "l1",
    dropoffLocationId: "l2",
    nextStatuses: ["picked_up", "no_show", "cancelled"],
  });
  jest.spyOn(Linking, "canOpenURL").mockResolvedValue(true);
  routes["/api/v1/locations/l1/view"] = () => ok({ location: { label: "Home", address: "1 Test Way" } });
  routes["/api/v1/locations/l2/view"] = refusal;
  routes["/api/v1/rides/d/status"] = refusal;
  await ridesTab(overview({ rides: [RIDE] }));
  await go("/rides/ride/d");
  await screen.findByRole("button", { name: t("stepPickedUp") });
  sweep();
  await press(t("showPickupAddress"));
  await screen.findByRole("button", { name: t("openInGoogleMaps") });
  await press(t("showDropoffAddress"));
  await screen.findByText("Not You.");
  await press(t("stepPickedUp"));
  await screen.findByText(t("confirmOnWebsite"));
  sweep();
});

test.each([
  ["with seats to change", "driver", t("saveSeats")],
  ["from the rider's side", "rider", t("riderConfirmed")],
] as const)("a ride %s", async (_name, role, shows) => {
  await ridesTab(overview({ rides: [ride("d", soon(), "confirmed", { role, seatsTotal: role === "driver" ? 4 : null, nextStatuses: ["cancelled"] })] }));
  await go("/rides/ride/d");
  await screen.findByText(shows);
  sweep();
});

test("a ride that's gone", async () => {
  await ridesTab();
  await go("/rides/ride/gone");
  await screen.findByText(t("rideGone"));
  sweep();
});

test("asking for a ride, for the family and for a helped child, and refused", async () => {
  await ridesTab();
  await go("/rides/ask");
  await screen.findByLabelText(t("dropoffAddress"));
  // Nobody is chosen yet.
  sweep();
  await press("Helped Child");
  sweep();
  await press(t("addPickupTime"));
  await screen.findByTestId("pickup-picker");
  sweep();
  routes["/api/v1/ride-requests"] = refusal;
  await press(t("askForRide"));
  await screen.findByText("Not You.");
  sweep();
});

test("asking for a ride when there's nobody to ask for", async () => {
  await ridesTab(overview());
  await go("/rides/ask");
  await screen.findByText(t("nobodyToAsk"));
  sweep();
});

test("a request with offers, without any, and gone", async () => {
  await ridesTab();
  for (const [id, shows] of [
    ["q", "Dana Driver"],
    ["empty", t("noOffers")],
    ["gone", t("requestGone")],
  ]) {
    await go(`/rides/request/${id}`);
    await screen.findByText(shows);
    sweep();
  }
});

test.each([
  ["youAreOffline", offline],
  ["notAvailable", unavailable],
] as const)("Home showing %s", async (title, failure) => {
  routes["/api/v1/dashboard"] = failure;
  await renderRouter("./src/app");
  await header(t(title));
  sweep();
});

test("Home with no community", async () => {
  routes["/api/v1/session"] = session([]);
  await renderRouter("./src/app");
  await header(t("noCommunities"));
  sweep();
});

test("each Account screen", async () => {
  await home();
  for (const [path, shows] of [
    ["/account/phones", "iPhone 12"],
    ["/account/passkeys", t("passkeysText")],
    ["/account/privacy", t("downloadDataText")],
    ["/account/about", t("builtBy")],
    ["/account/delete", t("deleteAccountText")],
  ]) {
    await go(path);
    await screen.findByText(shows);
    sweep();
  }
});

test("Account when Face ID Lock can't be turned off", async () => {
  mockStore.set("bandwagon.faceIdLock", "on");
  const faceId = jest.requireMock("expo-local-authentication").authenticateAsync as jest.Mock;
  faceId.mockResolvedValueOnce({ success: true });
  await home();
  await go("/account");
  await fireEvent.press(await screen.findByRole("switch", { name: t("faceIdLock") }));
  await screen.findByText(t("lockStillOn"));
  sweep();
});

test("Passkeys when Face ID can't be used", async () => {
  routes["/api/v1/passkeys/options"] = () => ok({ flowId: "flow", options: { challenge: "c" } });
  const { create } = jest.requireMock("react-native-passkeys") as { create: jest.Mock };
  create.mockRejectedValueOnce(Object.assign(new Error("Biometrics must be enabled"), { code: "ERR_BIOMETRIC" }));
  await home();
  await go("/account/passkeys");
  await press(t("addPasskey"));
  await screen.findByText(t("passkeyNeedsFaceId"));
  sweep();
});

test("About in a build that talks to staging", async () => {
  mockServer = "https://staging.bandwagon.club";
  await home();
  await go("/account/about");
  await screen.findByText("Server: staging.bandwagon.club");
  sweep();
});

test.each([
  ["youAreOffline", offline],
  ["notAvailable", unavailable],
] as const)("an Account list showing %s", async (title, failure) => {
  routes["/api/v1/devices"] = failure;
  await home();
  await go("/account/phones");
  await header(t(title));
  sweep();
});

test.each([
  ["blocked", account([], [BLOCKER]), "Transfer ownership first. (North Band)"],
  ["scheduled", account([deletion("scheduled")], []), t("cancelDeletion")],
  ["scheduled and blocked", account([deletion("blocked")], [BLOCKER]), "Transfer ownership first. (North Band)"],
  ["being processed", account([deletion("processing")], []), t("deletionProcessing")],
])("Delete My Account, %s", async (_name, answer, shows) => {
  routes["/api/v1/account"] = answer;
  await home();
  await go("/account/delete");
  await screen.findByText(shows);
  sweep();
});

test("a screen that breaks shows Something Went Wrong, reports its route once and recovers", async () => {
  // React logs every error a boundary catches.
  jest.spyOn(console, "error").mockImplementation(() => {});
  await home();
  mockBroken = true;
  await go("/rides");
  await header(t("problemTitle"));
  sweep();
  const reports = () => (global.fetch as jest.Mock).mock.calls.filter(([url]) => url.endsWith("/client-errors"));
  await waitFor(() => expect(reports()).toHaveLength(1));
  expect(JSON.parse(reports()[0][1].body)).toMatchObject({ screen: "(app)/rides", message: "Rides broke" });

  mockBroken = false;
  await press(t("tryAgain"));
  // The app starts over on Home.
  await go("/rides");
  await header(t("upcomingEvents"));
});

test("a screen that breaks behind the lock stays behind it", async () => {
  jest.spyOn(console, "error").mockImplementation(() => {});
  mockStore.set("bandwagon.faceIdLock", "on");
  const listeners: ((state: string) => void)[] = [];
  jest.spyOn(AppState, "addEventListener").mockImplementation(((_type: string, listener: (state: string) => void) => {
    listeners.push(listener);
    return { remove: () => {} };
  }) as never);
  const unlock = jest.requireMock("expo-local-authentication").authenticateAsync as jest.Mock;
  unlock.mockResolvedValueOnce({ success: true });
  await home();
  mockBroken = true;
  await go("/rides");
  await header(t("problemTitle"));

  let now = Date.now();
  jest.spyOn(Date, "now").mockImplementation(() => now);
  await act(async () => listeners.forEach((listener) => listener("background")));
  now += 60_000;
  await act(async () => listeners.forEach((listener) => listener("active")));
  await header(t("locked"));
  // The lock is drawn after the screens, so over them, and the account isn't drawn at all.
  const order = nodes(drawn()).map((node) => node.props.testID);
  expect(order.indexOf("lock-screen")).toBeGreaterThan(order.indexOf("error-scroll"));
  expect(screen.queryByText("Band Practice", { includeHiddenElements: true })).toBeNull();
  sweep();
});

// ---- Every Other Ride State ----

test("the screens are drawn in the color scheme being swept", async () => {
  await ridesTab();
  const behind = nodes(drawn()).find((node) => node.children.some((child) => typeof child !== "string" && child.props.testID === "rides-scroll"));
  const background = flat(behind?.props.style).backgroundColor;
  expect(background).toBe(mockScheme === "dark" ? "#071a33" : "#fffaf0");
});

const STATUSES = ["confirmed", "driver_en_route", "arrived", "picked_up", "completed", "cancelled", "no_show"] as const;
const DRIVER_MAY = {
  confirmed: ["driver_en_route", "no_show", "cancelled"],
  driver_en_route: ["arrived", "cancelled"],
  arrived: ["picked_up", "no_show", "cancelled"],
  picked_up: ["completed", "cancelled"],
  completed: [],
  cancelled: [],
  no_show: [],
} as const;
const RIDER_MAY: Record<string, "cancelled"[]> = { confirmed: ["cancelled"], driver_en_route: ["cancelled"], arrived: ["cancelled"] };

test.each(STATUSES.flatMap((status) => [["driver", status] as const, ["rider", status] as const]))(
  "a %s's ride that is %s, in the list and on its own screen",
  async (role, status) => {
    const nextStatuses = role === "driver" ? [...DRIVER_MAY[status]] : (RIDER_MAY[status] ?? []);
    const RIDE = ride("d", soon(), status, { role, nextStatuses, passengerNames: ["Test Child"], seatsTotal: role === "driver" ? 4 : null });
    await ridesTab(overview({ rides: [RIDE] }));
    sweep();
    await go("/rides/ride/d");
    await screen.findByText("Riding: Test Child");
    sweep();
  },
);

test("the seat stepper after a change, and at the most seats", async () => {
  await ridesTab(overview({ rides: [ride("d", soon(), "confirmed", { role: "driver", seatsTotal: 11 })] }));
  await go("/rides/ride/d");
  await header(t("totalSeats"));
  await press(t("moreSeats"));
  expect(screen.getByRole("button", { name: t("moreSeats") })).toBeDisabled();
  expect(screen.getByRole("button", { name: t("saveSeats") })).toBeEnabled();
  sweep();
});

test("a revealed address on an iPhone without Google Maps, and one that can't be asked for offline", async () => {
  jest.spyOn(Linking, "canOpenURL").mockResolvedValue(false);
  routes["/api/v1/locations/l1/view"] = () => ok({ location: { label: "Home", address: "1 Test Way" } });
  routes["/api/v1/locations/l2/view"] = offline;
  await ridesTab(overview({ rides: [ride("d", soon(), "confirmed", { pickupLocationId: "l1", dropoffLocationId: "l2" })] }));
  await go("/rides/ride/d");
  await press(t("showPickupAddress"));
  await screen.findByRole("button", { name: t("openInAppleMaps") });
  await press(t("showDropoffAddress"));
  await screen.findByText(t("youAreOffline"));
  expect(screen.queryByRole("button", { name: t("openInGoogleMaps") })).toBeNull();
  sweep();
});

test("Drive for someone no longer ready who still has a ride to drive", async () => {
  await ridesTab(overview({ rides: DRIVING.rides, driver: { ready: false, seatCapacity: null, setupUrl: "https://bandwagon.club/app/driver" } }));
  await press(t("drive"));
  await header(t("drivingTitle"));
  await header(t("driverSetupTitle"));
  sweep();
});

test("a full carpool the family already rides in and already waits for, and a helped child's matched request", async () => {
  await ridesTab(
    overview({
      people: [person("p", "Test Person"), person("h", "Helped Child", true)],
      rides: [ride("full", soon(), "confirmed", { remainingSeats: 0 })],
      requests: [request("m", "matched", { passengerPersonId: "h", passengerName: "Helped Child" })],
      carpools: [carpool("full")],
      waitlists: [place("w", { rideId: "full", passengerPersonId: "p", passengerName: "Test Person" })],
    }),
  );
  await screen.findByText(t("familyAlreadyRides"));
  await screen.findByText(t("alreadyInLine"));
  sweep();
});

test("the ride screens while they're still loading", async () => {
  routes["/api/v1/dashboard"] = () => ok({ dashboard: DASHBOARD });
  const answer = global.fetch;
  global.fetch = jest.fn((url: string, init?: RequestInit) =>
    url.endsWith("/dashboard") ? new Promise<Response>(() => {}) : answer(url, init),
  ) as unknown as typeof fetch;
  const app = await renderRouter("./src/app");
  await screen.findByTestId("home-scroll");
  for (const [path, testID] of [
    ["/rides", "rides-scroll"],
    ["/rides/ask", "ask-scroll"],
    ["/rides/offer/o", "offer-scroll"],
    ["/rides/request/q", "request-scroll"],
    ["/rides/ride/d", "ride-scroll"],
  ]) {
    await go(path);
    await screen.findByTestId(testID);
    sweep();
  }
  await app.unmount();
});

// ---- Ride Pass ----

async function passScreen(answer: () => Reply) {
  routes["/api/v1/rides/r1/passes"] = answer;
  await home();
  await go("/pass/show/r1");
  await screen.findByTestId("pass-show-scroll");
}

test("Pass with no rides to show one for, and with no community", async () => {
  await ridesTab(overview());
  await go("/pass");
  await screen.findByText(t("noPasses"));
  sweep();
  await screen.unmount();
  routes["/api/v1/session"] = session([]);
  await renderRouter("./src/app");
  await header(t("noCommunities"));
  await go("/pass");
  await screen.findByTestId("pass-scroll");
  sweep();
});

test("Pass with rides to show a pass for, below the riders the person drives", async () => {
  routes["/api/v1/ride-passes/riders"] = () => ok({ rides: DRIVES });
  const mine = ride("r", soon(), "confirmed", { passengerNames: ["Sam Sample", "Pat Sample"] });
  await ridesTab(overview({ rides: [mine, ride("n", null, "driver_en_route", { eventTitle: null })] }));
  await go("/pass");
  await header(t("yourRiders"));
  await header(t("passesTitle"));
  await screen.findByText("Riding: Sam Sample, Pat Sample");
  sweep();
});

test.each([
  ["to scan, beside one that's used", ridePasses([pass("Sam Sample"), usedPass("Pat Sample")]), "passHow"],
  ["to scan, with another rider's to show", ridePasses([pass("Sam Sample"), pass("Pat Sample")], {}, true), "passHow"],
  ["for two riders who are both in", ridePasses([usedPass("Sam Sample"), usedPass("Pat Sample")]), "passCheckedIn"],
  ["before the driver is on the way", ridePasses([pass("Sam Sample")], { status: "confirmed" }), "passNotYet"],
  ["once its ride is over", ridePasses([pass("Sam Sample", { code: null, qr: null })], { status: "completed" }), "passRideOver"],
  ["where passes are off", ridePasses([]), "passesOff"],
] as const)("a pass %s", async (_name, answer, shows) => {
  await passScreen(() => ok(answer));
  await screen.findAllByText(t(shows));
  sweep();
});

test("a pass before it turns on", async () => {
  await passScreen(() => ok(ridePasses([pass("Sam Sample")], { opensAt: "2099-01-01T12:00:00.000Z" })));
  await screen.findByText(/^Your Pass Turns On at .+\.$/);
  sweep();
});

test("two riders' passes, with the second one opened and then in", async () => {
  await passScreen(() => ok(ridePasses([pass("Sam Sample"), pass("Pat Sample")], {}, true)));
  await press("Show Pat Sample's Pass");
  await screen.findByLabelText("Ride Pass for Pat Sample");
  sweep();
  routes["/api/v1/rides/r1/passes/status"] = () => ok(passesStatus(ridePasses([pass("Sam Sample"), usedPass("Pat Sample")])));
  await act(async () => void jest.advanceTimersByTime(5000));
  await screen.findByLabelText("Ride Pass for Sam Sample");
  sweep();
});

test("a pass whose status can't be asked for offline", async () => {
  const answer = ridePasses([pass("Sam Sample")]);
  routes["/api/v1/rides/r1/passes/status"] = offline;
  await passScreen(() => ok(answer));
  await screen.findByText(t("passHow"));
  await act(async () => void jest.advanceTimersByTime(5000));
  await screen.findByText(t("passWontTurnOffline"));
  sweep();
  routes["/api/v1/rides/r1/passes/status"] = unavailable;
  await act(async () => void jest.advanceTimersByTime(5000));
  await screen.findByText(t("passWontTurnUnavailable"));
  sweep();
  routes["/api/v1/rides/r1/passes/status"] = () => ok(passesStatus(ridePasses([usedPass("Sam Sample")])));
  await act(async () => void jest.advanceTimersByTime(5000));
  await screen.findByText(t("passCheckedIn"));
  sweep();
});

test.each([
  ["youAreOffline", offline, t("youAreOffline")],
  ["notAvailable", unavailable, t("notAvailable")],
  ["the server's refusal", refusal, "Not You."],
] as const)("a pass that ends at %s", async (_name, failure, shows) => {
  await passScreen(failure);
  await screen.findByText(shows);
  sweep();
});

// ---- Riders to Check In ----

const DRIVES = [
  drive([rider("Sam Sample"), rider("Pat Sample", { needsPass: true }), rider("Kim Sample", { checkedInAt: "2026-01-05T18:00:00.000Z" })]),
  drive([rider("Lee Sample")], { rideId: "d2", title: "Home Game", status: "confirmed" }),
];
const SCAN = "/api/v1/ride-passes/scan";

async function ridersTab() {
  routes["/api/v1/ride-passes/riders"] = () => ok({ rides: DRIVES });
  await home();
  await go("/pass");
  await header(t("yourRiders"));
}

test("Your Riders, offline, and Check Off going out, failing and refused", async () => {
  await ridersTab();
  sweep();
  const path = "/api/v1/rides/d1/riders/Sam-Sample/check-in";
  routes[path] = offline;
  await press("Check Off Sam Sample");
  await screen.findByText("Check Off Sam Sample?");
  sweep();
  await act(async () => void jest.advanceTimersByTime(1000));
  await press("Yes, Check Off");
  await header(t("checkInUnsure"));
  sweep();
  routes[path] = () => ok({ result: "refused", message: "Not This One." });
  await press(t("tryAgain"));
  await header(t("scanStop"));
  sweep();
  await press(t("backToRiders"));
  routes[path] = () => ok(checkIn("Sam Sample"));
  await press("Check Off Sam Sample");
  await act(async () => void jest.advanceTimersByTime(1000));
  await press("Yes, Check Off");
  await header(t("scanCheckedIn"));
  sweep();
  await press(t("backToRiders"));
  routes["/api/v1/ride-passes/riders"] = offline;
  await act(async () => screen.getByTestId("pass-scroll").props.refreshControl.props.onRefresh());
  await screen.findByText(t("youAreOffline"));
  sweep();
});

test("a driver whose riders can't be read", async () => {
  routes["/api/v1/ride-passes/riders"] = unavailable;
  await ridesTab(overview({ rides: [ride("d", soon(), "arrived", { role: "driver" })] }));
  await go("/pass");
  await header(t("notAvailable"));
  sweep();
});

test("a pass and the pickup check while they're still loading", async () => {
  routes["/api/v1/rides/r1/passes"] = routes["/api/v1/rides/d1/pickup-check"] = () => new Promise(() => {}) as never;
  await home();
  await go("/pass/show/r1");
  await screen.findByLabelText(t("loading"));
  sweep();
  await go("/pass/check/d1");
  await screen.findByTestId("check-scroll");
  sweep();
});

test("the scanner before the camera, scanning and sending", async () => {
  await ridersTab();
  await press(t("scanRiders"));
  await screen.findByRole("button", { name: t("startScanning") });
  sweep();
  await press(t("startScanning"));
  await screen.findByText(t("scanAim"));
  sweep();
  routes[SCAN] = () => new Promise(() => {}) as never;
  await act(async () => camera.read("code"));
  await screen.findByLabelText(t("loading"));
  sweep();
});

test("the scanner with the camera stopped, and with it turned off", async () => {
  await ridersTab();
  await press(t("scanRiders"));
  await fireEvent.press(await screen.findByRole("button", { name: t("startScanning") }));
  await screen.findByText(t("scanAim"));
  await act(async () => camera.fail());
  await screen.findByText(t("cameraStopped"));
  sweep();
  camera.permission = "denied";
  await press(t("startScanning"));
  await header(t("cameraOffTitle"));
  sweep();
});

test.each([
  ["checked in", () => ok(checkIn("Sam Sample", { ridersLeft: 2 })), "scanCheckedIn"],
  ["checked in, with everyone in", () => ok(checkIn("Sam Sample")), "scanCheckedIn"],
  ["already in", () => ok(checkIn("Sam Sample", { result: "already" })), "scanAlready"],
  ["refused", () => ok({ result: "refused", message: "Not This One." }), "scanStop"],
  ["with no answer", offline, "checkInUnsure"],
] as const)("a scan that ends %s", async (_name, answer, shows) => {
  routes[SCAN] = answer;
  await ridersTab();
  await press(t("scanRiders"));
  await fireEvent.press(await screen.findByRole("button", { name: t("startScanning") }));
  await screen.findByText(t("scanAim"));
  await act(async () => camera.read("code"));
  await header(t(shows));
  sweep();
});

// ---- The Pickup Check and Wallet ----

const CHECK = "/api/v1/rides/d1/pickup-check";

test("Verify Pickup on a ride and on Your Riders", async () => {
  routes[CHECK] = () => ok({ pickupCheck: pickupCheck(null) });
  const riders = [rider("Pat Sample", { needsPass: true }), rider("Lee Sample", { needsPass: true })];
  routes["/api/v1/ride-passes/riders"] = () => ok({ rides: [drive(riders)] });
  await ridesTab(overview({ rides: [ride("d1", soon(), "arrived", { role: "driver", pickupVerificationRequired: true })] }));
  await go("/rides/ride/d1");
  await screen.findByRole("button", { name: t("verifyPickup") });
  sweep();
  await go("/pass");
  await screen.findByRole("button", { name: "Verify Pickup for Pat Sample" });
  expect(screen.queryByRole("button", { name: "Verify Pickup for Lee Sample" })).toBeNull();
  sweep();
});

test.each([
  ["before it's started", pickupCheck(null), t("startPickupCheck")],
  ...["Blue", "Pink", "Green", "Orange", "Purple", "Yellow", "Teal"].map((color) => [`in ${color}`, pickupCheck({ color }), t("yesItMatches")] as const),
  ["the other side confirmed", pickupCheck({ status: "passenger_confirmed", theyConfirmed: true }), t("yesItMatches")],
  ["waiting for the driver", pickupCheck({ myRole: "rider", iConfirmed: true }), t("waitingForDriver")],
  ["waiting for the rider", pickupCheck({ iConfirmed: true }), t("waitingForRider")],
  ["that's verified, for the driver", pickupCheck({ status: "verified" }), t("pickupCheckOneRider")],
  ["that's verified, for the rider", pickupCheck({ status: "verified", myRole: "rider" }), t("pickupVerified")],
  ["that isn't needed", pickupCheck(null, { required: false }), t("pickupCheckNotNeeded")],
  ["that ran out", pickupCheck({ status: "expired" }), t("startAgain")],
] as const)("the pickup check %s", async (_name, answer, shows) => {
  routes[CHECK] = () => ok({ pickupCheck: answer });
  await home();
  await go("/pass/check/d1");
  await screen.findByText(shows);
  sweep();
});

test("the pickup check with a new one in its place, and its button held", async () => {
  routes[CHECK] = () => ok({ pickupCheck: pickupCheck() });
  routes[`${CHECK}/confirm`] = refusal;
  await home();
  await go("/pass/check/d1");
  await screen.findByRole("button", { name: t("yesItMatches") });
  routes[CHECK] = () => ok({ pickupCheck: pickupCheck({ id: "c2", color: "Green", word: "Kite" }) });
  await press(t("yesItMatches"));
  await screen.findByText("Green Kite");
  await screen.findByText("Not You.");
  expect(screen.getByRole("button", { name: t("yesItMatches") })).toBeDisabled();
  sweep();
});

test("the pickup check with a confirm that didn't go through", async () => {
  routes[CHECK] = () => ok({ pickupCheck: pickupCheck() });
  routes[`${CHECK}/confirm`] = offline;
  await home();
  await go("/pass/check/d1");
  await screen.findByRole("button", { name: t("yesItMatches") });
  await press(t("yesItMatches"));
  await screen.findByText(t("confirmUnheard"));
  sweep();
});

test("the pickup check with a refused confirm, then offline", async () => {
  routes[CHECK] = () => ok({ pickupCheck: pickupCheck() });
  routes[`${CHECK}/confirm`] = refusal;
  await home();
  await go("/pass/check/d1");
  await screen.findByRole("button", { name: t("yesItMatches") });
  await press(t("yesItMatches"));
  await screen.findByText("Not You.");
  sweep();
  routes[CHECK] = offline;
  await act(async () => void jest.advanceTimersByTime(3000));
  await screen.findByText(t("youAreOffline"));
  sweep();
});

test.each([
  ["youAreOffline", offline, t("youAreOffline")],
  ["notAvailable", unavailable, t("notAvailable")],
  ["the server's refusal", refusal, "Not You."],
] as const)("a pickup check that ends at %s", async (_name, failure, shows) => {
  routes[CHECK] = failure;
  await home();
  await go("/pass/check/d1");
  await screen.findByText(shows);
  sweep();
});

test("a pass with Add to Apple Wallet, and refused", async () => {
  routes["/api/v1/rides/r1/passes/Sam%20Sample/wallet-link"] = refusal;
  await passScreen(() => ok(ridePasses([pass("Sam Sample")], {}, true)));
  await screen.findByText(t("addToWallet"));
  sweep();
  await press("Add Sam Sample's Pass to Apple Wallet");
  await screen.findByText("Not You.");
  sweep();
  // An address on another host is never opened.
  routes["/api/v1/rides/r1/passes/Sam%20Sample/wallet-link"] = () => ok({ url: "https://example.test/pass", expiresAt: soon() });
  await press("Add Sam Sample's Pass to Apple Wallet");
  await screen.findByText(t("somethingWentWrong"));
  sweep();
});

// ---- Trusted Adults ----

const TRUSTED = {
  canManage: true,
  trustedAdults: [
    { id: "a", name: "Gran Sample", relationshipLabel: "Grandma", status: "active", mayDo: ["request_rides"], allChildren: true, childNames: [], endsAt: soon() },
    { id: "b", name: "Nan Sample", relationshipLabel: null, status: "paused", mayDo: ["approve_rides"], allChildren: false, childNames: ["Test Child"], endsAt: null },
  ],
  invitations: [{ id: "i", contactHint: "o***@example.test", relationshipLabel: null, sentAt: soon(), expiresAt: soon() }],
  familiesHelped: [{ id: "g", householdName: "The Testers", status: "active", mayDo: ["view_ride_details"], endsAt: null }],
};

async function trustedScreen(path: string, testID: string) {
  await home();
  await go(path);
  await screen.findByTestId(testID);
}

test.each([
  ["with everything", TRUSTED, "Gran Sample"],
  ["with nothing", { canManage: true, trustedAdults: [], invitations: [], familiesHelped: [] }, t("noTrustedAdults")],
  ["for someone who manages no household", { ...TRUSTED, canManage: false, trustedAdults: [], invitations: [] }, t("managerOnly")],
])("Trusted Adults %s", async (_name, lists, shows) => {
  routes["/api/v1/trusted-adults"] = () => ok(lists);
  await trustedScreen("/account/trusted-adults", "trusted-scroll");
  await screen.findByText(shows);
  sweep();
});

test.each([
  ["youAreOffline", offline],
  ["notAvailable", unavailable],
] as const)("Trusted Adults showing %s", async (title, failure) => {
  routes["/api/v1/trusted-adults"] = failure;
  await trustedScreen("/account/trusted-adults", "trusted-scroll");
  await header(t(title));
  sweep();
});

test.each([
  ["that went out", true, "i", t("invitationSent")],
  ["whose email failed", false, "i", t("emailNotSent")],
  ["that went out and isn't listed", true, "gone", t("sentNotShown")],
  ["whose email failed and isn't listed", false, null, t("emailNotSentNotShown")],
])("inviting a trusted adult, then an invitation %s", async (_name, emailSent, invitationId, shows) => {
  routes["/api/v1/dashboard"] = () => ok({ dashboard: RIDES_WITH_CHILD });
  await trustedScreen("/account/invite-trusted-adult", "invite-scroll");
  await fireEvent.changeText(screen.getByLabelText(t("theirEmail")), "gran@example.test");
  await fireEvent.press(screen.getByRole("switch", { name: t("mayRequestRides") }));
  await press(t("chosenChildrenChoice"));
  await fireEvent.press(screen.getByRole("switch", { name: "Test Child" }));
  await press(t("addEndDate"));
  await screen.findByTestId("pickup-picker");
  sweep();
  routes["/api/v1/trusted-adults"] = refusal;
  await press(t("sendInvitation"));
  await screen.findByText("Not You.");
  sweep();
  routes["/api/v1/trusted-adults"] = () => ok({ ...TRUSTED, emailSent, invitationId });
  await press(t("sendInvitation"));
  await screen.findByText(shows);
  sweep();
});

test("Trusted Adults who haven't started or have ended, and an invitation with its address hidden", async () => {
  const [adult] = TRUSTED.trustedAdults;
  routes["/api/v1/trusted-adults"] = () =>
    ok({
      ...TRUSTED,
      trustedAdults: [
        { ...adult, id: "n", name: "Later Sample", status: "not_started" },
        { ...adult, id: "e", name: "Past Sample", status: "expired", allChildren: false, childNames: [] },
      ],
      invitations: [{ ...TRUSTED.invitations[0], contactHint: null }],
    });
  await trustedScreen("/account/trusted-adults", "trusted-scroll");
  await screen.findByText(t("hiddenAddress"));
  await screen.findByText(t("trustedNotStarted"));
  await screen.findByText(t("trustedExpired"));
  sweep();
});

test("Trusted Adults while it's still loading", async () => {
  const answer = global.fetch;
  global.fetch = jest.fn((url: string, init?: RequestInit) =>
    url.endsWith("/trusted-adults") ? new Promise<Response>(() => {}) : answer(url, init),
  ) as unknown as typeof fetch;
  await trustedScreen("/account/trusted-adults", "trusted-scroll");
  sweep();
});

/** Not by way of home(), since the overview here may hold no event, or not load at all. */
async function inviteForm() {
  await renderRouter("./src/app");
  await screen.findAllByTestId(/-scroll$/);
  await go("/account/invite-trusted-adult");
  await screen.findByTestId("invite-scroll");
  await screen.findByLabelText(t("theirEmail"));
}

test.each([
  ["with nothing filled in", () => ok({ dashboard: RIDES_WITH_CHILD }), t("needEmail")],
  ["with no children here", () => ok({ dashboard: overview() }), t("noChildrenHere")],
  ["offline", offline, t("youAreOffline")],
  ["not answering", unavailable, t("notAvailable")],
] as const)("the invite form %s", async (_name, dashboard, shows) => {
  routes["/api/v1/dashboard"] = dashboard;
  await inviteForm();
  if (shows !== t("needEmail")) await press(t("chosenChildrenChoice"));
  // Home behind it may say the same thing.
  await screen.findAllByText(shows);
  sweep();
});

test("inviting with an end that has passed, then cancelling one whose email failed", async () => {
  routes["/api/v1/dashboard"] = () => ok({ dashboard: RIDES_WITH_CHILD });
  await inviteForm();
  await fireEvent.changeText(screen.getByLabelText(t("theirEmail")), "gran@example.test");
  await fireEvent.press(screen.getByRole("switch", { name: t("mayRequestRides") }));
  await press(t("allChildrenChoice"));
  await press(t("addEndDate"));
  await fireEvent(screen.getByTestId("pickup-picker"), "valueChange", {}, new Date("2020-01-01T00:00:00Z"));
  await press(t("sendInvitation"));
  await screen.findByText(t("endDatePassed"));
  sweep();

  await press(t("removeEndDate"));
  routes["/api/v1/trusted-adults"] = () => ok({ ...TRUSTED, emailSent: false, invitationId: "i" });
  routes["/api/v1/trusted-adults/invitations/i"] = () => ok({ ...TRUSTED, invitations: [] });
  const alert = jest.spyOn(Alert, "alert").mockImplementation(() => {});
  await press(t("sendInvitation"));
  await press(t("cancelInvitationFor").replace("{name}", "o***@example.test"));
  await act(async () => alert.mock.calls[0][2]!.find((button) => button.style === "destructive")!.onPress!());
  await screen.findByText(t("invitationCancelled"));
  sweep();
});
