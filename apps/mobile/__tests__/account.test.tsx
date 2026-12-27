import { act, fireEvent, renderRouter, screen, waitFor } from "expo-router/testing-library";
import { router } from "expo-router";
import { Alert, Linking } from "react-native";

import { t } from "../src/strings";

const mockStore = new Map<string, string>();
jest.mock("expo-secure-store", () => ({
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: 6,
  getItemAsync: jest.fn(async (key: string) => mockStore.get(key) ?? null),
  setItemAsync: jest.fn(async (key: string, value: string) => void mockStore.set(key, value)),
  deleteItemAsync: jest.fn(async (key: string) => void mockStore.delete(key)),
}));
const mockFiles = new Map<string, string>();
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
    }
    delete() {
      mockFiles.delete(this.uri);
    }
  },
}));
jest.mock("expo-sharing", () => ({ shareAsync: jest.fn() }));
jest.mock("expo-local-authentication", () => ({
  hasHardwareAsync: jest.fn(),
  isEnrolledAsync: jest.fn(),
  authenticateAsync: jest.fn(),
}));
jest.mock("react-native-passkeys", () => ({ create: jest.fn() }));
jest.mock("expo-application", () => ({ nativeApplicationVersion: "1.0.0", nativeBuildVersion: "7" }));
// This phone has run the app before. A first start is fresh-install.test.tsx's job.
jest.mock("../src/session/freshInstall", () => ({ clearIfFreshInstall: async () => {} }));
let mockServer = "https://bandwagon.club";
jest.mock("../src/config", () => ({ apiBaseUrl: () => mockServer }));
jest.mock("@expo/app-integrity", () => ({ isSupported: true }));
jest.mock("expo-status-bar", () => ({ StatusBar: () => null }));

const secureStore = jest.requireMock("expo-secure-store") as { setItemAsync: jest.Mock; deleteItemAsync: jest.Mock };
const shareAsync = (jest.requireMock("expo-sharing") as { shareAsync: jest.Mock }).shareAsync;
const create = (jest.requireMock("react-native-passkeys") as { create: jest.Mock }).create;

const EXPORT_FILE = "file:///cache/bandwagon-data.json";

type Reply = { status: number; body: unknown; retryAfter?: string };
type Sent = { path: string; method: string; body?: string };
let sent: Sent[] = [];
let routes: Record<string, () => Reply>;

const ok = (body: unknown): Reply => ({ status: 200, body });
const problem = (status: number, code: string, message: string, retryAfter?: string): Reply => ({
  status,
  body: { error: { code, message } },
  retryAfter,
});

const phone = (id: string, label: string, more: object = {}) => ({
  id,
  label,
  platform: "ios",
  appVersion: null,
  createdAt: "2026-01-01T00:00:00.000Z",
  lastSeenAt: "2026-01-02T00:00:00.000Z",
  current: false,
  signedIn: true,
  alertsOn: false,
  ...more,
});
const THIS = phone("this", "iPhone 17", { current: true });
const OLD = phone("old", "iPhone 12", { signedIn: false });
let devices = [THIS, OLD];

const SCHEDULED_FOR = "2027-03-05T18:00:00.000Z";
const request = (status: string) => ({
  id: "req-1",
  type: "delete_account",
  status,
  scheduledFor: SCHEDULED_FOR,
  requestedAt: "2026-12-01T00:00:00.000Z",
  completedAt: null,
  cancelledAt: null,
});
let account: { requests: unknown[]; deletionBlockers: unknown[] };

beforeEach(() => {
  mockStore.clear();
  mockServer = "https://bandwagon.club";
  mockStore.set("bandwagon.sessionToken", "token-1");
  mockFiles.clear();
  jest.clearAllMocks();
  secureStore.deleteItemAsync.mockReset().mockImplementation(async (key: string) => void mockStore.delete(key));
  secureStore.setItemAsync.mockReset().mockImplementation(async (key: string, value: string) => void mockStore.set(key, value));
  shareAsync.mockReset().mockResolvedValue(undefined);
  create.mockReset().mockResolvedValue({ id: "credential" });
  sent = [];
  devices = [THIS, OLD];
  account = { requests: [], deletionBlockers: [] };
  routes = {
    "GET /api/v1/session": () =>
      ok({ person: { id: "p", displayName: "Test Person", type: "adult" }, householdId: null, communities: [] }),
    "DELETE /api/v1/session": () => ok({ ok: true }),
    "GET /api/v1/devices": () => ok({ devices }),
    "DELETE /api/v1/devices/old": () => {
      devices = [THIS];
      return ok({ ok: true });
    },
    "DELETE /api/v1/devices/this": () => ok({ ok: true }),
    "POST /api/v1/passkeys/options": () => ok({ flowId: "flow", options: { challenge: "c" } }),
    "POST /api/v1/passkeys/verify": () => ok({ ok: true }),
    "GET /api/v1/account": () => ok(account),
    "GET /api/v1/account/export": () => ok({ person: { name: "Test Person" } }),
    "POST /api/v1/account/deletion": () => {
      account = { requests: [request("scheduled")], deletionBlockers: [] };
      return ok({ request: request("scheduled") });
    },
    "DELETE /api/v1/account/deletion/req-1": () => {
      account = { requests: [request("cancelled")], deletionBlockers: [] };
      return ok({ request: request("cancelled") });
    },
  };
  global.fetch = jest.fn(async (url: string, init: { method: string; body?: string }) => {
    const path = url.replace(mockServer, "");
    sent.push({ path, method: init.method, body: init.body });
    const reply = routes[`${init.method} ${path}`]();
    return {
      ok: reply.status < 400,
      status: reply.status,
      headers: { get: () => reply.retryAfter ?? null },
      text: async () => JSON.stringify(reply.body),
    };
  }) as unknown as typeof fetch;
});

const press = (name: string) => fireEvent.press(screen.getByRole("button", { name }));
const made = (method: string) => sent.filter((call) => call.method === method).map((call) => call.path);

async function open(path: string) {
  const app = await renderRouter("./src/app");
  await screen.findByTestId("state-empty-scroll");
  await act(async () => router.navigate(path as never));
  return app;
}

/** Presses the destructive button of the last alert. */
async function confirm(alert: jest.SpyInstance) {
  const buttons = alert.mock.calls.at(-1)![2] as { style?: string; onPress?: () => void }[];
  expect(buttons.map((b) => b.style)).toEqual(["cancel", "destructive"]);
  await act(async () => buttons[1].onPress!());
}

test("Account lists everything, and each row opens its screen", async () => {
  const app = await open("/account");
  for (const [label, path] of [
    ["yourPhones", "/account/phones"],
    ["passkeys", "/account/passkeys"],
    ["privacyAndData", "/account/privacy"],
    ["about", "/account/about"],
  ] as const) {
    await press(t(label));
    expect(app.getPathname()).toBe(path);
    await act(async () => router.back());
  }
  expect(screen.getByRole("switch", { name: t("faceIdLock") })).toBeTruthy();
  expect(screen.getByRole("button", { name: t("signOut") })).toBeTruthy();
});

test("Your Phones marks this iPhone and a phone that's signed out", async () => {
  await open("/account/phones");
  expect(await screen.findByText("iPhone 12")).toBeTruthy();
  expect(screen.getByText(t("thisIphone"))).toBeTruthy();
  expect(screen.getByText(t("signedOutPhone"))).toBeTruthy();
});

test("Your Phones says whether each phone gets alerts", async () => {
  devices = [phone("this", "iPhone 17", { current: true, alertsOn: true }), OLD];
  await open("/account/phones");
  await screen.findByText("iPhone 12");
  expect(screen.getAllByText("Alerts On")).toHaveLength(1);
  expect(screen.getAllByText("Alerts Off")).toHaveLength(1);
});

test("two phones of the same model are told apart by when each was last used", async () => {
  // The middle of the day, so it's the same date in every time zone the tests run in.
  devices = [
    phone("this", "iPhone 17", { current: true, lastSeenAt: "2026-12-20T12:00:00.000Z" }),
    phone("old", "iPhone 17", { lastSeenAt: "2026-03-05T12:00:00.000Z" }),
  ];
  await open("/account/phones");
  await screen.findAllByText("iPhone 17");
  for (const one of devices) {
    const date = new Date(one.lastSeenAt).toLocaleDateString(undefined, { year: "numeric", month: "long", day: "numeric" });
    expect(screen.getByText(`Last Used ${date}`)).toBeTruthy();
  }
});

test("removing another phone asks first, then refreshes the list", async () => {
  const alert = jest.spyOn(Alert, "alert").mockImplementation(() => {});
  await open("/account/phones");
  await screen.findByText("iPhone 12");
  await press("Remove iPhone 12");
  expect(alert.mock.calls.at(-1)![0]).toBe("Remove iPhone 12?");
  expect(made("DELETE")).toEqual([]);
  await confirm(alert);
  await waitFor(() => expect(screen.queryByText("iPhone 12")).toBeNull());
  expect(made("DELETE")).toEqual(["/api/v1/devices/old"]);
  expect(screen.getByText("iPhone 17")).toBeTruthy();
  expect(mockStore.get("bandwagon.sessionToken")).toBe("token-1");
});

test("removing this phone signs out", async () => {
  const alert = jest.spyOn(Alert, "alert").mockImplementation(() => {});
  const app = await open("/account/phones");
  await screen.findByText("iPhone 17");
  await press("Remove iPhone 17");
  await confirm(alert);
  await screen.findByRole("button", { name: t("passkeyButton") });
  expect(app.getPathname()).toBe("/sign-in");
  expect(mockStore.has("bandwagon.sessionToken")).toBe(false);
});

test("a removal that fails says why and keeps the phone signed in", async () => {
  const alert = jest.spyOn(Alert, "alert").mockImplementation(() => {});
  routes["DELETE /api/v1/devices/this"] = () => problem(503, "unavailable", "Not open.");
  await open("/account/phones");
  await screen.findByText("iPhone 17");
  await press("Remove iPhone 17");
  await confirm(alert);
  expect(await screen.findByText(t("notAvailable"))).toBeTruthy();
  expect(mockStore.get("bandwagon.sessionToken")).toBe("token-1");
});

test("a list that can't load offers Try Again", async () => {
  const good = routes["GET /api/v1/devices"];
  routes["GET /api/v1/devices"] = () => problem(503, "unavailable", "Not open.");
  await open("/account/phones");
  expect(await screen.findByRole("header", { name: t("notAvailable") })).toBeTruthy();
  routes["GET /api/v1/devices"] = good;
  await press(t("tryAgain"));
  expect(await screen.findByText("iPhone 12")).toBeTruthy();
});

test("Add a Passkey creates one and says so", async () => {
  await open("/account/passkeys");
  await press(t("addPasskey"));
  expect(await screen.findByText(t("passkeyAdded"))).toBeTruthy();
  expect(made("POST")).toEqual(["/api/v1/passkeys/options", "/api/v1/passkeys/verify"]);
});

test("adding a passkey long after sign-in asks to sign in again", async () => {
  routes["POST /api/v1/passkeys/options"] = () => problem(403, "not_allowed", "For your security, sign in again.");
  await open("/account/passkeys");
  await press(t("addPasskey"));
  expect(await screen.findByText(t("signInAgainToAddPasskey"))).toBeTruthy();
});

test("a cancelled passkey sheet shows nothing", async () => {
  create.mockRejectedValue({ code: "ERR_USER_CANCELLED" });
  await open("/account/passkeys");
  await press(t("addPasskey"));
  await waitFor(() => expect(create).toHaveBeenCalled());
  expect(screen.queryByRole("alert")).toBeNull();
  expect(screen.queryByText(t("passkeyAdded"))).toBeNull();
});

test("adding a passkey when Face ID can't be used says what to do", async () => {
  // The code react-native-passkeys gives its BiometricException.
  create.mockRejectedValue(Object.assign(new Error("Biometrics must be enabled"), { code: "ERR_BIOMETRIC" }));
  await open("/account/passkeys");
  await press(t("addPasskey"));
  expect(
    await screen.findByText(
      "A passkey needs Face ID. Turn on Face ID for BandWagon in the iPhone's Settings app, or sign in with a code instead.",
    ),
  ).toBeTruthy();
  expect(screen.queryByText(t("passkeyAdded"))).toBeNull();
});

test("Download My Data writes the file, shares it and deletes it", async () => {
  let shared: string | undefined;
  shareAsync.mockImplementation(async (uri: string) => void (shared = mockFiles.get(uri)));
  const log = jest.spyOn(console, "log");
  await open("/account/privacy");
  await press(t("downloadData"));
  await waitFor(() => expect(shareAsync).toHaveBeenCalledWith(EXPORT_FILE, expect.anything()));
  expect(JSON.parse(shared!)).toEqual({ person: { name: "Test Person" } });
  await waitFor(() => expect(mockFiles.size).toBe(0));
  expect(log).not.toHaveBeenCalled();
});

test("the file is deleted when sharing fails", async () => {
  shareAsync.mockRejectedValue(new Error("share"));
  await open("/account/privacy");
  await press(t("downloadData"));
  expect(await screen.findByText(t("somethingWentWrong"))).toBeTruthy();
  expect(mockFiles.size).toBe(0);
});

test("too many downloads shows the wait", async () => {
  routes["GET /api/v1/account/export"] = () => problem(429, "too_many_requests", "Later.", "1800");
  await open("/account/privacy");
  await press(t("downloadData"));
  expect(await screen.findByText("Too Many Tries. Try Again in 30 Minutes.")).toBeTruthy();
  expect(shareAsync).not.toHaveBeenCalled();
});

test("a file left behind by a closed app is removed at the next start", async () => {
  mockFiles.set(EXPORT_FILE, "{}");
  await open("/account");
  expect(mockFiles.size).toBe(0);
});

test("Delete My Account is reached from Privacy and Data", async () => {
  const app = await open("/account/privacy");
  await press(t("deleteAccount"));
  expect(app.getPathname()).toBe("/account/delete");
});

test("a blocked deletion lists the blockers and hides the confirm field", async () => {
  account.deletionBlockers = [
    { key: "active_rides", message: "Complete or cancel active rides first." },
    { key: "organization_owner", message: "Transfer ownership first.", items: ["North Band"] },
  ];
  await open("/account/delete");
  expect(await screen.findByText("Complete or cancel active rides first.")).toBeTruthy();
  expect(screen.getByText("Transfer ownership first. (North Band)")).toBeTruthy();
  expect(screen.queryByLabelText(t("confirmationLabel"))).toBeNull();
  expect(screen.queryByRole("button", { name: t("deleteAccount") })).toBeNull();
});

const type = (text: string) => fireEvent.changeText(screen.getByLabelText(t("confirmationLabel")), text);

test("a wrong phrase shows the server's message", async () => {
  const message = 'Type "DELETE MY ACCOUNT" exactly to schedule deletion';
  routes["POST /api/v1/account/deletion"] = () => problem(400, "bad_request", message);
  await open("/account/delete");
  expect(await screen.findByText("Type DELETE MY ACCOUNT to Continue")).toBeTruthy();
  await type("delete");
  await press(t("deleteAccount"));
  expect(await screen.findByText(message)).toBeTruthy();
  expect(JSON.parse(sent.find((call) => call.method === "POST")!.body!)).toEqual({ confirmation: "delete" });
});

test("the right phrase schedules deletion, shows the date, and it can be cancelled", async () => {
  await open("/account/delete");
  await screen.findByLabelText(t("confirmationLabel"));
  await type("DELETE MY ACCOUNT");
  await press(t("deleteAccount"));
  const date = new Date(SCHEDULED_FOR).toLocaleDateString(undefined, { year: "numeric", month: "long", day: "numeric" });
  expect(await screen.findByText(t("deletionScheduled").replace("{date}", date))).toBeTruthy();
  expect(screen.queryByLabelText(t("confirmationLabel"))).toBeNull();
  await press(t("cancelDeletion"));
  expect(await screen.findByLabelText(t("confirmationLabel"))).toBeTruthy();
  expect(made("DELETE")).toEqual(["/api/v1/account/deletion/req-1"]);
});

test("a blocked deletion that's scheduled lists why, and states no certain date", async () => {
  account = {
    requests: [request("blocked")],
    deletionBlockers: [{ key: "active_rides", message: "Complete or cancel active rides first." }],
  };
  await open("/account/delete");
  expect(await screen.findByText("Complete or cancel active rides first.")).toBeTruthy();
  const date = new Date(SCHEDULED_FOR).toLocaleDateString(undefined, { year: "numeric", month: "long", day: "numeric" });
  expect(screen.getByText(t("deletionOnHold").replace("{date}", date))).toBeTruthy();
  expect(screen.queryByText(t("deletionScheduled").replace("{date}", date))).toBeNull();
  expect(screen.getByRole("button", { name: t("cancelDeletion") })).toBeTruthy();
  expect(screen.queryByLabelText(t("confirmationLabel"))).toBeNull();
});

test("a deletion being processed says it can't be cancelled", async () => {
  account.requests = [request("processing")];
  await open("/account/delete");
  expect(await screen.findByText(t("deletionProcessing"))).toBeTruthy();
  expect(screen.queryByRole("button", { name: t("cancelDeletion") })).toBeNull();
  expect(screen.queryByLabelText(t("confirmationLabel"))).toBeNull();
});

test("About shows the version, the tagline, who built it, and links to Privacy and Terms", async () => {
  const openURL = jest.spyOn(Linking, "openURL").mockResolvedValue(undefined);
  await open("/account/about");
  expect(screen.getByText("Version 1.0.0 (7)")).toBeTruthy();
  expect(screen.getByText(t("tagline"))).toBeTruthy();
  expect(screen.getByText(t("builtBy"))).toBeTruthy();
  await fireEvent.press(screen.getByRole("link", { name: t("privacyLink") }));
  await fireEvent.press(screen.getByRole("link", { name: t("termsLink") }));
  expect(openURL.mock.calls).toEqual([["https://bandwagon.club/privacy"], ["https://bandwagon.club/terms"]]);
});

test("About names the server only when it isn't the product's own", async () => {
  await open("/account/about");
  expect(screen.queryByText(/Server/)).toBeNull();
  await screen.unmount();
  mockServer = "https://staging.bandwagon.club";
  await open("/account/about");
  expect(screen.getByText("Server: staging.bandwagon.club")).toBeTruthy();
});

test("every Account screen scrolls and its controls have room", async () => {
  account.deletionBlockers = [];
  await open("/account");
  for (const [path, id] of [
    ["/account", "account-scroll"],
    ["/account/phones", "phones-scroll"],
    ["/account/passkeys", "passkeys-scroll"],
    ["/account/privacy", "privacy-scroll"],
    ["/account/delete", "delete-scroll"],
    ["/account/about", "about-scroll"],
  ]) {
    await act(async () => router.navigate(path as never));
    const scroll = await screen.findByTestId(id);
    const flat = (style: unknown): Record<string, unknown> =>
      Object.assign({}, ...[style].flat(Infinity as 1).filter(Boolean));
    expect(flat(scroll.props.contentContainerStyle).flexGrow).toBe(1);
    const controls: any[] = [];
    const visit = (node: any) => {
      // The switch drawn inside the lock row is only a picture: the row speaks for it.
      if (typeof node === "string" || node.props.accessibilityElementsHidden) return;
      expect(node.props.numberOfLines).toBeUndefined();
      expect(node.props.allowFontScaling).not.toBe(false);
      if (["button", "link", "switch"].includes(node.props.accessibilityRole)) controls.push(node);
      node.children.forEach(visit);
    };
    visit(scroll);
    for (const control of controls) {
      expect(control.props.accessibilityLabel).toBeTruthy();
      expect(Number(flat(control.props.style).minHeight)).toBeGreaterThanOrEqual(44);
    }
  }
});
