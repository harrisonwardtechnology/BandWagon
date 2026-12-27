// The Alerts tab: each state, each control, what's sent and what's said.
import { act, fireEvent, renderRouter, screen, waitFor, within } from "expo-router/testing-library";
import { router } from "expo-router";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { AccessibilityInfo, Alert, AppState, Linking } from "react-native";

import type { AlertSettingsResponse } from "../src/api/types";
import { alertChannelWords, alertStatusWords, alertTypeWords } from "../src/components/alerts/RecentAlerts";
import { canRegisterToken, turnOffAlertsForSignOut } from "../src/alerts/sync";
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
  expect(screen.queryByRole("switch", { name: "Alerts on This iPhone" })).toBeNull();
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

// ---- Settings Without the Permission ----

describe.each(["undetermined", "denied"] as const)("with the permission %s", (permission) => {
  beforeEach(() => {
    iphone.permission = permission;
  });

  test("the switches and recent alerts are there, and a change is sent without asking for permission", async () => {
    server.recent = [{ type: "driver_offer", channel: "email", status: "sent", at: AT }];
    await open();
    for (const [name, key] of SWITCHES) expect(checked(t(key))).toBe(server.settings[name]);
    expect(header("Recent Alerts")).toBeTruthy();
    expect(header("Ride Offer")).toBeTruthy();
    await flip("Email");
    expect(made("PUT", SETTINGS).map((call) => [call.body, call.community])).toEqual([[{ email: false }, "north"]]);
    expect(checked("Email")).toBe(false);
    expect(button("Send a Test Alert")).toBeNull();
    expect(notifications.requestPermissionsAsync).not.toHaveBeenCalled();
    expect(notifications.getDevicePushTokenAsync).not.toHaveBeenCalled();
  });

  test("a refused change says the server's words", async () => {
    routes[`PUT ${SETTINGS}`] = () => problem(429, "too_many_requests", "Too Many Changes. Wait a Minute.");
    await open();
    await flip("Email");
    expect(words("Too Many Changes. Wait a Minute.")).toBeTruthy();
  });

  test("settings that can't load offer Try Again", async () => {
    routes[`GET ${SETTINGS}`] = () => problem(503, "unavailable", "Not open.");
    await open();
    expect(header(t("notAvailable"))).toBeTruthy();
    delete routes[`GET ${SETTINGS}`];
    await press("Try Again");
    expect(screen.getByRole("switch", { name: "Email" })).toBeTruthy();
  });
});

test("a tab nobody has opened has no spinner in it", async () => {
  await renderRouter("./src/app");
  await screen.findByTestId("home-scroll");
  await settle();
  const tab = screen.getByTestId("alerts-scroll", { includeHiddenElements: true });
  expect(within(tab).queryByLabelText(t("loading"), { includeHiddenElements: true })).toBeNull();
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
  await open();
  await flip("Alerts on This iPhone");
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

test("a real iPhone with no token yet keeps its switch and offers Try Again", async () => {
  iphone.tokenError = new Error("Apple is having a moment");
  await open();
  expect(header("This iPhone Is Not Getting Alerts Yet")).toBeTruthy();
  expect(header("Alerts Are Not Available on This Device")).toBeNull();
  expect(screen.getByRole("switch", { name: "Alerts on This iPhone" })).toBeTruthy();
  iphone.tokenError = null;
  await press("Try Again");
  expect(header("Alerts Are On for This iPhone")).toBeTruthy();
});

test("whether a token can be registered follows the sync's guards, and asks Apple for nothing", async () => {
  await open();
  notifications.getDevicePushTokenAsync.mockClear();
  expect(await canRegisterToken()).toBe(true);
  iphone.environment = null;
  iphone.releaseType = application.ApplicationReleaseType.SIMULATOR;
  expect(await canRegisterToken()).toBe(false);
  iphone.environment = "production";
  await act(async () => void turnOffAlertsForSignOut());
  expect(await canRegisterToken()).toBe(false);
  expect(notifications.getDevicePushTokenAsync).not.toHaveBeenCalled();
});

test("the tab never asks Apple for a token itself", () => {
  for (const file of ["../src/alerts/useAlertSettings.ts", "../src/app/(app)/alerts.tsx"]) {
    expect(readFileSync(join(__dirname, file), "utf8")).not.toMatch(/\bdeviceToken\b/);
  }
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

// ---- An "Off" the Server Hasn't Heard ----

const OFF = "Alerts Are Off for This iPhone";
const DENIED = "Alerts Are Turned Off in Settings";
const MAY_STILL = "This iPhone May Still Get Alerts. Try Again.";
const refuseDelete = () => {
  routes[`DELETE ${PUSH_TOKEN}`] = () => problem(503, "unavailable", "Not open.");
};

test("switched off with the server not told, the tab says so, and Try Again tells it", async () => {
  await open();
  refuseDelete();
  await flip("Alerts on This iPhone");
  expect(words(MAY_STILL)).toBeTruthy();
  expect(header(OFF)).toBeNull();
  expect(checked("Alerts on This iPhone")).toBe(false);
  // The switch's own, then one for the load after it.
  expect(made("DELETE", PUSH_TOKEN)).toHaveLength(2);
  await after(60_000);
  expect(made("DELETE", PUSH_TOKEN)).toHaveLength(2);
  await press("Try Again");
  expect(made("DELETE", PUSH_TOKEN)).toHaveLength(3);
  expect(words(MAY_STILL)).toBeTruthy();
  delete routes[`DELETE ${PUSH_TOKEN}`];
  await press("Try Again");
  expect(made("DELETE", PUSH_TOKEN)).toHaveLength(4);
  expect(header(OFF)).toBeTruthy();
  expect(words(MAY_STILL)).toBeNull();
  expect(button("Try Again")).toBeNull();
});

test("turned off in Settings with the server not told, the tab says so, and Try Again tells it", async () => {
  await open();
  refuseDelete();
  iphone.permission = "denied";
  await leaveAndReturn();
  expect(header(DENIED)).toBeTruthy();
  expect(words(MAY_STILL)).toBeTruthy();
  expect(header(OFF)).toBeNull();
  expect(made("DELETE", PUSH_TOKEN)).toHaveLength(1);
  await after(60_000);
  expect(made("DELETE", PUSH_TOKEN)).toHaveLength(1);
  delete routes[`DELETE ${PUSH_TOKEN}`];
  await press("Try Again");
  expect(made("DELETE", PUSH_TOKEN)).toHaveLength(2);
  expect(header(DENIED)).toBeTruthy();
  expect(words(MAY_STILL)).toBeNull();
  expect(button("Try Again")).toBeNull();
  expect(notifications.requestPermissionsAsync).not.toHaveBeenCalled();
});

test("a load repairs an off the server missed, with nothing to press", async () => {
  await open();
  let refusals = 1;
  routes[`DELETE ${PUSH_TOKEN}`] = () => {
    if (refusals-- > 0) return problem(503, "unavailable", "Not open.");
    server.alertsOn = false;
    return ok({ device: {} });
  };
  await flip("Alerts on This iPhone");
  expect(header(OFF)).toBeTruthy();
  expect(words(MAY_STILL)).toBeNull();
});

test("a server that says on after it took the off is told again", async () => {
  await open();
  await flip("Alerts on This iPhone");
  expect(header(OFF)).toBeTruthy();
  // Such as a slow PUT that landed after the DELETE.
  server.alertsOn = true;
  await leaveAndReturn();
  expect(made("DELETE", PUSH_TOKEN)).toHaveLength(2);
  expect(header(OFF)).toBeTruthy();
});

test("switched off with no network, nothing is claimed until the server answers", async () => {
  await open();
  const noNetwork = () => {
    throw new TypeError("Network request failed");
  };
  routes[`DELETE ${PUSH_TOKEN}`] = noNetwork;
  routes[`GET ${SETTINGS}`] = noNetwork;
  await flip("Alerts on This iPhone");
  expect(header(OFF)).toBeNull();
  expect(header(t("youAreOffline"))).toBeTruthy();
  routes = {};
  await press("Try Again");
  expect(header(OFF)).toBeTruthy();
});

test("while the server is being told of an off, the title is neutral", async () => {
  await open();
  let answer = () => {};
  routes[`DELETE ${PUSH_TOKEN}`] = () =>
    new Promise<Reply>((resolve) => {
      answer = () => {
        server.alertsOn = false;
        resolve(ok({ device: {} }));
      };
    });
  await flip("Alerts on This iPhone");
  expect(header(CHECKING)).toBeTruthy();
  expect(header(OFF)).toBeNull();
  expect(words(MAY_STILL)).toBeNull();
  await act(async () => answer());
  await settle();
  expect(header(OFF)).toBeTruthy();
});

// ---- What the Title May Claim ----

const ON = "Alerts Are On for This iPhone";
const CHECKING = "Checking Alerts on This iPhone";
const NOT_YET = "This iPhone Is Not Getting Alerts Yet";
const NOT_TURNED_ON = "Alerts Could Not Be Turned On. Try Again.";

/** Holds every read of the settings until it's let go. */
function holdReads() {
  const held: (() => void)[] = [];
  routes[`GET ${SETTINGS}`] = () => new Promise<Reply>((resolve) => held.push(() => resolve(settingsAnswer())));
  return async () => {
    delete routes[`GET ${SETTINGS}`];
    await act(async () => held.splice(0).forEach((letGo) => letGo()));
    await settle();
  };
}

test("until the first answer the title is neutral", async () => {
  const letGo = holdReads();
  await open();
  expect(header(CHECKING)).toBeTruthy();
  expect(header(ON)).toBeNull();
  await letGo();
  expect(header(ON)).toBeTruthy();
  expect(header(CHECKING)).toBeNull();
});

test("Try Again never shows On while the answer is still off", async () => {
  server.keepsTokens = false;
  await open();
  const letGo = holdReads();
  await press("Try Again");
  expect(header(NOT_YET)).toBeTruthy();
  expect(header(ON)).toBeNull();
  await letGo();
  expect(header(NOT_YET)).toBeTruthy();
  expect(header(ON)).toBeNull();
});

test("a reload after On keeps the title", async () => {
  await open();
  const letGo = holdReads();
  await change("active");
  await settle();
  expect(header(ON)).toBeTruthy();
  await letGo();
});

test("after Turn On Alerts the title is neutral until the server says on", async () => {
  iphone.permission = "undetermined";
  notifications.getDevicePushTokenAsync.mockImplementation(tokenHang);
  await open();
  await press("Turn On Alerts");
  expect(header(CHECKING)).toBeTruthy();
  expect(header(ON)).toBeNull();
  await after(10_100);
  // The load that follows is still asking Apple.
  expect(header(CHECKING)).toBeTruthy();
  expect(header(ON)).toBeNull();
  await after(10_100);
  expect(header(NOT_YET)).toBeTruthy();
  expect(header(ON)).toBeNull();
});

test("switching on shows a neutral title until the server says on", async () => {
  await open();
  await flip("Alerts on This iPhone");
  const letGo = holdReads();
  await flip("Alerts on This iPhone");
  expect(header(CHECKING)).toBeTruthy();
  expect(header(ON)).toBeNull();
  expect(header(NOT_YET)).toBeNull();
  await letGo();
  expect(header(ON)).toBeTruthy();
});

test("switching on with Apple slow is neutral while it waits", async () => {
  await open();
  await flip("Alerts on This iPhone");
  notifications.getDevicePushTokenAsync.mockImplementation(tokenHang);
  await flip("Alerts on This iPhone");
  expect(header(CHECKING)).toBeTruthy();
  expect(header(ON)).toBeNull();
});

test("Could Not Be Turned On goes once alerts did turn on", async () => {
  iphone.permission = "undetermined";
  // Apple answers 12 seconds after the first time it's asked.
  let apple: Promise<void> | undefined;
  notifications.getDevicePushTokenAsync.mockImplementation(async () => {
    apple ??= new Promise((resolve) => setTimeout(resolve, 12_000));
    await apple;
    return appleToken();
  });
  await open();
  await press("Turn On Alerts");
  await after(10_100);
  expect(words(NOT_TURNED_ON)).toBeTruthy();
  await after(3_000);
  expect(header(ON)).toBeTruthy();
  expect(words(NOT_TURNED_ON)).toBeNull();
});

// ---- Old Words ----

const SENT = "Sent. It Should Arrive in a Moment.";
const REFUSAL = "Too Many Changes. Wait a Minute.";
const leaveAndReturn = async () => {
  await act(async () => router.navigate("/home" as never));
  await settle();
  await act(async () => router.navigate("/alerts" as never));
  await settle();
};
const foreground = async () => {
  await change("active");
  await settle();
};

test.each([
  ["another tab", leaveAndReturn],
  ["the background", foreground],
])("what was said goes after %s", async (_name, away) => {
  await open();
  await press("Send a Test Alert");
  expect(words(SENT)).toBeTruthy();
  await away();
  expect(words(SENT)).toBeNull();
  routes[`PUT ${SETTINGS}`] = () => problem(429, "too_many_requests", REFUSAL);
  await flip("Email");
  expect(words(REFUSAL)).toBeTruthy();
  await away();
  expect(words(REFUSAL)).toBeNull();
});

test("an old refusal goes once a load works", async () => {
  await open();
  routes[`PUT ${SETTINGS}`] = () => problem(503, "unavailable", REFUSAL);
  routes[`GET ${SETTINGS}`] = () => problem(503, "unavailable", "Not open.");
  await flip("Email");
  expect(words(REFUSAL)).toBeTruthy();
  delete routes[`GET ${SETTINGS}`];
  await press("Try Again");
  expect(words(REFUSAL)).toBeNull();
});

// ---- A Write That's Still Out ----

/** Holds one write, to answer it with a refusal later. */
function holdWrite(route: string) {
  let letGo = () => {};
  routes[route] = () => new Promise<Reply>((resolve) => (letGo = () => resolve(problem(403, "not_allowed", "Too Late."))));
  return async () => {
    delete routes[route];
    await act(async () => letGo());
    await settle();
  };
}

const WRITES = [
  ["a switch", `PUT ${SETTINGS}`, () => flip("Email")],
  ["a test alert", `POST ${TEST}`, () => press("Send a Test Alert")],
] as const;

test.each(WRITES)("another community hears nothing of %s still out for the last one", async (_name, route, start) => {
  await open();
  const answer = holdWrite(route);
  await start();
  await act(async () => router.navigate("/home" as never));
  await press("North Band");
  await press("South Team");
  await act(async () => router.navigate("/alerts" as never));
  await settle();
  await answer();
  expect(screen.queryByText("Too Late.", { includeHiddenElements: true })).toBeNull();
  expect(words(SENT)).toBeNull();
  expect(screen.getByRole("switch", { name: "Email" }).props.accessibilityState.disabled).toBe(false);
  expect(made("GET", SETTINGS).at(-1)!.community).toBe("south");
});

test.each(WRITES)("after a lock, nothing is said of %s that was still out", async (_name, route, start) => {
  mockStore.set("bandwagon.faceIdLock", "on");
  const { authenticateAsync } = jest.requireMock("expo-local-authentication");
  let now = 1_000_000;
  const app = await renderRouter("./src/app");
  await settle();
  await act(async () => router.navigate("/alerts" as never));
  await settle();
  jest.spyOn(Date, "now").mockImplementation(() => now);
  const answer = holdWrite(route);
  await start();
  authenticateAsync.mockResolvedValueOnce({ success: false });
  await change("background");
  now += 61_000;
  await change("active");
  await settle();
  await press(t("tryAgain"));
  await answer();
  expect(screen.queryByText("Too Late.", { includeHiddenElements: true })).toBeNull();
  expect(words(SENT)).toBeNull();
  expect(screen.getByRole("switch", { name: "Email" }).props.accessibilityState.disabled).toBe(false);
  await app.unmount();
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
  expect(checked("Alerts on This iPhone")).toBe(true);
  expect(header("Alerts Are On for This iPhone")).toBeNull();
  expect(header("Checking Alerts on This iPhone")).toBeNull();
  const tab = within(screen.getByTestId("alerts-scroll"));
  expect(tab.getByRole("header", { name: t("noCommunities") })).toBeTruthy();
  expect(made("GET", SETTINGS)).toEqual([]);
});

const alertsTabOnly = () => within(screen.getByTestId("alerts-scroll"));
const pressHere = async (name: string) => {
  await fireEvent.press(alertsTabOnly().getByRole("button", { name }));
  await settle();
};

test("with no community, Check Again is there and finds one joined since", async () => {
  communities = [];
  await open();
  await pressHere("Check Again");
  expect(alertsTabOnly().getByRole("header", { name: t("noCommunities") })).toBeTruthy();
  communities = [community("north", "North Band")];
  await pressHere("Check Again");
  expect(alertsTabOnly().queryByRole("header", { name: t("noCommunities") })).toBeNull();
  expect(made("GET", SETTINGS).map((call) => call.community)).toEqual(["north"]);
  expect(alertsTabOnly().getByRole("switch", { name: "Push Alerts" })).toBeTruthy();
});

test("with no community, a check that can't reach the server says so and can be tried again", async () => {
  communities = [];
  await open();
  routes["GET /api/v1/session"] = () => {
    throw new TypeError("Network request failed");
  };
  await pressHere("Check Again");
  expect(alertsTabOnly().getByRole("header", { name: t("youAreOffline") })).toBeTruthy();
  delete routes["GET /api/v1/session"];
  communities = [community("north", "North Band")];
  await pressHere("Try Again");
  expect(alertsTabOnly().queryByRole("header", { name: t("youAreOffline") })).toBeNull();
  expect(alertsTabOnly().getByRole("switch", { name: "Push Alerts" })).toBeTruthy();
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
