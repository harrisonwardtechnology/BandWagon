// A failure shown only as "Something went wrong" is also reported, once, so a
// problem on a real iPhone can be looked into. Normal failures aren't.
import { act, fireEvent, renderRouter, screen, waitFor } from "expo-router/testing-library";
import { router } from "expo-router";
import { Alert, Linking } from "react-native";

import { clearPending } from "../src/auth/code";
import { endOffer } from "../src/auth/offer";
import { t } from "../src/strings";

const mockStore = new Map<string, string>();
jest.mock("expo-secure-store", () => ({
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: 6,
  getItemAsync: jest.fn(async (key: string) => mockStore.get(key) ?? null),
  setItemAsync: jest.fn(),
  deleteItemAsync: jest.fn(),
}));
jest.mock("@expo/app-integrity", () => ({
  isSupported: true,
  generateAssertionAsync: jest.fn(async () => "assertion"),
}));
jest.mock("expo-file-system", () => ({
  Paths: { cache: "file:///cache" },
  File: class {
    uri = "file:///cache/bandwagon-data.json";
    exists = false;
    create() {}
    async write() {}
  },
}));
jest.mock("expo-sharing", () => ({ shareAsync: jest.fn() }));
jest.mock("expo-local-authentication", () => ({
  hasHardwareAsync: async () => true,
  isEnrolledAsync: async () => true,
  authenticateAsync: jest.fn(),
}));
jest.mock("react-native-passkeys", () => ({ get: jest.fn(), create: jest.fn() }));
jest.mock("expo-application", () => ({ nativeApplicationVersion: "1.0.0", nativeBuildVersion: "7" }));
// This phone has run the app before. A first start is fresh-install.test.tsx's job.
jest.mock("../src/session/freshInstall", () => ({ clearIfFreshInstall: async () => {} }));
jest.mock("../src/config", () => ({ apiBaseUrl: () => "https://bandwagon.club" }));
jest.mock("expo-status-bar", () => ({ StatusBar: () => null }));

const passkeys = jest.requireMock("react-native-passkeys") as { get: jest.Mock; create: jest.Mock };
const secureStore = jest.requireMock("expo-secure-store") as { setItemAsync: jest.Mock; deleteItemAsync: jest.Mock };
const { generateAssertionAsync } = jest.requireMock("@expo/app-integrity") as { generateAssertionAsync: jest.Mock };
const shareAsync = (jest.requireMock("expo-sharing") as { shareAsync: jest.Mock }).shareAsync;

const { authenticateAsync } = jest.requireMock("expo-local-authentication") as { authenticateAsync: jest.Mock };

const TOKEN = "bandwagon.sessionToken";
const SESSION = { person: { id: "p", displayName: "Test Person", type: "adult" }, householdId: null, communities: [] };

type Reply = { status: number; body: unknown };
type Report = { headers: Record<string, string>; body: { message: string; stack: string; screen: string } };
let reports: Report[] = [];
let routes: Record<string, () => Reply>;
// Each test starts in its own hour, so the limit of 5 a minute never mixes two tests.
let now = 1_000_000;

const ok = (body: unknown): Reply => ({ status: 200, body });
const fail = (status: number, code: string): Reply => ({ status, body: { error: { code, message: "Server words." } } });

beforeEach(async () => {
  now += 3_600_000;
  jest.restoreAllMocks();
  secureStore.setItemAsync.mockReset().mockImplementation(async (key: string, value: string) => void mockStore.set(key, value));
  secureStore.deleteItemAsync.mockReset().mockImplementation(async (key: string) => void mockStore.delete(key));
  await clearPending();
  endOffer();
  mockStore.clear();
  mockStore.set("bandwagon.attestKeyId", "key-1");
  authenticateAsync.mockReset().mockResolvedValue({ success: true });
  shareAsync.mockReset().mockResolvedValue(undefined);
  passkeys.get.mockReset().mockResolvedValue({ id: "credential" });
  passkeys.create.mockReset().mockResolvedValue({ id: "credential" });
  reports = [];
  routes = {
    "/api/v1/attest/challenge": () => ok({ challenge: "nonce" }),
    "/api/v1/auth/code/request": () => ok({ challengeId: "challenge" }),
    "/api/v1/auth/code/verify": () => ok({ token: "token-1" }),
    "/api/v1/auth/passkey/options": () => ok({ flowId: "flow", options: { challenge: "c" } }),
    "/api/v1/auth/passkey/verify": () => ok({ token: "token-1" }),
    "/api/v1/passkeys/options": () => ok({ flowId: "flow", options: { challenge: "c" } }),
    "/api/v1/session": () => ok(SESSION),
    "/api/v1/devices": () => ok({ devices: [{ id: "this", label: "iPhone 17", lastSeenAt: "2026-01-02T00:00:00.000Z", current: true, signedIn: true }] }),
    "/api/v1/devices/this": () => ok({ ok: true }),
    "/api/v1/account": () => ok({ requests: [], deletionBlockers: [] }),
    "/api/v1/account/deletion": () => fail(500, "server_problem"),
    "/api/v1/account/export": () => ok({ person: { name: "Test Person" } }),
    "/api/v1/client-errors": () => ok({ ok: true }),
  };
  global.fetch = jest.fn(async (url: string, init: { headers: Record<string, string>; body?: string }) => {
    const path = url.replace("https://bandwagon.club", "");
    if (path === "/api/v1/client-errors") reports.push({ headers: init.headers, body: JSON.parse(init.body!) });
    const reply = routes[path]();
    return {
      ok: reply.status < 400,
      status: reply.status,
      headers: { get: () => null },
      text: async () => JSON.stringify(reply.body),
    };
  }) as unknown as typeof fetch;
});

const press = (name: string) => fireEvent.press(screen.getByRole("button", { name }));
const said = (key: Parameters<typeof t>[0]) => screen.findByText(t(key));
/** Lets a report finish, or find that it has nothing to send. */
const settle = () => act(async () => void (await jest.advanceTimersByTimeAsync(20)));

/** renderRouter() puts its own clock in, so this test's hour is set after it. */
async function start() {
  await renderRouter("./src/app");
  jest.spyOn(Date, "now").mockImplementation(() => now);
}

async function signedOut() {
  await start();
  await screen.findByRole("button", { name: t("passkeyButton") });
}

async function signedIn(path: string) {
  mockStore.set(TOKEN, "token-1");
  await start();
  await screen.findByTestId("state-empty-scroll");
  await act(async () => router.navigate(path as never));
}

const native = (message: string, code: string) => Object.assign(new Error(message), { code });

async function expectOneReport(message: string, on: string) {
  await settle();
  expect(reports.map(({ body }) => ({ message: body.message, screen: body.screen }))).toEqual([{ message, screen: on }]);
}

test("a passkey error from the iPhone on Sign In sends one report", async () => {
  passkeys.get.mockRejectedValue(native("The passkey authorization failed", "ERR_PASSKEY_AUTHORIZATION_FAILED"));
  await signedOut();
  await press(t("passkeyButton"));
  await said("somethingWentWrong");
  await expectOneReport("The passkey authorization failed", "(auth)/sign-in");
  expect(reports[0].headers["x-bandwagon-attest-key"]).toBe("key-1");
});

test("Apple refusing the app check sends one report with Apple's code", async () => {
  generateAssertionAsync.mockRejectedValueOnce(native("Unknown system failure", "ERR_APP_INTEGRITY_SYSTEM_FAILURE"));
  await signedOut();
  await press(t("passkeyButton"));
  await said("somethingWentWrong");
  await expectOneReport("server_problem (Apple: SYSTEM_FAILURE)", "(auth)/sign-in");
});

test("and so does one while adding a passkey", async () => {
  passkeys.create.mockRejectedValue(native("The passkey request failed", "ERR_PASSKEY_REQUEST_FAILED"));
  await signedIn("/account/passkeys");
  await press(t("addPasskey"));
  await said("somethingWentWrong");
  await expectOneReport("The passkey request failed", "(app)/account/passkeys");
  expect(reports[0].headers.authorization).toBe("Bearer token-1");
});

test("a token the Keychain won't save sends one report", async () => {
  await signedOut();
  secureStore.setItemAsync.mockRejectedValue(new Error("Keychain save refused"));
  await press(t("passkeyButton"));
  await said("somethingWentWrong");
  await expectOneReport("Keychain save refused", "(auth)/sign-in");
});

test("a lock setting the Keychain won't save sends one report", async () => {
  await signedIn("/account");
  secureStore.setItemAsync.mockRejectedValue(new Error("Keychain save refused"));
  await fireEvent.press(screen.getByRole("switch", { name: t("faceIdLock") }));
  await said("somethingWentWrong");
  await expectOneReport("Keychain save refused", "(app)/account");
});

test("a share that fails sends one report, with nothing from the file", async () => {
  shareAsync.mockRejectedValue(new Error("Sharing failed"));
  await signedIn("/account/privacy");
  await press(t("downloadData"));
  await said("somethingWentWrong");
  await expectOneReport("Sharing failed", "(app)/account/privacy");
  expect(JSON.stringify(reports)).not.toContain("Test Person");
});

test.each([
  ["Account", "/account", "(app)/account", () => press(t("signOut"))],
  ["Your Phones", "/account/phones", "(app)/account/phones", async () => {
    await screen.findByText("iPhone 17");
    await press("Remove iPhone 17");
    const buttons = (Alert.alert as jest.Mock).mock.calls.at(-1)[2];
    await act(async () => buttons[1].onPress());
  }],
])("a sign-out the Keychain refuses, from %s, sends one report", async (_name, path, on, leave) => {
  const alert = jest.spyOn(Alert, "alert").mockImplementation(() => {});
  await signedIn(path);
  secureStore.deleteItemAsync.mockRejectedValue(new Error("Keychain delete refused"));
  secureStore.setItemAsync.mockRejectedValue(new Error("Keychain save refused"));
  await leave();
  await waitFor(() => expect(alert).toHaveBeenLastCalledWith(t("somethingWentWrong")));
  await expectOneReport("Keychain save refused", on);
  // The server has already ended this token, so the app's key goes along to be counted by.
  expect(reports[0].headers["x-bandwagon-attest-key"]).toBe("key-1");
});

test("a sign-out the Keychain refuses on the lock screen sends one report", async () => {
  const alert = jest.spyOn(Alert, "alert").mockImplementation(() => {});
  authenticateAsync.mockResolvedValue({ success: false });
  mockStore.set(TOKEN, "token-1");
  mockStore.set("bandwagon.faceIdLock", "on");
  await start();
  await screen.findByRole("header", { name: t("locked") });
  secureStore.deleteItemAsync.mockRejectedValue(new Error("Keychain delete refused"));
  secureStore.setItemAsync.mockRejectedValue(new Error("Keychain save refused"));
  await press(t("signOut"));
  await waitFor(() => expect(alert).toHaveBeenLastCalledWith(t("somethingWentWrong")));
  await settle();
  expect(reports.map(({ body }) => body.message)).toEqual(["Keychain save refused"]);
});

test("a web page that won't open sends one report", async () => {
  const alert = jest.spyOn(Alert, "alert").mockImplementation(() => {});
  jest.spyOn(Linking, "openURL").mockRejectedValue(new Error("Unable to open the page"));
  await signedIn("/account/about");
  await fireEvent.press(screen.getByRole("link", { name: t("privacyLink") }));
  await waitFor(() => expect(alert).toHaveBeenLastCalledWith(t("somethingWentWrong")));
  await expectOneReport("Unable to open the page", "(app)/account/about");
});

test("a server problem during an account deletion sends one report, without the phrase typed", async () => {
  await signedIn("/account/delete");
  await fireEvent.changeText(await screen.findByLabelText(t("confirmationLabel")), "MY TYPED WORDS");
  await press(t("deleteAccount"));
  await said("somethingWentWrong");
  await expectOneReport("server_problem", "(app)/account/delete");
  expect(JSON.stringify(reports)).not.toContain("Server words");
  expect(JSON.stringify(reports)).not.toContain("TYPED");
});

test("an address and a code that were typed never reach a report", async () => {
  await signedOut();
  await fireEvent.changeText(screen.getByLabelText(t("addressLabel")), "pat.doe@example.test");
  await press(t("sendCode"));
  await screen.findByRole("header", { name: t("checkMessages") });
  // Even from an error whose own words hold them.
  secureStore.setItemAsync.mockRejectedValue(new Error("Could not save for pat.doe@example.test with 987654"));
  await fireEvent.changeText(screen.getByLabelText(t("codeLabel")), "987654");
  await press(t("codeSubmit"));
  await said("somethingWentWrong");
  await expectOneReport("Could not save for [removed] with [removed]", "(auth)/code");
  expect(JSON.stringify(reports)).not.toMatch(/pat\.doe|987654/);
});

test("a closed passkey sheet, no network and Face ID turned off send nothing", async () => {
  await signedOut();
  passkeys.get.mockRejectedValue(native("closed", "ERR_USER_CANCELLED"));
  await press(t("passkeyButton"));
  await waitFor(() => expect(passkeys.get).toHaveBeenCalledTimes(1));

  passkeys.get.mockRejectedValue(native("Biometrics must be enabled", "ERR_BIOMETRIC"));
  await press(t("passkeyButton"));
  await said("passkeyNeedsFaceId");

  routes["/api/v1/auth/passkey/options"] = () => {
    throw new TypeError("Network request failed");
  };
  await press(t("passkeyButton"));
  await said("youAreOffline");
  await settle();
  expect(reports).toEqual([]);
});

test.each([
  ["youAreOffline", () => {
    throw new TypeError("Network request failed");
  }],
  ["notAvailable", () => fail(503, "unavailable")],
] as const)("an Account action that ends at %s sends nothing", async (words, failure) => {
  routes["/api/v1/account/export"] = failure;
  await signedIn("/account/privacy");
  await press(t("downloadData"));
  await said(words);
  await settle();
  expect(reports).toEqual([]);
});
