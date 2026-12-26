import { act, fireEvent, renderRouter, screen, waitFor } from "expo-router/testing-library";
import { router } from "expo-router";
import { Alert, AppState } from "react-native";

import { withSystemSheet } from "../src/session/sheets";
import { t } from "../src/strings";

const mockStore = new Map<string, string>();
jest.mock("expo-secure-store", () => ({
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: 6,
  getItemAsync: jest.fn(async (key: string) => mockStore.get(key) ?? null),
  setItemAsync: jest.fn(async (key: string, value: string) => void mockStore.set(key, value)),
  deleteItemAsync: jest.fn(async (key: string) => void mockStore.delete(key)),
}));
jest.mock("expo-local-authentication", () => ({
  hasHardwareAsync: jest.fn(),
  isEnrolledAsync: jest.fn(),
  authenticateAsync: jest.fn(),
}));
jest.mock("react-native-passkeys", () => ({}));
jest.mock("../src/config", () => ({ apiBaseUrl: () => "https://bandwagon.club" }));
jest.mock("@expo/app-integrity", () => ({ isSupported: true }));
jest.mock("expo-status-bar", () => ({ StatusBar: () => null }));

const faceId = jest.requireMock("expo-local-authentication") as {
  hasHardwareAsync: jest.Mock;
  isEnrolledAsync: jest.Mock;
  authenticateAsync: jest.Mock;
};
const secureStore = jest.requireMock("expo-secure-store") as { setItemAsync: jest.Mock; deleteItemAsync: jest.Mock };

const TOKEN = "bandwagon.sessionToken";
const SETTING = "bandwagon.faceIdLock";
const YES = { success: true };
const NO = { success: false, error: "user_cancel" };

const listeners = new Set<(state: string) => void>();
let now = 1_000_000;
let sent: string[] = [];

beforeEach(() => {
  mockStore.clear();
  mockStore.set(TOKEN, "token-1");
  jest.clearAllMocks();
  listeners.clear();
  jest.spyOn(AppState, "addEventListener").mockImplementation(((_type: string, listener: (state: string) => void) => {
    listeners.add(listener);
    return { remove: () => listeners.delete(listener) };
  }) as never);
  secureStore.deleteItemAsync.mockReset().mockImplementation(async (key: string) => void mockStore.delete(key));
  secureStore.setItemAsync.mockReset().mockImplementation(async (key: string, value: string) => void mockStore.set(key, value));
  faceId.hasHardwareAsync.mockReset().mockResolvedValue(true);
  faceId.isEnrolledAsync.mockReset().mockResolvedValue(true);
  faceId.authenticateAsync.mockReset().mockResolvedValue(YES);
  sent = [];
  global.fetch = jest.fn(async (url: string, init: { method: string }) => {
    sent.push(`${init.method} ${url.replace("https://bandwagon.club", "")}`);
    const body =
      init.method === "DELETE"
        ? { ok: true }
        : url.endsWith("/session")
          ? { person: { id: "p", displayName: "Test Person", type: "adult" }, householdId: null, communities: [] }
          : { dashboard: {} };
    return { ok: true, status: 200, headers: { get: () => null }, text: async () => JSON.stringify(body) };
  }) as unknown as typeof fetch;
});

const change = (state: string) => act(async () => [...listeners].forEach((listener) => listener(state)));

/** Leaves the app for this long, the way iOS reports it, and comes back. */
async function away(ms: number) {
  jest.spyOn(Date, "now").mockImplementation(() => now);
  await change("inactive");
  await change("background");
  now += ms;
  await change("inactive");
  await change("active");
}

const press = (name: string) => fireEvent.press(screen.getByRole("button", { name }));
const locked = () => screen.queryByRole("header", { name: t("locked") });
const cover = () => screen.queryByTestId("privacy-cover");

async function signedIn(path = "/account") {
  const app = await renderRouter("./src/app");
  await screen.findByTestId("state-empty-scroll");
  await act(async () => router.navigate(path as never));
  await screen.findByText("Test Person");
  return app;
}

const flip = () => fireEvent.press(screen.getByRole("switch", { name: t("faceIdLock") }));
const checked = () => screen.getByRole("switch", { name: t("faceIdLock") }).props.accessibilityState.checked;

test("turning the lock on takes a successful Face ID first", async () => {
  await signedIn();
  faceId.authenticateAsync.mockResolvedValue(NO);
  await flip();
  expect(faceId.authenticateAsync).toHaveBeenCalledTimes(1);
  expect(checked()).toBe(false);
  expect(mockStore.has(SETTING)).toBe(false);

  faceId.authenticateAsync.mockResolvedValue(YES);
  await flip();
  expect(checked()).toBe(true);
  expect(mockStore.get(SETTING)).toBe("on");
  expect(secureStore.setItemAsync).toHaveBeenLastCalledWith(SETTING, "on", { keychainAccessible: 6 });

  await flip();
  expect(checked()).toBe(false);
  expect(mockStore.has(SETTING)).toBe(false);
});

test.each(["hasHardwareAsync", "isEnrolledAsync"] as const)("with no Face ID (%s) the switch explains", async (check) => {
  faceId[check].mockResolvedValue(false);
  await signedIn();
  await flip();
  expect(await screen.findByText(t("faceIdNotSetUp"))).toBeTruthy();
  expect(faceId.authenticateAsync).not.toHaveBeenCalled();
  expect(checked()).toBe(false);
});

test("a setting that can't be saved says something went wrong", async () => {
  await signedIn();
  secureStore.setItemAsync.mockRejectedValue(new Error("keychain"));
  await flip();
  expect(await screen.findByText(t("somethingWentWrong"))).toBeTruthy();
  expect(checked()).toBe(false);
});

test("with the lock on, a start shows only the lock screen until Face ID succeeds", async () => {
  mockStore.set(SETTING, "on");
  faceId.authenticateAsync.mockResolvedValue(NO);
  await renderRouter("./src/app");
  expect(await screen.findByRole("header", { name: t("locked") })).toBeTruthy();
  expect(screen.getByRole("button", { name: t("tryAgain") })).toBeTruthy();
  expect(screen.getByRole("button", { name: t("signOut") })).toBeTruthy();
  expect(screen.queryByRole("button", { name: t("passkeyButton"), includeHiddenElements: true })).toBeNull();
  expect(screen.queryByText("Test Person", { includeHiddenElements: true })).toBeNull();
  expect(screen.queryByTestId("state-empty-scroll", { includeHiddenElements: true })).toBeNull();
  expect(sent).toEqual([]);

  faceId.authenticateAsync.mockResolvedValue(YES);
  await press(t("tryAgain"));
  expect(await screen.findByTestId("state-empty-scroll")).toBeTruthy();
  expect(locked()).toBeNull();
});

test("the lock shows after 60 seconds away", async () => {
  mockStore.set(SETTING, "on");
  const app = await signedIn();
  faceId.authenticateAsync.mockResolvedValue(NO);
  await away(60_000);
  expect(locked()).toBeTruthy();
  expect(screen.queryByRole("button", { name: t("passkeyButton"), includeHiddenElements: true })).toBeNull();

  // Cancelled again: still locked.
  await press(t("tryAgain"));
  expect(locked()).toBeTruthy();

  const before = sent.length;
  faceId.authenticateAsync.mockResolvedValue(YES);
  await press(t("tryAgain"));
  await waitFor(() => expect(locked()).toBeNull());
  // Back where the person was, with nothing asked of the server again.
  expect(app.getPathname()).toBe("/account");
  expect(sent).toHaveLength(before);
});

test("not after 10 seconds", async () => {
  mockStore.set(SETTING, "on");
  await signedIn();
  await away(10_000);
  expect(locked()).toBeNull();
  expect(cover()).toBeNull();
});

test("with the lock off, a long time away doesn't lock", async () => {
  await signedIn();
  await away(3_600_000);
  expect(locked()).toBeNull();
});

test("a failed Face ID check that throws keeps the lock up", async () => {
  mockStore.set(SETTING, "on");
  faceId.authenticateAsync.mockRejectedValue(new Error("Face ID"));
  await renderRouter("./src/app");
  expect(await screen.findByRole("header", { name: t("locked") })).toBeTruthy();
  await press(t("tryAgain"));
  expect(locked()).toBeTruthy();
});

test("Sign Out works from the lock screen without unlocking", async () => {
  mockStore.set(SETTING, "on");
  faceId.authenticateAsync.mockResolvedValue(NO);
  const app = await renderRouter("./src/app");
  await screen.findByRole("header", { name: t("locked") });
  await press(t("signOut"));
  expect(await screen.findByRole("button", { name: t("passkeyButton") })).toBeTruthy();
  expect(app.getPathname()).toBe("/sign-in");
  expect(mockStore.has(TOKEN)).toBe(false);
  expect(sent).toEqual(["DELETE /api/v1/session"]);
});

test("a Sign Out the Keychain refuses says something went wrong", async () => {
  mockStore.set(SETTING, "on");
  faceId.authenticateAsync.mockResolvedValue(NO);
  const alert = jest.spyOn(Alert, "alert").mockImplementation(() => {});
  await renderRouter("./src/app");
  await screen.findByRole("header", { name: t("locked") });
  secureStore.deleteItemAsync.mockRejectedValue(new Error("keychain"));
  secureStore.setItemAsync.mockRejectedValue(new Error("keychain"));
  await press(t("signOut"));
  await waitFor(() => expect(alert).toHaveBeenCalledWith(t("somethingWentWrong")));
});

test.each(["inactive", "background"])("the cover is drawn while the app is %s, lock on or off", async (state) => {
  await signedIn();
  expect(cover()).toBeNull();
  await change(state);
  expect(cover()).toBeTruthy();
  await change("active");
  expect(cover()).toBeNull();
});

test("a system sheet the app opened isn't covered, but leaving the app still is", async () => {
  await signedIn();
  let close!: () => void;
  const sheet = withSystemSheet(() => new Promise<void>((done) => (close = done)));
  await change("inactive");
  expect(cover()).toBeNull();
  await change("background");
  expect(cover()).toBeTruthy();
  // It stays up on the way back.
  await change("inactive");
  expect(cover()).toBeTruthy();
  await change("active");
  close();
  await sheet;
  await change("inactive");
  expect(cover()).toBeTruthy();
});
