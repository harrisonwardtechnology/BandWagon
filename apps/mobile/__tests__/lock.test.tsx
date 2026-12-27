import { act, fireEvent, renderRouter, screen, waitFor } from "expo-router/testing-library";
import { router } from "expo-router";
import { Alert, AppState } from "react-native";

import { withSystemSheet } from "../src/session/sheets";
import { shareMyData } from "../src/account/export";
import { authedRequest } from "../src/session/store";
import { t } from "../src/strings";

const mockStore = new Map<string, string>();
jest.mock("expo-secure-store", () => ({
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: 6,
  getItemAsync: jest.fn(async (key: string) => mockStore.get(key) ?? null),
  setItemAsync: jest.fn(async (key: string, value: string) => void mockStore.set(key, value)),
  deleteItemAsync: jest.fn(async (key: string) => void mockStore.delete(key)),
}));
const mockFiles = new Map<string, string>();
/** Runs while the export is being written. */
let mockWriting: () => Promise<void> = async () => {};
jest.mock("expo-file-system", () => ({
  Paths: { cache: "file:///cache" },
  File: class {
    uri: string;
    constructor(folder: string, name: string) {
      this.uri = `${folder}/${name}`;
    }
    get exists() {
      return mockFiles.has(this.uri);
    }
    create() {
      mockFiles.set(this.uri, "");
    }
    async write(text: string) {
      mockFiles.set(this.uri, text);
      await mockWriting();
    }
    delete() {
      mockFiles.delete(this.uri);
    }
  },
}));
jest.mock("expo-sharing", () => ({ shareAsync: jest.fn(async () => {}) }));
jest.mock("expo-local-authentication", () => ({
  hasHardwareAsync: jest.fn(),
  isEnrolledAsync: jest.fn(),
  authenticateAsync: jest.fn(),
}));
jest.mock("react-native-passkeys", () => ({}));
// This phone has run the app before. A first start is fresh-install.test.tsx's job.
jest.mock("../src/session/freshInstall", () => ({ clearIfFreshInstall: async () => {} }));
jest.mock("../src/config", () => ({ apiBaseUrl: () => "https://bandwagon.club" }));
jest.mock("@expo/app-integrity", () => ({ isSupported: true }));
jest.mock("expo-status-bar", () => ({ StatusBar: () => null }));

const faceId = jest.requireMock("expo-local-authentication") as {
  hasHardwareAsync: jest.Mock;
  isEnrolledAsync: jest.Mock;
  authenticateAsync: jest.Mock;
};
const secureStore = jest.requireMock("expo-secure-store") as { setItemAsync: jest.Mock; deleteItemAsync: jest.Mock };

const shareAsync = (jest.requireMock("expo-sharing") as { shareAsync: jest.Mock }).shareAsync;

const TOKEN = "bandwagon.sessionToken";
const SETTING = "bandwagon.faceIdLock";
const YES = { success: true };
const NO = { success: false, error: "user_cancel" };

const listeners = new Set<(state: string) => void>();
let now = 1_000_000;
let sent: string[] = [];
/** Set to hold the export's answer until the test lets it go. */
let exportAnswer: Promise<void> | null = null;
let refuseDevices = false;

beforeEach(() => {
  mockStore.clear();
  mockStore.set(TOKEN, "token-1");
  jest.clearAllMocks();
  listeners.clear();
  (AppState as { currentState: unknown }).currentState = "active";
  mockFiles.clear();
  mockWriting = async () => {};
  exportAnswer = null;
  refuseDevices = false;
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
    if (url.endsWith("/export")) await exportAnswer;
    if (refuseDevices && url.endsWith("/devices")) {
      const error = { code: "not_signed_in", message: "Sign in to keep going." };
      return { ok: false, status: 401, headers: { get: () => null }, text: async () => JSON.stringify({ error }) };
    }
    const phone = { id: "old", label: "iPhone 12", lastSeenAt: "2026-01-02T00:00:00.000Z", current: false, signedIn: true };
    const body =
      url.endsWith("/devices")
        ? { devices: [phone] }
        : init.method === "DELETE"
        ? { ok: true }
        : url.endsWith("/session")
          ? { person: { id: "p", displayName: "Test Person", type: "adult" }, householdId: null, communities: [] }
          : { dashboard: {} };
    return { ok: true, status: 200, headers: { get: () => null }, text: async () => JSON.stringify(body) };
  }) as unknown as typeof fetch;
});

const change = (state: string) =>
  act(async () => {
    (AppState as { currentState: unknown }).currentState = state;
    [...listeners].forEach((listener) => listener(state));
  });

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

test("turning the lock off takes a successful Face ID too, and a refusal says it's still on", async () => {
  mockStore.set(SETTING, "on");
  await signedIn();
  faceId.authenticateAsync.mockResolvedValue(NO);
  await flip();
  expect(await screen.findByText(t("lockStillOn"))).toBeTruthy();
  expect(checked()).toBe(true);
  expect(mockStore.get(SETTING)).toBe("on");

  faceId.authenticateAsync.mockResolvedValue(YES);
  await flip();
  expect(checked()).toBe(false);
  expect(mockStore.has(SETTING)).toBe(false);
  expect(screen.queryByText(t("lockStillOn"))).toBeNull();
});

test("a refused Face ID while turning the lock on says it's still off", async () => {
  await signedIn();
  faceId.authenticateAsync.mockResolvedValue(NO);
  await flip();
  expect(await screen.findByText(t("lockStillOff"))).toBeTruthy();
  expect(checked()).toBe(false);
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

test("iOS stopping the app before it hears about the background still locks", async () => {
  mockStore.set(SETTING, "on");
  await signedIn();
  faceId.authenticateAsync.mockResolvedValue(NO);
  jest.spyOn(Date, "now").mockImplementation(() => now);
  await change("inactive");
  // The app was stopped here, so "background" is only heard on the way back.
  now += 61_000;
  await change("background");
  await change("inactive");
  await change("active");
  expect(locked()).toBeTruthy();
});

test("and so does a long time away in which it never heard about the background", async () => {
  mockStore.set(SETTING, "on");
  await signedIn();
  faceId.authenticateAsync.mockResolvedValue(NO);
  jest.spyOn(Date, "now").mockImplementation(() => now);
  await change("inactive");
  now += 61_000;
  await change("active");
  expect(locked()).toBeTruthy();
});

test("coming back from a system sheet, a few times over, doesn't lock", async () => {
  mockStore.set(SETTING, "on");
  await signedIn();
  jest.spyOn(Date, "now").mockImplementation(() => now);
  // Longer than a minute in all, but each one is timed on its own.
  for (let i = 0; i < 3; i++) {
    await change("inactive");
    now += 30_000;
    await change("active");
    now += 30_000;
  }
  expect(locked()).toBeNull();
});

test("a Face ID prompt left up for over a minute unlocks once, and doesn't lock again", async () => {
  mockStore.set(SETTING, "on");
  await signedIn();
  let answer!: (result: object) => void;
  faceId.authenticateAsync.mockImplementation(() => new Promise((done) => (answer = done)));
  await away(60_000);
  expect(locked()).toBeTruthy();
  await change("inactive");
  now += 61_000;
  await act(async () => answer(YES));
  await change("active");
  expect(locked()).toBeNull();
});

test("nothing can be asked of the server while locked, and sign-out still can", async () => {
  mockStore.set(SETTING, "on");
  await signedIn();
  faceId.authenticateAsync.mockResolvedValue(NO);
  await away(60_000);
  expect(locked()).toBeTruthy();
  sent = [];
  // As if something behind the lock were pressed.
  await act(async () => {
    await expect(authedRequest("/api/v1/devices/old", { method: "DELETE" })).rejects.toMatchObject({
      problem: { code: "not_signed_in" },
    });
    await shareMyData();
  });
  expect(sent).toEqual([]);
  expectNothingShared();
  // Being refused isn't being signed out.
  expect(locked()).toBeTruthy();
  expect(mockStore.get(TOKEN)).toBe("token-1");

  // Account, behind the lock, has a Sign Out too. The lock's is drawn last.
  await fireEvent.press(screen.getAllByRole("button", { name: t("signOut") }).at(-1)!);
  await screen.findByRole("button", { name: t("passkeyButton") });
  expect(sent).toEqual(["DELETE /api/v1/devices/current/push-token", "DELETE /api/v1/session"]);
});

test("nor before the first unlock, and afterwards it can", async () => {
  mockStore.set(SETTING, "on");
  faceId.authenticateAsync.mockResolvedValue(NO);
  await renderRouter("./src/app");
  await screen.findByRole("header", { name: t("locked") });
  await act(async () => void (await expect(authedRequest("/api/v1/devices")).rejects.toThrow()));
  expect(sent).toEqual([]);
  faceId.authenticateAsync.mockResolvedValue(YES);
  await press(t("tryAgain"));
  await screen.findByTestId("state-empty-scroll");
  await act(async () => void (await authedRequest("/api/v1/devices")));
  expect(sent).toEqual(["GET /api/v1/session", "GET /api/v1/devices"]);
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
  expect(sent).toEqual(["DELETE /api/v1/devices/current/push-token", "DELETE /api/v1/session"]);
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

/** Presses Download My Data and holds the server's answer. Returns how to let it arrive. */
async function download() {
  await signedIn();
  await act(async () => router.navigate("/account/privacy"));
  let answer!: () => void;
  exportAnswer = new Promise((done) => (answer = done));
  await press(t("downloadData"));
  await waitFor(() => expect(sent).toContain("GET /api/v1/account/export"));
  return () => act(async () => answer());
}

async function leave() {
  jest.spyOn(Date, "now").mockImplementation(() => now);
  await change("inactive");
  await change("background");
}

async function comeBack(after: number) {
  now += after;
  await change("inactive");
  await change("active");
}

function expectNothingShared() {
  expect(shareAsync).not.toHaveBeenCalled();
  expect(mockFiles.size).toBe(0);
}

test("an export that arrives after the app locked is not shared", async () => {
  mockStore.set(SETTING, "on");
  const arrive = await download();
  faceId.authenticateAsync.mockResolvedValue(NO);
  await away(60_000);
  await arrive();
  expect(locked()).toBeTruthy();
  expectNothingShared();
});

test("nor one that's handled before iOS says the app is back", async () => {
  mockStore.set(SETTING, "on");
  const arrive = await download();
  faceId.authenticateAsync.mockResolvedValue(NO);
  await leave();
  await arrive();
  expect(shareAsync).not.toHaveBeenCalled();
  await comeBack(60_000);
  expectNothingShared();
});

test("nor one that arrives after unlocking again", async () => {
  mockStore.set(SETTING, "on");
  const arrive = await download();
  await away(60_000);
  await waitFor(() => expect(locked()).toBeNull());
  await arrive();
  expectNothingShared();
});

test("a lock while the file is being written stops the share and removes the file", async () => {
  mockStore.set(SETTING, "on");
  const arrive = await download();
  faceId.authenticateAsync.mockResolvedValue(NO);
  mockWriting = async () => {
    jest.spyOn(Date, "now").mockImplementation(() => now);
    [...listeners].forEach((listener) => listener("background"));
    now += 60_000;
    [...listeners].forEach((listener) => listener("active"));
  };
  await arrive();
  expect(locked()).toBeTruthy();
  expectNothingShared();
});

test("an export that arrives after the session ended is not shared", async () => {
  const arrive = await download();
  refuseDevices = true;
  await act(async () => void (await authedRequest("/api/v1/devices").catch(() => {})));
  await arrive();
  expectNothingShared();
});

test("a short trip away still gets the share sheet on the way back", async () => {
  mockStore.set(SETTING, "on");
  const arrive = await download();
  await leave();
  await arrive();
  expect(shareAsync).not.toHaveBeenCalled();
  await comeBack(10_000);
  await waitFor(() => expect(shareAsync).toHaveBeenCalled());
  await waitFor(() => expect(mockFiles.size).toBe(0));
});

test("a Remove alert left open across a lock does nothing when pressed", async () => {
  mockStore.set(SETTING, "on");
  const alert = jest.spyOn(Alert, "alert").mockImplementation(() => {});
  await signedIn();
  await act(async () => router.navigate("/account/phones"));
  await screen.findByText("iPhone 12");
  await press("Remove iPhone 12");
  const remove = (alert.mock.calls.at(-1)![2] as { onPress?: () => void }[])[1].onPress!;

  faceId.authenticateAsync.mockResolvedValue(NO);
  await away(60_000);
  await act(async () => remove());
  faceId.authenticateAsync.mockResolvedValue(YES);
  await press(t("tryAgain"));
  await waitFor(() => expect(locked()).toBeNull());
  await act(async () => remove());
  expect(sent.filter((call) => call.startsWith("DELETE"))).toEqual([]);
});
