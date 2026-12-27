// The Alerts tab: each state, each control, what's sent and what's said.
import { act, fireEvent, renderRouter, screen, waitFor, within } from "expo-router/testing-library";
import { router } from "expo-router";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { AccessibilityInfo, Alert, AppState, Linking } from "react-native";

import type { AlertSettingsResponse } from "../src/api/types";
import { alertChannelWords, alertStatusWords, alertTypeWords } from "../src/components/alerts/RecentAlerts";
import { dateAndTime } from "../src/rides/format";
import { t } from "../src/strings";
import { application, iphone, notifications, TOKEN } from "../test-support/notifications";
import openapi from "./fixtures/openapi.json";

const mockStore = new Map<string, string>();
jest.mock("expo-secure-store", () => ({
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: 6,
  getItemAsync: jest.fn(async (key: string) => mockStore.get(key) ?? null),
  setItemAsync: jest.fn(async (key: string, value: string) => void mockStore.set(key, value)),
  deleteItemAsync: jest.fn(async (key: string) => void mockStore.delete(key)),
}));
jest.mock("expo-application", () => require("../test-support/notifications").application);
jest.mock("../src/session/freshInstall", () => ({ clearIfFreshInstall: async () => {} }));
jest.mock("../src/config", () => ({ apiBaseUrl: () => "https://bandwagon.club" }));
jest.mock("expo-local-authentication", () => ({ authenticateAsync: jest.fn(async () => ({ success: true })) }));
jest.mock("expo-file-system", () => ({ Paths: { cache: "" }, File: class { exists = false; } }));
jest.mock("expo-sharing", () => ({}));
jest.mock("expo-status-bar", () => ({ StatusBar: () => null }));
jest.mock("react-native-passkeys", () => ({}));
jest.mock("@expo/app-integrity", () => ({ isSupported: true }));
jest.mock("../src/reporting/report", () => ({ report: jest.fn() }));

const report = jest.requireMock("../src/reporting/report").report as jest.Mock;
const secureStore = jest.requireMock("expo-secure-store") as { getItemAsync: jest.Mock; setItemAsync: jest.Mock };

const SETTINGS = "/api/v1/alert-settings";
const TEST = "/api/v1/alert-settings/test";
const PUSH_TOKEN = "/api/v1/devices/current/push-token";
const ALERTS_OFF = "bandwagon.alertsOff";

type Reply = { status: number; body: unknown };
type Sent = { method: string; path: string; body: any; community: string | undefined };
let sent: Sent[] = [];
/** What the fake server has. */
let server: {
  settings: AlertSettingsResponse["settings"];
  alertsOn: boolean;
  ready: boolean;
  recent: AlertSettingsResponse["recent"];
  /** False for a server that takes the token and still says alerts are off. */
  keepsTokens: boolean;
};
/** Set to answer one request another way. The key is "METHOD path". */
let routes: Record<string, () => Reply | Promise<Reply>>;
let listeners: Set<(state: string) => void>;

const ok = (body: unknown): Reply => ({ status: 200, body });
const problem = (status: number, code: string, message: string): Reply => ({ status, body: { error: { code, message } } });

const community = (id: string, displayName: string) => ({
  id,
  slug: id,
  displayName,
  primaryHostname: null,
  branding: { communityName: null, tagline: "", welcomeText: null, logoUrl: null, accentColor: "#000000" },
});
let communities = [community("north", "North Band"), community("south", "South Team")];

const settingsAnswer = () =>
  ok({ settings: server.settings, thisPhone: { alertsOn: server.alertsOn }, serverReady: server.ready, recent: server.recent });

const tokenHang = () => new Promise<never>(() => {});
const appleToken = notifications.getDevicePushTokenAsync.getMockImplementation()!;

beforeEach(() => {
  jest.restoreAllMocks();
  iphone.reset();
  iphone.permission = "granted";
  notifications.getDevicePushTokenAsync.mockImplementation(appleToken);
  report.mockClear();
  secureStore.setItemAsync.mockClear();
  secureStore.getItemAsync.mockReset().mockImplementation(async (key: string) => mockStore.get(key) ?? null);
  secureStore.setItemAsync.mockReset().mockImplementation(async (key: string, value: string) => void mockStore.set(key, value));
  mockStore.clear();
  mockStore.set("bandwagon.sessionToken", "session-1");
  communities = [community("north", "North Band"), community("south", "South Team")];
  sent = [];
  server = {
    settings: {
      push: true,
      email: true,
      text: true,
      textCriticalOnly: true,
      reminderPush: true,
      reminderEmail: false,
      reminderText: false,
    },
    alertsOn: false,
    ready: true,
    recent: [],
    keepsTokens: true,
  };
  routes = {};
  listeners = new Set();
  jest.spyOn(AppState, "addEventListener").mockImplementation(((_type: string, listener: (state: string) => void) => {
    listeners.add(listener);
    return { remove: () => listeners.delete(listener) };
  }) as never);
  const defaults: Record<string, (body: any) => Reply> = {
    "GET /api/v1/session": () =>
      ok({ person: { id: "p", displayName: "Test Person", type: "adult" }, householdId: null, communities }),
    "DELETE /api/v1/session": () => ok({ ok: true }),
    "GET /api/v1/dashboard": () =>
      ok({ dashboard: { people: [], events: [], requests: [], rides: [], waitlists: [], carpools: [], openRequests: [], driver: { ready: false, seatCapacity: null } } }),
    [`PUT ${PUSH_TOKEN}`]: () => {
      server.alertsOn = server.keepsTokens;
      return ok({ device: {} });
    },
    [`DELETE ${PUSH_TOKEN}`]: () => {
      server.alertsOn = false;
      return ok({ device: {} });
    },
    [`GET ${SETTINGS}`]: settingsAnswer,
    [`PUT ${SETTINGS}`]: (body) => {
      server.settings = { ...server.settings, ...body };
      return settingsAnswer();
    },
    [`POST ${TEST}`]: () => ok({ sent: true }),
  };
  global.fetch = jest.fn(async (url: string, init: { method: string; headers: Record<string, string>; body?: string }) => {
    const call = {
      method: init.method,
      path: url.replace("https://bandwagon.club", ""),
      body: init.body && JSON.parse(init.body),
      community: init.headers["x-bandwagon-organization"],
    };
    sent.push(call);
    const key = `${call.method} ${call.path}`;
    const reply = routes[key] ? await routes[key]() : defaults[key](call.body);
    return {
      ok: reply.status < 400,
      status: reply.status,
      headers: { get: () => null },
      text: async () => JSON.stringify(reply.body),
    };
  }) as unknown as typeof fetch;
});

const made = (method: string, path: string) => sent.filter((call) => call.method === method && call.path === path);
const settle = () => act(async () => void (await jest.advanceTimersByTimeAsync(20)));
const after = (ms: number) => act(async () => void (await jest.advanceTimersByTimeAsync(ms)));
const change = (state: string) => act(async () => [...listeners].forEach((listener) => listener(state)));
const press = async (name: string) => {
  await fireEvent.press(screen.getByRole("button", { name }));
  await settle();
};
const flip = async (name: string) => {
  await fireEvent.press(screen.getByRole("switch", { name }));
  await settle();
};
const checked = (name: string) => screen.getByRole("switch", { name }).props.accessibilityState.checked;
const header = (name: string) => screen.queryByRole("header", { name });
const button = (name: string) => screen.queryByRole("button", { name });
const words = (name: string) => screen.queryByText(name);

async function open() {
  const app = await renderRouter("./src/app");
  await screen.findByTestId(communities.length ? "home-scroll" : "state-empty-scroll");
  await settle();
  await act(async () => router.navigate("/alerts" as never));
  await settle();
  return app;
}

const SWITCHES = [
  ["push", "switchPush"],
  ["email", "switchEmail"],
  ["text", "switchText"],
  ["textCriticalOnly", "switchTextCriticalOnly"],
  ["reminderPush", "switchReminderPush"],
  ["reminderEmail", "switchReminderEmail"],
  ["reminderText", "switchReminderText"],
] as const;

// ---- Not Asked Yet ----

test("before the person was asked, it says what alerts are for and asks nothing by itself", async () => {
  iphone.permission = "undetermined";
  await open();
  expect(header("Know When Your Driver Is on the Way")).toBeTruthy();
  expect(words(t("alertsIntroText"))).toBeTruthy();
  expect(t("alertsIntroText")).toMatch(/never shows a name or an address/);
  expect(button("Turn On Alerts")).toBeTruthy();
  expect(within(screen.getByTestId("alerts-scroll")).queryAllByRole("switch")).toHaveLength(0);
  expect(button("Send a Test Alert")).toBeNull();
  expect(notifications.requestPermissionsAsync).not.toHaveBeenCalled();
});

test("Turn On Alerts asks once, even on a double tap, then registers and shows the settings", async () => {
  iphone.permission = "undetermined";
  await open();
  let answer = () => {};
  const asked = notifications.requestPermissionsAsync.getMockImplementation()!;
  notifications.requestPermissionsAsync.mockImplementationOnce(
    (request) => new Promise((resolve) => (answer = () => resolve(asked(request)))),
  );
  await press("Turn On Alerts");
  await press("Turn On Alerts");
  await act(async () => answer());
  await settle();
  expect(notifications.requestPermissionsAsync).toHaveBeenCalledTimes(1);
  expect(made("PUT", PUSH_TOKEN).map((call) => call.body)).toEqual([{ token: TOKEN, environment: "production" }]);
  expect(header("Alerts Are On for This iPhone")).toBeTruthy();
  expect(checked("Alerts on This iPhone")).toBe(true);
  expect(button("Send a Test Alert")).toBeTruthy();
});

test("saying no shows how to turn alerts on in Settings", async () => {
  iphone.permission = "undetermined";
  iphone.answer = "denied";
  await open();
  await press("Turn On Alerts");
  expect(header("Alerts Are Turned Off in Settings")).toBeTruthy();
  expect(button("Turn On Alerts")).toBeNull();
  expect(made("PUT", PUSH_TOKEN)).toEqual([]);
});

test("an Apple that never answers frees the tab after 10 seconds", async () => {
  iphone.permission = "undetermined";
  notifications.getDevicePushTokenAsync.mockImplementation(tokenHang);
  await open();
  await press("Turn On Alerts");
  expect(screen.getByRole("switch", { name: "Alerts on This iPhone" }).props.accessibilityState.disabled).toBe(true);
  await after(9_000);
  expect(words("Alerts Could Not Be Turned On. Try Again.")).toBeNull();
  await after(1_100);
  expect(words("Alerts Could Not Be Turned On. Try Again.")).toBeTruthy();
  expect(screen.getByRole("switch", { name: "Alerts on This iPhone" }).props.accessibilityState.disabled).toBe(false);
});

// ---- Turned Off in Settings ----

test("turned off in Settings offers Open Settings and never asks", async () => {
  iphone.permission = "denied";
  const openSettings = jest.spyOn(Linking, "openSettings").mockResolvedValue();
  await open();
  expect(header("Alerts Are Turned Off in Settings")).toBeTruthy();
  expect(words(t("alertsDeniedText"))).toBeTruthy();
  await press("Open Settings");
  expect(openSettings).toHaveBeenCalledTimes(1);
  expect(notifications.requestPermissionsAsync).not.toHaveBeenCalled();
});

test("Settings that won't open says something went wrong", async () => {
  iphone.permission = "denied";
  jest.spyOn(Linking, "openSettings").mockRejectedValue(new Error("no"));
  const alert = jest.spyOn(Alert, "alert").mockImplementation(() => {});
  await open();
  await press("Open Settings");
  expect(alert).toHaveBeenCalledWith(t("somethingWentWrong"));
});

test("a change made in Settings shows on coming back", async () => {
  iphone.permission = "denied";
  await open();
  iphone.permission = "granted";
  await change("active");
  await settle();
  expect(header("Alerts Are On for This iPhone")).toBeTruthy();
  iphone.permission = "denied";
  await change("active");
  await settle();
  expect(header("Alerts Are Turned Off in Settings")).toBeTruthy();
});

// ---- On ----

test("the settings are read for the community on screen", async () => {
  await open();
  expect(made("GET", SETTINGS).map((call) => call.community)).toEqual(["north"]);
  for (const [name, key] of SWITCHES) expect(checked(t(key))).toBe(server.settings[name]);
  expect(header("Recent Alerts")).toBeTruthy();
  expect(words("No Recent Alerts")).toBeTruthy();
});

test.each(SWITCHES)("changing %s sends only that switch and shows the answer", async (name, key) => {
  await open();
  const before = server.settings[name];
  await flip(t(key));
  expect(made("PUT", SETTINGS).map((call) => [call.body, call.community])).toEqual([[{ [name]: !before }, "north"]]);
  expect(checked(t(key))).toBe(!before);
});

test("the switch shows what the server answered, not what was tapped", async () => {
  routes[`PUT ${SETTINGS}`] = settingsAnswer;
  await open();
  await flip("Email");
  expect(checked("Email")).toBe(true);
});

test("a second change waits while one is out", async () => {
  let answer = () => {};
  routes[`PUT ${SETTINGS}`] = () => new Promise<Reply>((resolve) => (answer = () => resolve(settingsAnswer())));
  await open();
  await flip("Email");
  await flip("Email");
  await flip("Texts");
  expect(made("PUT", SETTINGS)).toHaveLength(1);
  expect(screen.getByRole("switch", { name: "Texts" }).props.accessibilityState.disabled).toBe(true);
  await act(async () => answer());
  await settle();
  expect(screen.getByRole("switch", { name: "Texts" }).props.accessibilityState.disabled).toBe(false);
});

test("a refused change says the server's words and leaves the switch as it was", async () => {
  routes[`PUT ${SETTINGS}`] = () => problem(429, "too_many_requests", "Too Many Changes. Wait a Minute.");
  await open();
  await flip("Email");
  expect(words("Too Many Changes. Wait a Minute.")).toBeTruthy();
  expect(checked("Email")).toBe(true);
});

test("Alerts on This iPhone off forgets the token, and on registers it again", async () => {
  await open();
  await flip("Alerts on This iPhone");
  expect(made("DELETE", PUSH_TOKEN)).toHaveLength(1);
  expect(header("Alerts Are Off for This iPhone")).toBeTruthy();
  expect(checked("Alerts on This iPhone")).toBe(false);
  expect(button("Send a Test Alert")).toBeNull();
  expect(header("This iPhone Is Not Getting Alerts Yet")).toBeNull();
  expect(mockStore.has(ALERTS_OFF)).toBe(true);
  const puts = made("PUT", PUSH_TOKEN).length;
  await flip("Alerts on This iPhone");
  expect(made("PUT", PUSH_TOKEN)).toHaveLength(puts + 1);
  expect(header("Alerts Are On for This iPhone")).toBeTruthy();
});

test("switching on with an Apple that never answers gives up after 10 seconds", async () => {
  mockStore.set(ALERTS_OFF, "yes");
  await open();
  // A sign-in clears the switch, so switch it off here.
  if (checked("Alerts on This iPhone")) await flip("Alerts on This iPhone");
  notifications.getDevicePushTokenAsync.mockImplementation(tokenHang);
  await flip("Alerts on This iPhone");
  await after(10_100);
  expect(words("Alerts Could Not Be Turned On. Try Again.")).toBeTruthy();
  expect(screen.getByRole("switch", { name: "Alerts on This iPhone" }).props.accessibilityState.disabled).toBe(false);
});

test("a switch that can't be saved says so", async () => {
  await open();
  secureStore.setItemAsync.mockImplementation(async () => {
    throw new Error("locked keychain");
  });
  await flip("Alerts on This iPhone");
  expect(words(t("somethingWentWrong"))).toBeTruthy();
  expect(screen.getByRole("switch", { name: "Alerts on This iPhone" }).props.accessibilityState.disabled).toBe(false);
});

test("a switch that can't be read says so, and Try Again reads it", async () => {
  secureStore.getItemAsync.mockImplementation(async (key: string) => {
    if (key === ALERTS_OFF) throw new Error("locked keychain");
    return mockStore.get(key) ?? null;
  });
  await open();
  expect(words(t("somethingWentWrong"))).toBeTruthy();
  secureStore.getItemAsync.mockImplementation(async (key: string) => mockStore.get(key) ?? null);
  await press("Try Again");
  expect(header("Alerts Are On for This iPhone")).toBeTruthy();
});

// ---- The Test Alert ----

test("Send a Test Alert sends one, even on a double tap, and says it was sent", async () => {
  const announce = jest.spyOn(AccessibilityInfo, "announceForAccessibility");
  let answer = () => {};
  routes[`POST ${TEST}`] = () => new Promise<Reply>((resolve) => (answer = () => resolve(ok({ sent: true }))));
  await open();
  await press("Send a Test Alert");
  await press("Send a Test Alert");
  await act(async () => answer());
  await settle();
  expect(made("POST", TEST)).toHaveLength(1);
  expect(made("POST", TEST)[0].body).toBeUndefined();
  expect(words("Sent. It Should Arrive in a Moment.")).toBeTruthy();
  expect(announce).toHaveBeenCalledWith("Sent. It Should Arrive in a Moment.");
});

test.each([
  [403, "not_allowed", "Turn On Alerts on This iPhone First"],
  [429, "too_many_requests", "You've sent a few test alerts already. Try again later."],
  [503, "unavailable", "Apple Did Not Accept the Test Alert. Try Again in a Minute."],
])("a test alert refused with %s says the server's words", async (status, code, message) => {
  routes[`POST ${TEST}`] = () => problem(status, code, message);
  await open();
  await press("Send a Test Alert");
  expect(words(message)).toBeTruthy();
  expect(words("Sent. It Should Arrive in a Moment.")).toBeNull();
});

test("what was said about a test goes once the phone's switch is flipped", async () => {
  routes[`POST ${TEST}`] = () => problem(403, "not_allowed", "Turn On Alerts on This iPhone First");
  await open();
  await press("Send a Test Alert");
  await flip("Alerts on This iPhone");
  expect(words("Turn On Alerts on This iPhone First")).toBeNull();
  delete routes[`POST ${TEST}`];
  await flip("Alerts on This iPhone");
  await press("Send a Test Alert");
  await flip("Alerts on This iPhone");
  expect(words("Sent. It Should Arrive in a Moment.")).toBeNull();
});

// ---- The Server Isn't Ready ----

test("a server that can't send yet says so and has no test button", async () => {
  server.ready = false;
  await open();
  expect(words(t("alertsNotReady"))).toBeTruthy();
  expect(button("Send a Test Alert")).toBeNull();
  expect(screen.getByRole("switch", { name: "Push Alerts" })).toBeTruthy();
});

test.each(["undetermined", "denied"] as const)("it says so too while the permission is %s", async (permission) => {
  iphone.permission = permission;
  server.ready = false;
  await open();
  expect(words(t("alertsNotReady"))).toBeTruthy();
});

// ---- A Phone That Can't Have Alerts ----

test("a simulator says alerts aren't available, with the settings still there", async () => {
  iphone.environment = null;
  iphone.releaseType = application.ApplicationReleaseType.SIMULATOR;
  await open();
  expect(header("Alerts Are Not Available on This Device")).toBeTruthy();
  expect(screen.getByRole("switch", { name: "Push Alerts" })).toBeTruthy();
  expect(screen.queryByRole("switch", { name: "Alerts on This iPhone" })).toBeNull();
  expect(button("Send a Test Alert")).toBeNull();
  expect(made("PUT", PUSH_TOKEN)).toEqual([]);
});

test("a phone Apple gives no token says the same", async () => {
  iphone.tokenError = new Error("no entitlement");
  await open();
  expect(header("Alerts Are Not Available on This Device")).toBeTruthy();
  expect(screen.getByRole("switch", { name: "Push Alerts" })).toBeTruthy();
});

// ---- The Phone and the Server Disagree ----

test("a server that forgot the token is told again, once", async () => {
  await open();
  const puts = made("PUT", PUSH_TOKEN).length;
  server.alertsOn = false;
  await change("inactive");
  await act(async () => router.navigate("/home" as never));
  await act(async () => router.navigate("/alerts" as never));
  await settle();
  expect(made("PUT", PUSH_TOKEN)).toHaveLength(puts + 1);
  expect(header("Alerts Are On for This iPhone")).toBeTruthy();
});

test("a server that still says off is told once for each load, and Try Again is offered", async () => {
  server.keepsTokens = false;
  await open();
  expect(header("This iPhone Is Not Getting Alerts Yet")).toBeTruthy();
  expect(header("Alerts Are On for This iPhone")).toBeNull();
  // The sign-in's, then one for this load.
  expect(made("PUT", PUSH_TOKEN)).toHaveLength(2);
  expect(made("GET", SETTINGS)).toHaveLength(2);
  await after(60_000);
  expect(made("PUT", PUSH_TOKEN)).toHaveLength(2);
  server.keepsTokens = true;
  await press("Try Again");
  expect(made("PUT", PUSH_TOKEN)).toHaveLength(3);
  expect(header("Alerts Are On for This iPhone")).toBeTruthy();
  expect(button("Try Again")).toBeNull();
});

test("telling it again gives up after 10 seconds when Apple never answers", async () => {
  server.keepsTokens = false;
  await open();
  notifications.getDevicePushTokenAsync.mockImplementation(tokenHang);
  await press("Try Again");
  await after(10_100);
  expect(words("Alerts Could Not Be Turned On. Try Again.")).toBeTruthy();
  expect(screen.getByRole("button", { name: "Try Again" }).props.accessibilityState.disabled).toBe(false);
});

// ---- Recent Alerts ----

const AT = "2026-12-20T18:30:00.000Z";

test("each recent alert says what it was, how it was sent and when", async () => {
  server.recent = [
    { type: "driver_arriving", channel: "push", status: "accepted", at: AT },
    { type: "reminder_1h", channel: "sms", status: "delivered", at: AT },
    { type: "something_new", channel: "email", status: "something_new", at: AT },
  ];
  await open();
  expect(header("Driver Update")).toBeTruthy();
  expect(header("Ride Reminder")).toBeTruthy();
  expect(header("Alert")).toBeTruthy();
  expect(words("Alert, Sent")).toBeTruthy();
  expect(words("Text, Delivered")).toBeTruthy();
  expect(words("Email, Status Not Known")).toBeTruthy();
  expect(screen.getAllByText(dateAndTime(AT))).toHaveLength(3);
  expect(words("No Recent Alerts")).toBeNull();
  expect(secureStore.setItemAsync).not.toHaveBeenCalled();
  expect(report).not.toHaveBeenCalled();
});

test("every alert type the server can write has its own words", () => {
  const router_ = readFileSync(join(__dirname, "../../web/src/lib/notification-router.ts"), "utf8");
  const table = router_.split("const POLICIES")[1].split("\n};")[0];
  const types = [...table.matchAll(/^ {2}([a-z0-9_]+):\{/gm)].map((found) => found[1]);
  expect(types).toContain("driver_arriving");
  expect(types.length).toBeGreaterThan(15);
  // ride_no_show is sent with no policy of its own.
  for (const type of [...types, "ride_no_show"]) expect([type, alertTypeWords(type)]).not.toEqual([type, "Alert"]);
  expect(alertTypeWords("something_new")).toBe("Alert");
  expect(alertTypeWords("toString")).toBe("Alert");
});

test("every channel in the API document and every status has words", () => {
  const item = (openapi.paths as any)[SETTINGS].get.responses["200"].content["application/json"].schema.properties.recent.items;
  expect(item.properties.channel.enum.map(alertChannelWords)).toEqual(["Alert", "Email", "Text", "Text"]);
  expect(alertChannelWords("pigeon")).toBe("Sent");
  for (const status of [
    "accepted", "failed", "revoked", "reserved", "queued", "sending", "scheduled", "sent", "delivered", "read",
    "undelivered", "canceled", "sandbox_skipped", "blocked_org_cap",
  ]) {
    expect([status, alertStatusWords(status)]).not.toEqual([status, "Status Not Known"]);
  }
  expect(alertStatusWords("toString")).toBe("Status Not Known");
});

// ---- Loading and Dropping ----

test("a list that can't load offers Try Again", async () => {
  routes[`GET ${SETTINGS}`] = () => problem(503, "unavailable", "Not open.");
  await open();
  expect(header(t("notAvailable"))).toBeTruthy();
  delete routes[`GET ${SETTINGS}`];
  await press("Try Again");
  expect(screen.getByRole("switch", { name: "Push Alerts" })).toBeTruthy();
});

test("with no community the phone's own switch still works", async () => {
  communities = [];
  await open();
  expect(header("Alerts Are On for This iPhone")).toBeTruthy();
  const tab = within(screen.getByTestId("alerts-scroll"));
  expect(tab.getByRole("header", { name: t("noCommunities") })).toBeTruthy();
  expect(made("GET", SETTINGS)).toEqual([]);
});

test("another community reads its own settings, and the last one's are dropped", async () => {
  server.recent = [{ type: "driver_offer", channel: "push", status: "accepted", at: AT }];
  await open();
  await act(async () => router.navigate("/home" as never));
  await press("North Band");
  await press("South Team");
  routes[`GET ${SETTINGS}`] = () => new Promise<Reply>(() => {});
  await act(async () => router.navigate("/alerts" as never));
  await settle();
  expect(made("GET", SETTINGS).at(-1)!.community).toBe("south");
  expect(header("Ride Offer")).toBeNull();
  expect(screen.queryByRole("switch", { name: "Push Alerts" })).toBeNull();
});

test("a lock drops what was read, and it's read again after unlocking", async () => {
  mockStore.set("bandwagon.faceIdLock", "on");
  const { authenticateAsync } = jest.requireMock("expo-local-authentication");
  server.recent = [{ type: "driver_offer", channel: "push", status: "accepted", at: AT }];
  let now = 1_000_000;
  const app = await renderRouter("./src/app");
  await settle();
  await act(async () => router.navigate("/alerts" as never));
  await settle();
  expect(header("Ride Offer")).toBeTruthy();
  const reads = made("GET", SETTINGS).length;
  jest.spyOn(Date, "now").mockImplementation(() => now);
  authenticateAsync.mockResolvedValueOnce({ success: false });
  await change("background");
  now += 61_000;
  await change("active");
  await settle();
  expect(screen.queryByText("Ride Offer", { includeHiddenElements: true })).toBeNull();
  expect(made("GET", SETTINGS)).toHaveLength(reads);
  await press(t("tryAgain"));
  expect(header("Ride Offer")).toBeTruthy();
  expect(made("GET", SETTINGS).length).toBeGreaterThan(reads);
  await app.unmount();
});
