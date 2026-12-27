// The phone's alert permission and Apple token, and keeping the server in step with both.
import { act, render, renderHook, waitFor } from "@testing-library/react-native";
import { readFileSync, readdirSync } from "node:fs";
import { join, relative } from "node:path";
import type { ReactNode } from "react";
import { AppState } from "react-native";

import { alertPermission, askForAlerts } from "../src/alerts/permission";
import { alertsSwitchedOn, serverForgotToken, switchAlerts, syncAlerts, useAlertSync } from "../src/alerts/sync";
import { deviceToken, pushEnvironment } from "../src/alerts/token";
import RootLayout from "../src/app/_layout";
import { SessionProvider, useSession } from "../src/session/SessionProvider";
import openapi from "./fixtures/openapi.json";
import { setSessionUsable } from "../src/session/store";
import { alertFromApple, application, iphone, notifications, OTHER_TOKEN, TOKEN } from "../test-support/notifications";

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
jest.mock("expo-router", () => {
  const Stack = () => null;
  return { Stack: Object.assign(Stack, { Protected: () => null, Screen: () => null }), useSegments: () => [] };
});
jest.mock("expo-status-bar", () => ({ StatusBar: () => null }));
jest.mock("react-native-passkeys", () => ({}));
jest.mock("@expo/app-integrity", () => ({ isSupported: true }));
jest.mock("../src/reporting/report", () => ({ report: jest.fn() }));

const report = jest.requireMock("../src/reporting/report").report as jest.Mock;
const secureStore = jest.requireMock("expo-secure-store") as {
  getItemAsync: jest.Mock;
  setItemAsync: jest.Mock;
  deleteItemAsync: jest.Mock;
};

const PUSH_TOKEN = "/api/v1/devices/current/push-token";
const SESSION_TOKEN = "bandwagon.sessionToken";
const ALERTS_OFF = "bandwagon.alertsOff";

type Sent = { method: string; path: string; body: unknown; bearer: string };
type Reply = { status: number; body: unknown };
let sent: Sent[] = [];
/** The server's answer about the push token. */
let answer: (call: Sent) => Reply | Promise<Reply>;
/** The server's answer about everything else. */
let other: (call: Sent) => Reply | Promise<Reply>;
let listeners: Set<(state: string) => void>;
let now: number;

const community = (id: string) => ({
  id,
  slug: id,
  displayName: id,
  primaryHostname: null,
  branding: { communityName: null, tagline: "", welcomeText: null, logoUrl: null, accentColor: "#000000" },
});
const SESSION = {
  person: { id: "p", displayName: "Test Person", type: "adult" },
  householdId: null,
  communities: [community("north"), community("south")],
};
const done = (): Reply => ({ status: 200, body: { device: {} } });
const failed = (): Reply => ({ status: 503, body: { error: { code: "unavailable", message: "Not open." } } });
const refused = (): Reply => ({ status: 401, body: { error: { code: "not_signed_in", message: "Sign in to keep going." } } });
const noNetwork = () => Promise.reject(new TypeError("Network request failed"));
const forever = () => new Promise<Reply>(() => {});

const consoleSpies = () =>
  (["log", "info", "debug", "warn", "error"] as const).map((name) => jest.spyOn(console, name).mockImplementation(() => {}));

beforeEach(() => {
  jest.restoreAllMocks();
  iphone.reset();
  iphone.permission = "granted";
  report.mockClear();
  secureStore.setItemAsync.mockClear();
  mockStore.clear();
  mockStore.set(SESSION_TOKEN, "session-1");
  sent = [];
  answer = done;
  other = () => ({ status: 200, body: SESSION });
  now = 1_000_000;
  jest.spyOn(Date, "now").mockImplementation(() => now);
  listeners = new Set();
  jest.spyOn(AppState, "addEventListener").mockImplementation(((_type: string, listener: (state: string) => void) => {
    listeners.add(listener);
    return { remove: () => listeners.delete(listener) };
  }) as never);
  global.fetch = jest.fn(async (url: string, init: { method: string; headers: Record<string, string>; body?: string }) => {
    const call = {
      method: init.method,
      path: url.replace("https://bandwagon.club", ""),
      body: init.body && JSON.parse(init.body),
      bearer: init.headers.authorization,
    };
    sent.push(call);
    const reply = call.path === PUSH_TOKEN ? await answer(call) : await other(call);
    return {
      ok: reply.status < 400,
      status: reply.status,
      headers: { get: () => null },
      text: async () => JSON.stringify(reply.body),
    };
  }) as unknown as typeof fetch;
});
afterEach(() => jest.useRealTimers());

/** What the server was told about this phone's token, in order. */
const told = () =>
  sent.filter((call) => call.path === PUSH_TOKEN).map(({ method, body }) => (method === "PUT" ? body : method));
const on = (token = TOKEN, environment = "production") => ({ token, environment });

const settle = () => act(async () => {});
const change = (state: string) => act(async () => [...listeners].forEach((listener) => listener(state)));

/** The app goes to the background and comes back. */
async function comeBack(awayMs = 1000) {
  await change("inactive");
  await change("background");
  now += awayMs;
  await change("active");
  await settle();
}

async function app(status = "signedIn") {
  const hook = await renderHook(
    () => {
      useAlertSync();
      return useSession();
    },
    { wrapper: ({ children }: { children: ReactNode }) => <SessionProvider>{children}</SessionProvider> },
  );
  await waitFor(() => expect(hook.result.current.status).toBe(status));
  await settle();
  return { session: () => hook.result.current, unmount: hook.unmount };
}

// ---- In Step ----

test("signing in with alerts allowed sends the token once", async () => {
  await app();
  expect(told()).toEqual([on()]);
  expect(sent.find((call) => call.path === PUSH_TOKEN)!.bearer).toBe("Bearer session-1");
});

test("what's sent is what the API document asks for", async () => {
  await app();
  const { properties, required } = openapi.paths[PUSH_TOKEN].put.requestBody.content["application/json"].schema;
  const [body] = told() as { token: string; environment: string }[];
  expect(Object.keys(body).sort()).toEqual([...required].sort());
  expect(body.token).toMatch(new RegExp(properties.token.pattern));
  expect(properties.environment.enum).toContain(body.environment);
});

test("coming back with the same token sends nothing", async () => {
  await app();
  await comeBack();
  await comeBack();
  expect(told()).toEqual([on()]);
});

test("a new token from Apple is sent once, in lowercase", async () => {
  await app();
  await act(async () => iphone.newToken(OTHER_TOKEN.toUpperCase()));
  await comeBack();
  expect(told()).toEqual([on(), on(OTHER_TOKEN)]);
});

test("a new token that isn't one is ignored", async () => {
  await app();
  await act(async () => iphone.newToken("not a token"));
  expect(told()).toEqual([on()]);
});

test("a build signed for Apple's test service says sandbox", async () => {
  iphone.environment = "development";
  await app();
  expect(told()).toEqual([on(TOKEN, "sandbox")]);
});

test("alerts off in iOS Settings tells the server once, and asks Apple for no token", async () => {
  iphone.permission = "denied";
  await app();
  await comeBack();
  expect(told()).toEqual(["DELETE"]);
  expect(notifications.getDevicePushTokenAsync).not.toHaveBeenCalled();
});

test("a permission changed in Settings is noticed on coming back, each time it changes", async () => {
  await app();
  iphone.permission = "denied";
  await comeBack();
  iphone.permission = "granted";
  await comeBack();
  iphone.permission = "denied";
  await comeBack();
  expect(told()).toEqual([on(), "DELETE", on(), "DELETE"]);
});

test("a permission never asked for sends nothing and asks nothing", async () => {
  iphone.permission = "undetermined";
  await app();
  await comeBack();
  expect(told()).toEqual([]);
  expect(notifications.requestPermissionsAsync).not.toHaveBeenCalled();
  expect(notifications.getDevicePushTokenAsync).not.toHaveBeenCalled();
});

test("signed out, nothing is read or sent", async () => {
  mockStore.clear();
  await app("signedOut");
  await comeBack();
  await act(async () => iphone.newToken(OTHER_TOKEN));
  expect(sent).toEqual([]);
  expect(notifications.getDevicePushTokenAsync).not.toHaveBeenCalled();
});

test.each([
  ["Apple's service isn't known", () => void (iphone.environment = null, iphone.releaseType = 1)],
  ["the token isn't one", () => void (iphone.token = "abc")],
  ["Apple gives no token", () => void (iphone.tokenError = new Error("no network"))],
  ["the permission can't be read", () => void notifications.getPermissionsAsync.mockRejectedValueOnce(new Error("iOS"))],
])("nothing is sent when %s", async (_why, set) => {
  set();
  await app();
  expect(told()).toEqual([]);
});

test.each([
  ["allowed", "granted", on()],
  ["off", "denied", "DELETE"],
] as const)("a failure with alerts %s waits for the next return, not a loop", async (_name, permission, expected) => {
  iphone.permission = permission;
  answer = failed;
  await app();
  expect(told()).toEqual([expected]);
  answer = done;
  await comeBack();
  await comeBack();
  expect(told()).toEqual([expected, expected]);
});

test("Apple's answer reaching the listener late doesn't repeat a send that failed", async () => {
  answer = failed;
  await app();
  await act(async () => iphone.newToken(TOKEN));
  expect(told()).toEqual([on()]);
});

test("two returns while the first answer is still out send one token", async () => {
  let finish!: (reply: Reply) => void;
  answer = () => new Promise((resolve) => (finish = resolve));
  await app();
  await comeBack();
  await comeBack();
  await act(async () => finish(done()));
  expect(told()).toEqual([on()]);
});

test("permission taken away while the token is being sent still ends with none on the server", async () => {
  let finish!: (reply: Reply) => void;
  answer = () => new Promise((resolve) => (finish = resolve));
  await app();
  iphone.permission = "denied";
  await comeBack();
  answer = done;
  // The DELETE waits its turn, so it can't reach the server first.
  expect(told()).toEqual([on()]);
  await act(async () => finish(done()));
  expect(told()).toEqual([on(), "DELETE"]);
});

// ---- Locks and Communities ----

test("locking, unlocking and changing community send nothing more", async () => {
  mockStore.set("bandwagon.faceIdLock", "on");
  const { session } = await app("locked");
  expect(sent).toEqual([]);
  await act(async () => void (await session().unlock()));
  await settle();
  expect(told()).toEqual([on()]);

  await comeBack(120_000);
  expect(session().status).toBe("locked");
  await act(async () => void (await session().unlock()));
  await act(async () => session().pickCommunity("south"));
  await comeBack();
  expect(session().communityId).toBe("south");
  expect(told()).toEqual([on()]);
});

test("a permission changed before a lock reaches the server after the unlock", async () => {
  mockStore.set("bandwagon.faceIdLock", "on");
  const { session } = await app("locked");
  await act(async () => void (await session().unlock()));
  iphone.permission = "denied";
  await comeBack(120_000);
  await act(async () => void (await session().unlock()));
  await settle();
  expect(told()).toEqual([on(), "DELETE"]);
  expect(session().status).toBe("signedIn");
});

// ---- The Switch for This iPhone ----

test("switched off here, the server has no token until it's switched on again", async () => {
  await app();
  expect(await alertsSwitchedOn()).toBe(true);
  await act(async () => switchAlerts(false));
  expect(await alertsSwitchedOn()).toBe(false);
  await comeBack();
  await act(async () => iphone.newToken(OTHER_TOKEN));
  expect(told()).toEqual([on(), "DELETE"]);
  await act(async () => switchAlerts(true));
  expect(told()).toEqual([on(), "DELETE", on(OTHER_TOKEN)]);
});

test("switched off here, it's still off after the app starts again, and no token is sent", async () => {
  const first = await app();
  await act(async () => switchAlerts(false));
  // One word, and nothing about the person or the phone.
  expect(mockStore.get(ALERTS_OFF)).toBe("yes");
  await first.unmount();
  sent = [];

  // Every module as it is at a new start. Only the Keychain is kept.
  const fetchNow = global.fetch;
  let store!: typeof import("../src/session/store");
  let sync!: typeof import("../src/alerts/sync");
  let phone!: typeof import("../test-support/notifications");
  jest.isolateModules(() => {
    phone = require("../test-support/notifications");
    store = require("../src/session/store");
    sync = require("../src/alerts/sync");
  });
  global.fetch = fetchNow;
  phone.iphone.permission = "granted";
  store.setSessionUsable(true);
  await sync.syncAlerts();
  expect(told()).toEqual(["DELETE"]);
  expect(await sync.alertsSwitchedOn()).toBe(false);
  expect(phone.notifications.getDevicePushTokenAsync).not.toHaveBeenCalled();
  await sync.switchAlerts(true);
  expect(mockStore.has(ALERTS_OFF)).toBe(false);
  expect(told()).toEqual(["DELETE", on()]);
});

test("the session loading at a start leaves the switch off", async () => {
  mockStore.set(ALERTS_OFF, "yes");
  await app();
  await comeBack();
  expect(told()).toEqual(["DELETE"]);
  expect(mockStore.get(ALERTS_OFF)).toBe("yes");
});

/** Holds or fails the Keychain's answer about the switch. */
const readingSwitch = (read: () => Promise<string | null>) =>
  secureStore.getItemAsync.mockImplementation(async (key: string) => (key === ALERTS_OFF ? read() : (mockStore.get(key) ?? null)));
afterEach(() => secureStore.getItemAsync.mockImplementation(async (key: string) => mockStore.get(key) ?? null));

test("nothing is sent before the switch has been read", async () => {
  let read!: (value: string | null) => void;
  readingSwitch(() => new Promise((resolve) => (read = resolve)));
  await app();
  expect(told()).toEqual([]);
  await act(async () => read("yes"));
  expect(told()).toEqual(["DELETE"]);
});

test("a switch that can't be read sends nothing, and is read again on coming back", async () => {
  readingSwitch(() => Promise.reject(new Error("keychain")));
  await app();
  expect(told()).toEqual([]);
  readingSwitch(async () => null);
  await comeBack();
  expect(told()).toEqual([on()]);
});

test("a switch that can't be saved still works for now, and says so", async () => {
  await app();
  secureStore.setItemAsync.mockRejectedValueOnce(new Error("keychain"));
  await act(async () => {
    await expect(switchAlerts(false)).rejects.toThrow("keychain");
  });
  await settle();
  expect(told()).toEqual([on(), "DELETE"]);
});

test("a token the server forgot is sent again when the app is told", async () => {
  await app();
  await act(async () => syncAlerts());
  expect(told()).toEqual([on()]);
  await act(async () => serverForgotToken());
  await comeBack();
  expect(told()).toEqual([on(), on()]);
});

// ---- Signing Out ----

const requests = () => sent.map(({ method, path }) => `${method} ${path}`);

test("sign-out clears the token on the server before the session ends", async () => {
  const { session } = await app();
  sent = [];
  answer = () => {
    expect(mockStore.get(SESSION_TOKEN)).toBe("session-1");
    return done();
  };
  await act(async () => session().signOut());
  expect(requests()).toEqual([`DELETE ${PUSH_TOKEN}`, "DELETE /api/v1/session"]);
  expect(sent.map((call) => call.bearer)).toEqual(["Bearer session-1", "Bearer session-1"]);
  expect(session().status).toBe("signedOut");
});

test("signing out from the lock screen clears it too", async () => {
  mockStore.set("bandwagon.faceIdLock", "on");
  const { session } = await app("locked");
  await act(async () => session().signOut());
  expect(requests()).toEqual([`DELETE ${PUSH_TOKEN}`, "DELETE /api/v1/session"]);
  expect(session().status).toBe("signedOut");
});

test.each([
  ["the server refuses", failed],
  ["there's no network", () => Promise.reject(new TypeError("Network request failed"))],
])("sign-out goes on when %s", async (_why, failure) => {
  const { session } = await app();
  sent = [];
  answer = failure;
  await act(async () => session().signOut());
  expect(requests()).toEqual([`DELETE ${PUSH_TOKEN}`, "DELETE /api/v1/session"]);
  expect(mockStore.has(SESSION_TOKEN)).toBe(false);
  expect(session().status).toBe("signedOut");
});

test("sign-out waits 5 seconds for the server and no longer", async () => {
  const { session } = await app();
  sent = [];
  answer = forever;
  jest.useFakeTimers();
  let leaving!: Promise<void>;
  await act(async () => {
    leaving = session().signOut();
    await jest.advanceTimersByTimeAsync(4_900);
  });
  expect(requests()).toEqual([`DELETE ${PUSH_TOKEN}`]);
  await act(async () => {
    await jest.advanceTimersByTimeAsync(200);
    await leaving;
  });
  expect(requests()).toEqual([`DELETE ${PUSH_TOKEN}`, "DELETE /api/v1/session"]);
  expect(session().status).toBe("signedOut");
});

test("nothing turns alerts back on while signing out", async () => {
  const { session } = await app();
  sent = [];
  let finish!: (reply: Reply) => void;
  answer = () => new Promise((resolve) => (finish = resolve));
  let leaving!: Promise<void>;
  await act(async () => {
    leaving = session().signOut();
  });
  await comeBack();
  await act(async () => iphone.newToken(OTHER_TOKEN));
  await act(async () => {
    finish(done());
    await leaving;
  });
  expect(requests()).toEqual([`DELETE ${PUSH_TOKEN}`, "DELETE /api/v1/session"]);
});

test("the next sign-in starts afresh: the token is sent again, and the switch is back on", async () => {
  const { session } = await app();
  await act(async () => switchAlerts(false));
  await act(async () => session().signOut());
  expect(mockStore.has(ALERTS_OFF)).toBe(false);
  sent = [];
  await act(async () => session().signIn("session-2"));
  await settle();
  expect(await alertsSwitchedOn()).toBe(true);
  expect(told()).toEqual([on()]);
  expect(sent.at(-1)!.bearer).toBe("Bearer session-2");
});

test("an answer for the last session doesn't count for the next", async () => {
  let finish!: (reply: Reply) => void;
  answer = (call) => (call.method === "PUT" ? new Promise((resolve) => (finish = resolve)) : done());
  const { session } = await app();
  await act(async () => session().signOut());
  answer = done;
  await act(async () => session().signIn("session-2"));
  await act(async () => finish(done()));
  await settle();
  const puts = sent.filter((call) => call.method === "PUT");
  expect(puts.map((call) => call.bearer)).toEqual(["Bearer session-1", "Bearer session-2"]);
});

test("a switch the Keychain kept at sign-out is gone by the next sign-in", async () => {
  const { session } = await app();
  await act(async () => switchAlerts(false));
  secureStore.deleteItemAsync.mockImplementation(async (key: string) => {
    if (key === ALERTS_OFF) throw new Error("keychain");
    mockStore.delete(key);
  });
  await act(async () => session().signOut());
  expect(session().status).toBe("signedOut");
  secureStore.deleteItemAsync.mockImplementation(async (key: string) => void mockStore.delete(key));
  sent = [];
  await act(async () => session().signIn("session-2"));
  await settle();
  expect(told()).toEqual([on()]);
});

test.each([
  ["with no network", noNetwork],
  ["with a server that refuses", failed],
])("signing out %s stops iOS taking alerts, and the next sign-in starts them again", async (_why, failure) => {
  const { session } = await app();
  expect(iphone.registered).toBe(true);
  answer = other = failure;
  await act(async () => session().signOut());
  expect(session().status).toBe("signedOut");
  expect(iphone.registered).toBe(false);

  answer = done;
  other = () => ({ status: 200, body: SESSION });
  sent = [];
  await act(async () => session().signIn("session-2"));
  await settle();
  expect(iphone.registered).toBe(true);
  expect(told()).toEqual([on()]);
});

test("signing out stops alerts at once, without waiting for the server", async () => {
  const { session } = await app();
  let finish!: (reply: Reply) => void;
  answer = () => new Promise((resolve) => (finish = resolve));
  let leaving!: Promise<void>;
  await act(async () => {
    leaving = session().signOut();
  });
  expect(session().status).toBe("signedIn");
  expect(iphone.registered).toBe(false);
  await act(async () => {
    finish(done());
    await leaving;
  });
});

test.each([
  ["fails", () => Promise.reject(new Error("iOS"))],
  ["throws", () => { throw new Error("iOS"); }],
  ["never answers", () => new Promise<void>(() => {})],
])("sign-out goes on when stopping alerts on the phone %s", async (_why, stop) => {
  const { session } = await app();
  notifications.unregisterForNotificationsAsync.mockImplementationOnce(stop).mockImplementationOnce(stop);
  await act(async () => session().signOut());
  expect(session().status).toBe("signedOut");
  expect(mockStore.has(SESSION_TOKEN)).toBe(false);
});

test("a check still under way at sign-out doesn't start alerts again", async () => {
  const { session } = await app();
  let say!: (environment: "production") => void;
  application.getIosPushNotificationServiceEnvironmentAsync.mockImplementationOnce(() => new Promise((resolve) => (say = resolve)));
  await comeBack();
  await act(async () => session().signOut());
  await act(async () => say("production"));
  expect(iphone.registered).toBe(false);
});

// ---- Alerts Already on the iPhone ----

const leaveOne = () => (iphone.delivered = [alertFromApple({ t: "ride_matched", o: null })]);

test("a tapped sign-out takes this app's alerts off the iPhone at once, and any that came while the server answered", async () => {
  const { session } = await app();
  leaveOne();
  let finish!: (reply: Reply) => void;
  answer = () => new Promise((resolve) => (finish = resolve));
  let leaving!: Promise<void>;
  await act(async () => {
    leaving = session().signOut();
  });
  expect(session().status).toBe("signedIn");
  expect(iphone.delivered).toEqual([]);
  leaveOne();
  await act(async () => {
    finish(done());
    await leaving;
  });
  expect(iphone.delivered).toEqual([]);
});

test("a 401 takes them off too", async () => {
  const { session } = await app();
  leaveOne();
  other = refused;
  await act(async () => void (await session().reload().catch(() => {})));
  expect(session().status).toBe("signedOut");
  expect(iphone.delivered).toEqual([]);
});

test("a start with no sign-in takes off what the last one left", async () => {
  mockStore.clear();
  leaveOne();
  await app("signedOut");
  expect(iphone.delivered).toEqual([]);
});

const troubles = [
  ["fails", () => Promise.reject(new Error("iOS"))],
  ["throws", () => { throw new Error("iOS"); }],
  ["never answers", () => new Promise<void>(() => {})],
] as const;

test.each(troubles)("sign-out goes on, and iOS stops taking alerts, when taking them off %s", async (_why, trouble) => {
  const { session } = await app();
  notifications.dismissAllNotificationsAsync.mockImplementationOnce(trouble).mockImplementationOnce(trouble);
  await act(async () => session().signOut());
  expect(session().status).toBe("signedOut");
  expect(iphone.registered).toBe(false);
  expect(report).not.toHaveBeenCalled();
});

test.each(troubles)("they're taken off even when stopping new ones %s", async (_why, trouble) => {
  const { session } = await app();
  leaveOne();
  notifications.unregisterForNotificationsAsync.mockImplementationOnce(trouble).mockImplementationOnce(trouble);
  await act(async () => session().signOut());
  expect(iphone.delivered).toEqual([]);
});

test("a lock, another community and the switch going off leave them there", async () => {
  mockStore.set("bandwagon.faceIdLock", "on");
  const { session } = await app("locked");
  await act(async () => void (await session().unlock()));
  leaveOne();
  await comeBack(120_000);
  expect(session().status).toBe("locked");
  await act(async () => void (await session().unlock()));
  await act(async () => session().pickCommunity("south"));
  await act(async () => switchAlerts(false));
  expect(iphone.delivered).toHaveLength(1);
  expect(notifications.dismissAllNotificationsAsync).not.toHaveBeenCalled();
});

test("a start that only loads the session doesn't stop alerts", async () => {
  await app();
  expect(notifications.unregisterForNotificationsAsync).not.toHaveBeenCalled();
});

test.each([
  ["the token", "PUT"],
  ["another request", "GET"],
])("a 401 on %s stops alerts, and the next person's token is the only one sent", async (_name, method) => {
  // Alerts switched off by the first person must not carry over either.
  if (method === "PUT") answer = refused;
  else mockStore.set(ALERTS_OFF, "yes");
  const { session } = await app(method === "PUT" ? "signedOut" : "signedIn");
  if (method === "GET") {
    other = refused;
    await act(async () => {
      await expect(session().reload()).rejects.toMatchObject({ problem: { code: "not_signed_in" } });
    });
  }
  expect(session().status).toBe("signedOut");
  expect(iphone.registered).toBe(false);
  expect(mockStore.has(ALERTS_OFF)).toBe(false);

  answer = done;
  other = () => ({ status: 200, body: SESSION });
  sent = [];
  await act(async () => session().signIn("session-2"));
  await settle();
  expect(told()).toEqual([on()]);
  expect(new Set(sent.map((call) => call.bearer))).toEqual(new Set(["Bearer session-2"]));
  expect(iphone.registered).toBe(true);
});

test("a token that comes while signed out isn't kept, and the next sign-in still sends it", async () => {
  mockStore.clear();
  const { session } = await app("signedOut");
  await act(async () => iphone.newToken(TOKEN));
  expect(sent).toEqual([]);
  // Opened with no account change in between, as an unlock does.
  await act(async () => {
    mockStore.set(SESSION_TOKEN, "session-1");
    iphone.tokenError = new Error("no network");
    setSessionUsable(true);
  });
  await act(async () => iphone.newToken(TOKEN));
  expect(told()).toEqual([on()]);
  expect(session().status).toBe("signedOut");
});

test("a slow sign-out can't end the session of someone who signed in meanwhile", async () => {
  const { session } = await app();
  let finish!: (reply: Reply) => void;
  answer = (call) => (call.method === "DELETE" ? new Promise((resolve) => (finish = resolve)) : done());
  let leaving!: Promise<void>;
  await act(async () => {
    leaving = session().signOut();
  });
  // Another request finds out first that the session has ended, and someone else signs in.
  other = refused;
  await act(async () => void (await session().reload().catch(() => {})));
  expect(session().status).toBe("signedOut");
  other = () => ({ status: 200, body: SESSION });
  await act(async () => session().signIn("session-2"));
  sent = [];
  await act(async () => {
    finish(done());
    await leaving;
  });
  const ended = sent.filter((call) => call.method === "DELETE" && call.path === "/api/v1/session");
  expect(ended.map((call) => call.bearer)).toEqual(["Bearer session-1"]);
  expect(session().status).toBe("signedIn");
  expect(mockStore.get(SESSION_TOKEN)).toBe("session-2");
  expect(iphone.registered).toBe(true);
});

// ---- Where the Token May Go ----

test("the token is never logged, reported or saved", async () => {
  const spies = consoleSpies();
  const { session } = await app();
  answer = failed;
  await act(async () => iphone.newToken(OTHER_TOKEN));
  iphone.tokenError = new Error(TOKEN);
  await comeBack();
  await act(async () => session().signOut());
  expect(told()).toEqual([on(), on(OTHER_TOKEN), "DELETE"]);
  expect(spies.flatMap((spy) => spy.mock.calls)).toEqual([]);
  expect(report).not.toHaveBeenCalled();
  expect(JSON.stringify(secureStore.setItemAsync.mock.calls)).not.toMatch(/0a1b2c3d|f9e8d7c6/i);
});

test("the app itself keeps the server in step, and stops listening when it closes", async () => {
  const shown = await render(<RootLayout />);
  await waitFor(() => expect(told()).toEqual([on()]));
  await shown.unmount();
  await act(async () => iphone.newToken(OTHER_TOKEN));
  expect(told()).toEqual([on()]);
});

// ---- Permission ----

test.each([
  ["granted", "allowed"],
  ["denied", "denied"],
  ["undetermined", "notAsked"],
] as const)("a permission of %s reads as %s without asking", async (permission, expected) => {
  iphone.permission = permission;
  expect(await alertPermission()).toBe(expected);
  expect(notifications.requestPermissionsAsync).not.toHaveBeenCalled();
});

test.each([
  ["granted", "allowed"],
  ["denied", "denied"],
] as const)("asking and being %s gives %s, for banners and sounds only", async (answered, expected) => {
  iphone.permission = "undetermined";
  iphone.answer = answered;
  expect(await askForAlerts()).toBe(expected);
  expect(notifications.requestPermissionsAsync.mock.calls).toEqual([[{ ios: { allowAlert: true, allowSound: true } }]]);
});

// ---- The Token and Its Service ----

test.each([
  ["lowercase", TOKEN, TOKEN],
  ["uppercase", TOKEN.toUpperCase(), TOKEN],
  ["the longest", "a".repeat(200), "a".repeat(200)],
  ["too short", "a".repeat(63), null],
  ["too long", "a".repeat(201), null],
  ["not hex", "g".repeat(64), null],
  ["with a line after it", `${TOKEN}\n`, null],
  ["not text", { endpoint: "https://example.test" }, null],
  ["missing", undefined, null],
])("a token that's %s", async (_name, token, expected) => {
  iphone.token = token;
  expect(await deviceToken()).toBe(expected);
});

test("no token when Apple won't give one", async () => {
  iphone.tokenError = new Error("simulator");
  expect(await deviceToken()).toBeNull();
});

test.each([
  ["a development build", "development", 3, "sandbox"],
  ["a build from Expo's link", "production", 4, "production"],
  // Apple takes the profile out of these, so there's no environment in them to read.
  ["TestFlight or the App Store", null, 5, "production"],
  ["a simulator", null, 1, "unknown"],
  ["a profile that can't be read", null, 0, "unknown"],
  ["a development build with no push in its profile", null, 3, "unknown"],
  ["a value Apple hasn't used before", "other", 5, "unknown"],
] as const)("Apple's service for %s", async (_name, environment, releaseType, expected) => {
  iphone.environment = environment as typeof iphone.environment;
  iphone.releaseType = releaseType;
  expect(await pushEnvironment()).toBe(expected);
});

test("Apple's service is unknown when the phone can't say", async () => {
  application.getIosPushNotificationServiceEnvironmentAsync.mockRejectedValueOnce(new Error("unavailable"));
  expect(await pushEnvironment()).toBe("unknown");
});

// ---- Only One Way to Ask ----

const src = join(__dirname, "../src");
const files = (readdirSync(src, { recursive: true }) as string[]).filter((name) => /\.tsx?$/.test(name));
const using = (words: RegExp) => files.filter((name) => words.test(readFileSync(join(src, name), "utf8"))).sort();

test("only permission.ts can make iOS ask, and nothing asks Expo for a token", () => {
  // usePermissions() hands out a way to ask too.
  expect(using(/requestPermissions|usePermissions/)).toEqual(["alerts/permission.ts"]);
  expect(using(/getExpoPushToken|setAutoServerRegistration/)).toEqual([]);
  // A deep import, or one from another folder, would be harder to see.
  expect(using(/expo-notifications\//)).toEqual([]);
  expect(using(/expo-notifications/).filter((name) => relative("alerts", name).startsWith(".."))).toEqual([]);
});
