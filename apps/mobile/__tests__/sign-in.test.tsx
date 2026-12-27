import { fireEvent, renderRouter, screen, waitFor, act } from "expo-router/testing-library";
import { router } from "expo-router";
import { AccessibilityInfo } from "react-native";

import { clearPending, requestCode, verifyCode } from "../src/auth/code";
import { deviceInfo } from "../src/auth/device";
import { endOffer } from "../src/auth/offer";
import { signedPayload } from "../src/integrity/payload";
import { t } from "../src/strings";
import openapi from "./fixtures/openapi.json";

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
jest.mock("react-native-passkeys", () => ({ get: jest.fn(), create: jest.fn() }));
jest.mock("expo-device", () => ({ modelName: "iPhone 15", deviceName: "Somebody's Phone" }));
jest.mock("expo-application", () => ({ nativeApplicationVersion: "1.0.0", nativeBuildVersion: "42" }));
jest.mock("../src/config", () => ({ apiBaseUrl: () => "https://bandwagon.club" }));
jest.mock("expo-status-bar", () => ({ StatusBar: () => null }));

const passkeys = jest.requireMock("react-native-passkeys") as { get: jest.Mock; create: jest.Mock };
const integrity = jest.requireMock("@expo/app-integrity") as { generateAssertionAsync: jest.Mock };
const secureStore = jest.requireMock("expo-secure-store") as { setItemAsync: jest.Mock };

const PENDING_KEY = "bandwagon.pendingCode";
const TOKEN_KEY = "bandwagon.sessionToken";
const CHALLENGE_ID = "11111111-1111-4111-8111-111111111111";
const DEVICE = { label: "iPhone 15", appVersion: "1.0.0 (42)" };
const SESSION = { person: { id: "p", displayName: "Test Person", type: "adult" }, householdId: null, communities: [] };
const SIGNED_IN = { token: "token-1", expiresAt: "2030-01-01T00:00:00.000Z", session: SESSION };

type Sent = { path: string; method: string; headers: Record<string, string>; body?: string };
type Reply = { status: number; body: unknown; retryAfter?: string };
let sent: Sent[] = [];
let routes: Record<string, () => Reply>;

const ok = (body: unknown): Reply => ({ status: 200, body });
const fail = (status: number, code: string, retryAfter?: string): Reply => ({
  status,
  body: { error: { code, message: "Server words." } },
  retryAfter,
});

beforeEach(async () => {
  await clearPending();
  endOffer();
  mockStore.clear();
  jest.clearAllMocks();
  mockSupported = true;
  sent = [];
  passkeys.get.mockReset().mockResolvedValue({ id: "credential", response: {} });
  passkeys.create.mockReset().mockResolvedValue({ id: "credential", response: {} });
  routes = {
    "/api/v1/attest/challenge": () => ok({ challenge: "nonce" }),
    "/api/v1/attest/register": () => ok({ ok: true }),
    "/api/v1/auth/code/request": () => ok({ challengeId: CHALLENGE_ID }),
    "/api/v1/auth/code/verify": () => ok(SIGNED_IN),
    "/api/v1/auth/passkey/options": () => ok({ flowId: "flow-1", options: { challenge: "c", rpId: "example.test" } }),
    "/api/v1/auth/passkey/verify": () => ok(SIGNED_IN),
    "/api/v1/passkeys/options": () => ok({ flowId: "flow-2", options: { challenge: "d" } }),
    "/api/v1/passkeys/verify": () => ok({ passkey: {} }),
    "/api/v1/session": () => ok(SESSION),
  };
  global.fetch = jest.fn(async (url: string, init: { method: string; headers: Record<string, string>; body?: string }) => {
    const path = url.replace("https://bandwagon.club", "");
    sent.push({ path, method: init.method, headers: init.headers, body: init.body });
    const route = routes[path];
    if (!route) throw new TypeError("Network request failed");
    const reply = route();
    return {
      ok: reply.status < 400,
      status: reply.status,
      headers: { get: () => reply.retryAfter ?? null },
      text: async () => JSON.stringify(reply.body),
    };
  }) as unknown as typeof fetch;
});

const callsTo = (path: string) => sent.filter((call) => call.path === path);
const button = (name: string) => screen.getByRole("button", { name });
const press = (name: string) => fireEvent.press(button(name));
const addressField = () => screen.getByLabelText(t("addressLabel"));
const codeField = () => screen.getByLabelText(t("codeLabel"));
// The passkey offer can be over it, which hides it from accessibility.
const home = () => screen.findByTestId("state-empty-scroll", { includeHiddenElements: true });

/** Starts the app signed out, on Sign In. */
async function start() {
  const app = await renderRouter("./src/app");
  await screen.findByRole("button", { name: t("passkeyButton") });
  return app;
}

async function toCodeScreen() {
  const app = await start();
  await fireEvent.changeText(addressField(), " person@example.test ");
  await press(t("sendCode"));
  await screen.findByRole("header", { name: t("checkMessages") });
  return app;
}

async function enterCode(code = "123456") {
  await fireEvent.changeText(codeField(), code);
  await press(t("codeSubmit"));
}

test("a good passkey lands on Home, signed with the exact body sent, with no passkey offer", async () => {
  const app = await start();
  await press(t("passkeyButton"));
  await home();
  expect(app.getPathname()).toBe("/home");
  expect(mockStore.get(TOKEN_KEY)).toBe("token-1");
  expect(passkeys.get).toHaveBeenCalledWith({ challenge: "c", rpId: "example.test" });
  const [verify] = callsTo("/api/v1/auth/passkey/verify");
  expect(JSON.parse(verify.body!)).toEqual({ flowId: "flow-1", response: { id: "credential", response: {} }, device: DEVICE });
  for (const path of ["/api/v1/auth/passkey/options", "/api/v1/auth/passkey/verify"]) {
    const [call] = callsTo(path);
    expect(call.headers["x-bandwagon-attest-assertion"]).toBe("assertion");
    expect(integrity.generateAssertionAsync).toHaveBeenCalledWith("key-1", signedPayload("POST", path, call.body!, "nonce"));
  }
  expect(screen.queryByRole("button", { name: t("addPasskey") })).toBeNull();
});

test.each([
  ["rejects", () => passkeys.get.mockRejectedValue(Object.assign(new Error("closed"), { code: "ERR_USER_CANCELLED" }))],
  ["answers nothing", () => passkeys.get.mockResolvedValue(null)],
])("a cancelled passkey sheet (%s) shows no error", async (_how, cancel) => {
  cancel();
  const app = await start();
  await press(t("passkeyButton"));
  await waitFor(() => expect(passkeys.get).toHaveBeenCalled());
  await waitFor(() => expect(button(t("passkeyButton")).props.accessibilityState).toMatchObject({ disabled: false }));
  expect(screen.queryByRole("alert")).toBeNull();
  expect(app.getPathname()).toBe("/sign-in");
  expect(callsTo("/api/v1/auth/passkey/verify")).toEqual([]);
});

test("a good code lands on Home and sends only what the server takes", async () => {
  const app = await toCodeScreen();
  expect(app.getPathname()).toBe("/code");
  await enterCode("123 456");
  await home();
  expect(app.getPathname()).toBe("/home");
  const [asked] = callsTo("/api/v1/auth/code/request");
  expect(JSON.parse(asked.body!)).toEqual({ identifier: "person@example.test" });
  const [verify] = callsTo("/api/v1/auth/code/verify");
  expect(JSON.parse(verify.body!)).toEqual({ challengeId: CHALLENGE_ID, code: "123456", device: DEVICE });
  for (const call of [asked, verify]) {
    expect(call.headers["x-bandwagon-attest-key"]).toBe("key-1");
    expect(integrity.generateAssertionAsync).toHaveBeenCalledWith("key-1", signedPayload("POST", call.path, call.body!, "nonce"));
  }
  expect(mockStore.has(PENDING_KEY)).toBe(false);
});

test("the device details fit the server's schema and never hold the phone's own name", () => {
  expect(deviceInfo()).toEqual({ platform: "ios", label: "iPhone 15", appVersion: "1.0.0 (42)" });
  const schema = openapi.paths["/api/v1/auth/code/verify"].post.requestBody.content["application/json"].schema;
  expect(Object.keys(DEVICE).sort()).toEqual(Object.keys(schema.properties.device.properties).sort());
});

test("requestCode and verifyCode answer with the challenge and the token", async () => {
  expect(await requestCode("person@example.test")).toEqual({ challengeId: CHALLENGE_ID });
  expect(await verifyCode(CHALLENGE_ID, "123456")).toBe("token-1");
});

test("a wrong code, a used code and a refused passkey show the identical message", async () => {
  const seen: string[] = [];
  const message = async () => (await screen.findByRole("alert")).props.children as string;

  routes["/api/v1/auth/passkey/verify"] = () => fail(401, "not_signed_in");
  await start();
  await press(t("passkeyButton"));
  seen.push(await message());

  await fireEvent.changeText(addressField(), "person@example.test");
  await press(t("sendCode"));
  await screen.findByRole("header", { name: t("checkMessages") });
  routes["/api/v1/auth/code/verify"] = () => fail(400, "bad_request");
  await enterCode("000000");
  seen.push(await message());
  await enterCode("111111");
  await waitFor(() => expect(callsTo("/api/v1/auth/code/verify")).toHaveLength(2));
  seen.push(await message());

  expect(seen).toEqual(Array(3).fill("That Didn't Work. Check It and Try Again."));
  expect(AccessibilityInfo.announceForAccessibility).toHaveBeenCalledWith(t("signInRefused"));
});

test("the third refused code in a row adds a hint, and other failures don't count", async () => {
  await toCodeScreen();
  const attempt = async (reply: Reply, count: number) => {
    routes["/api/v1/auth/code/verify"] = () => reply;
    await enterCode();
    await waitFor(() => expect(callsTo("/api/v1/auth/code/verify")).toHaveLength(count));
    await screen.findByRole("alert");
  };
  await attempt(fail(400, "bad_request"), 1);
  await attempt(fail(503, "unavailable"), 2);
  await attempt(fail(400, "bad_request"), 3);
  expect(screen.queryByText(t("passkeyHint"))).toBeNull();
  await attempt(fail(400, "bad_request"), 4);
  expect(screen.getByText(t("passkeyHint"))).toBeTruthy();
});

const APP_CHECK_FAILED = "This Copy of BandWagon Can't Be Checked. Update the App and Try Again.";

test.each(["/api/v1/auth/passkey/options", "/api/v1/auth/passkey/verify", "/api/v1/auth/code/request"])(
  "a refused app check on %s says so on Sign In, after one retry",
  async (path) => {
    routes[path] = () => fail(403, "not_allowed");
    await start();
    if (path === "/api/v1/auth/code/request") {
      await fireEvent.changeText(addressField(), "person@example.test");
      await press(t("sendCode"));
    } else await press(t("passkeyButton"));
    expect((await screen.findByRole("alert")).props.children).toBe(APP_CHECK_FAILED);
    expect(callsTo(path)).toHaveLength(2);
  },
);

test("a refused app check on the code screen says so and doesn't count toward the hint", async () => {
  await toCodeScreen();
  routes["/api/v1/auth/code/verify"] = () => fail(403, "not_allowed");
  for (const tries of [1, 2, 3]) {
    await enterCode();
    await waitFor(() => expect(callsTo("/api/v1/auth/code/verify")).toHaveLength(tries * 2));
    expect((await screen.findByRole("alert")).props.children).toBe(APP_CHECK_FAILED);
  }
  expect(screen.queryByText(t("passkeyHint"))).toBeNull();
});

test.each([
  ["a 429 with seconds", fail(429, "too_many_requests", "45"), "Too Many Tries. Try Again in 45 Seconds."],
  ["a 429 with minutes", fail(429, "too_many_requests", "890"), "Too Many Tries. Try Again in 15 Minutes."],
  ["a 429 with hours", fail(429, "too_many_requests", "86400"), "Too Many Tries. Try Again in 24 Hours."],
  ["a 429 with no wait", fail(429, "too_many_requests"), "Too Many Tries. Try Again in a Few Minutes."],
  ["unavailable", fail(503, "unavailable"), t("notAvailableYet")],
  ["a server problem", fail(500, "server_problem"), t("somethingWentWrong")],
])("%s shows its own message", async (_name, reply, expected) => {
  routes["/api/v1/auth/code/request"] = () => reply;
  const app = await start();
  await fireEvent.changeText(addressField(), "person@example.test");
  await press(t("sendCode"));
  expect((await screen.findByRole("alert")).props.children).toBe(expected);
  expect(app.getPathname()).toBe("/sign-in");
});

test("offline shows the offline text", async () => {
  delete routes["/api/v1/auth/passkey/options"];
  await start();
  await press(t("passkeyButton"));
  expect((await screen.findByRole("alert")).props.children).toBe(t("youAreOffline"));
});

test("a server that doesn't answer isn't a phone that's offline or a sign-in that isn't open yet", async () => {
  routes["/api/v1/auth/passkey/options"] = () => {
    throw new Error("fetch failed: Redirect is not allowed when redirect mode is 'error'");
  };
  await start();
  await press(t("passkeyButton"));
  expect((await screen.findByRole("alert")).props.children).toBe("BandWagon Isn't Answering Right Now");
});

test("Apple's service being down keeps its own message", async () => {
  const apple = jest.requireMock("@expo/app-integrity") as { generateAssertionAsync: jest.Mock };
  apple.generateAssertionAsync.mockRejectedValueOnce(
    Object.assign(new Error("down"), { code: "ERR_APP_INTEGRITY_SERVER_UNAVAILABLE" }),
  );
  await start();
  await press(t("passkeyButton"));
  expect((await screen.findByRole("alert")).props.children).toBe(t("integrityAppleUnavailable"));
});

test("a failure that isn't from the server, like the Keychain, shows a message and stops spinning", async () => {
  await start();
  secureStore.setItemAsync.mockImplementation(async (key: string, value: string) => {
    if (key === TOKEN_KEY) throw new Error("keychain");
    mockStore.set(key, value);
  });
  await press(t("passkeyButton"));
  expect((await screen.findByRole("alert")).props.children).toBe(t("somethingWentWrong"));
  expect(screen.queryByLabelText(t("loading"))).toBeNull();
  secureStore.setItemAsync.mockImplementation(async (key: string, value: string) => void mockStore.set(key, value));
});

test("an iPhone without App Attest gets a clear message and nothing to retry", async () => {
  mockSupported = false;
  await renderRouter("./src/app");
  expect(await screen.findByText(t("integrityUnsupported"))).toBeTruthy();
  expect(screen.queryByRole("button")).toBeNull();
  expect(sent).toEqual([]);
});

test.each(["known@example.test", "unknown@example.test"])("asking for a code for %s shows the same screen", async (address) => {
  await start();
  await fireEvent.changeText(addressField(), address);
  await press(t("sendCode"));
  expect(await screen.findByRole("header", { name: t("checkMessages") })).toBeTruthy();
  expect(screen.getByText(t("codeSent"))).toBeTruthy();
  expect(screen.queryByText(new RegExp(address))).toBeNull();
});

test("the phone keeps only the challenge and when it was issued", async () => {
  await toCodeScreen();
  expect(JSON.parse(mockStore.get(PENDING_KEY)!)).toEqual({ challengeId: CHALLENGE_ID, issuedAt: expect.any(Number) });
  expect(secureStore.setItemAsync).toHaveBeenCalledWith(PENDING_KEY, expect.any(String), { keychainAccessible: 6 });
});

test("a pending challenge brings the app back to the code screen after it's reopened", async () => {
  mockStore.set(PENDING_KEY, JSON.stringify({ challengeId: CHALLENGE_ID, issuedAt: Date.now() - 60_000 }));
  const app = await renderRouter("./src/app");
  await screen.findByRole("header", { name: t("checkMessages") });
  expect(app.getPathname()).toBe("/code");
  await enterCode();
  await home();
  expect(JSON.parse(callsTo("/api/v1/auth/code/verify")[0].body!).challengeId).toBe(CHALLENGE_ID);
});

test("a new code after reopening asks for the address again, which wasn't kept", async () => {
  mockStore.set(PENDING_KEY, JSON.stringify({ challengeId: CHALLENGE_ID, issuedAt: Date.now() - 60_000 }));
  const app = await renderRouter("./src/app");
  await fireEvent.press(await screen.findByRole("button", { name: t("sendNewCode") }));
  await waitFor(() => expect(app.getPathname()).toBe("/sign-in"));
  expect(mockStore.has(PENDING_KEY)).toBe(false);
});

test.each([
  ["ten minutes old", JSON.stringify({ challengeId: CHALLENGE_ID, issuedAt: Date.now() - 10 * 60_000 })],
  ["unreadable", "not json"],
])("a challenge that is %s is cleared, and Sign In shows", async (_why, stored) => {
  mockStore.set(PENDING_KEY, stored);
  const app = await start();
  await waitFor(() => expect(mockStore.has(PENDING_KEY)).toBe(false));
  expect(app.getPathname()).toBe("/sign-in");
});

test("starting over clears the challenge and stays on Sign In", async () => {
  const app = await toCodeScreen();
  await press(t("differentAddress"));
  await waitFor(() => expect(app.getPathname()).toBe("/sign-in"));
  expect(mockStore.has(PENDING_KEY)).toBe(false);
});

test("Send a New Code appears after 30 seconds and asks again", async () => {
  jest.useFakeTimers();
  try {
    await toCodeScreen();
    await act(async () => void jest.advanceTimersByTime(25_000));
    expect(screen.queryByRole("button", { name: t("sendNewCode") })).toBeNull();
    await act(async () => void jest.advanceTimersByTime(6_000));
    await press(t("sendNewCode"));
    await waitFor(() => expect(callsTo("/api/v1/auth/code/request")).toHaveLength(2));
    expect(JSON.parse(callsTo("/api/v1/auth/code/request")[1].body!)).toEqual({ identifier: "person@example.test" });
    await waitFor(() => expect(screen.queryByRole("button", { name: t("sendNewCode") })).toBeNull());
  } finally {
    jest.useRealTimers();
  }
});

async function signInByCode() {
  await toCodeScreen();
  await enterCode();
  return screen.findByRole("button", { name: t("addPasskey") });
}

test("after a code sign-in a passkey is offered once, and Not Now closes it", async () => {
  await signInByCode();
  await press(t("notNow"));
  expect(screen.queryByRole("button", { name: t("addPasskey") })).toBeNull();
  expect(passkeys.create).not.toHaveBeenCalled();
});

test("adding the offered passkey sends it, signed in and not attested", async () => {
  await signInByCode();
  await press(t("addPasskey"));
  await waitFor(() => expect(screen.queryByRole("button", { name: t("addPasskey") })).toBeNull());
  expect(passkeys.create).toHaveBeenCalledWith({ challenge: "d" });
  const [verify] = callsTo("/api/v1/passkeys/verify");
  expect(JSON.parse(verify.body!)).toEqual({ flowId: "flow-2", response: { id: "credential", response: {} } });
  expect(verify.headers.authorization).toBe("Bearer token-1");
  expect(verify.headers["x-bandwagon-attest-key"]).toBeUndefined();
});

test("a sign-in that's too old to add a passkey says to sign in again", async () => {
  routes["/api/v1/passkeys/options"] = () => fail(403, "not_allowed");
  await signInByCode();
  await press(t("addPasskey"));
  expect((await screen.findByRole("alert")).props.children).toBe("Sign In Again to Add a Passkey");
});

test("closing the sheet while adding a passkey shows no error", async () => {
  passkeys.create.mockRejectedValue(Object.assign(new Error("closed"), { code: "ERR_USER_CANCELLED" }));
  await signInByCode();
  await press(t("addPasskey"));
  await waitFor(() => expect(passkeys.create).toHaveBeenCalled());
  expect(screen.queryByRole("alert")).toBeNull();
  expect(button(t("addPasskey"))).toBeTruthy();
});

/** What react-native-passkeys rejects with before any sheet when Face ID can't be used (BiometricException). */
const noFaceId = () =>
  Object.assign(new Error("Calling the 'get' function has failed\n→ Caused by: Biometrics must be enabled"), { code: "ERR_BIOMETRIC" });
const NEEDS_FACE_ID =
  "A passkey needs Face ID. Turn on Face ID for BandWagon in the iPhone's Settings app, or sign in with a code instead.";

test("signing in with a passkey when Face ID can't be used says what to do", async () => {
  passkeys.get.mockRejectedValue(noFaceId());
  await start();
  await press(t("passkeyButton"));
  expect((await screen.findByRole("alert")).props.children).toBe(NEEDS_FACE_ID);
});

test("adding the offered passkey when Face ID can't be used says what to do", async () => {
  passkeys.create.mockRejectedValue(noFaceId());
  await signInByCode();
  await press(t("addPasskey"));
  expect((await screen.findByRole("alert")).props.children).toBe(NEEDS_FACE_ID);
  // Not Now still closes it.
  await press(t("notNow"));
  expect(screen.queryByRole("button", { name: t("addPasskey") })).toBeNull();
});

test("the fields suit what's typed in them", async () => {
  await start();
  expect(addressField().props).toMatchObject({ keyboardType: "email-address", autoCapitalize: "none", autoCorrect: false });
  await fireEvent.changeText(addressField(), "person@example.test");
  await press(t("sendCode"));
  await screen.findByRole("header", { name: t("checkMessages") });
  expect(codeField().props).toMatchObject({ textContentType: "oneTimeCode", keyboardType: "number-pad" });
});

// ---- After a Sign-Out ----

const NOTICE = `${t("signOutUnheardTitle")}. ${t("signOutUnheardText")}`;
const notice = () => screen.queryByRole("alert", { name: NOTICE });

/** Starts signed in, then taps Sign Out with this answer to the session's DELETE. */
async function signOutWith(ending: () => Reply) {
  mockStore.set(TOKEN_KEY, "token-1");
  await renderRouter("./src/app");
  await home();
  await act(async () => router.navigate("/account" as never));
  routes["/api/v1/devices/current/push-token"] = ending;
  routes["/api/v1/session"] = ending;
  await press(t("signOut"));
  await screen.findByRole("button", { name: t("passkeyButton") });
}

test("the words for a sign-out the server didn't hear", () => {
  expect(t("signOutUnheardTitle")).toBe("Signed Out on This iPhone");
  expect(t("signOutUnheardText")).toBe(
    "BandWagon Could Not Be Reached, So It Still Lists This iPhone as Signed In. To Finish, Sign In and Sign Out Again With a Connection, or Remove This iPhone Under Your Phones on the Website.",
  );
});

test("a sign-out with no network says what's left to do, out loud too, until the next sign-in", async () => {
  const announce = jest.spyOn(AccessibilityInfo, "announceForAccessibility").mockImplementation(() => {});
  await signOutWith(() => {
    throw new TypeError("Network request failed");
  });
  expect(notice()).toBeTruthy();
  expect(screen.getByText(t("signOutUnheardTitle"))).toBeTruthy();
  expect(screen.getByText(t("signOutUnheardText"))).toBeTruthy();
  expect(announce.mock.calls.filter(([said]) => said === NOTICE)).toHaveLength(1);
  expectRoomToGrow("sign-in-scroll");
  // Nobody is told but the person, and nothing is kept.
  expect(callsTo("/api/v1/client-errors")).toEqual([]);
  expect([...mockStore.values()].join()).not.toContain("token-1");

  routes["/api/v1/session"] = () => ok(SESSION);
  await press(t("passkeyButton"));
  await home();
  await act(async () => router.navigate("/account" as never));
  await press(t("signOut"));
  await screen.findByRole("button", { name: t("passkeyButton") });
  expect(notice()).toBeNull();
});

test("a sign-out the server heard says nothing new", async () => {
  await signOutWith(() => ok({ ok: true }));
  expect(notice()).toBeNull();
});

test("a sign-out of a session the server had ended says nothing new", async () => {
  await signOutWith(() => fail(401, "not_signed_in"));
  expect(notice()).toBeNull();
});

type Node = { type: string; props: Record<string, unknown>; children: (Node | string)[] };
const flat = (style: unknown): Record<string, unknown> =>
  Object.assign({}, ...[style].flat(Infinity as 1).filter(Boolean));

/** At the largest text size: the screen scrolls, and no text or control is capped. */
function expectRoomToGrow(scrollId: string) {
  const scroll = screen.getByTestId(scrollId);
  expect(flat(scroll.props.contentContainerStyle).flexGrow).toBe(1);
  const nodes: Node[] = [];
  const walk = (node: Node | string) => {
    if (typeof node === "string") return;
    nodes.push(node);
    node.children.forEach(walk);
  };
  walk(scroll as unknown as Node);
  for (const node of nodes) {
    expect(node.props.allowFontScaling).not.toBe(false);
    expect(node.props.maxFontSizeMultiplier).toBeUndefined();
    expect(node.props.numberOfLines).toBeUndefined();
    expect(flat(node.props.style).height).toBeUndefined();
  }
  const controls = nodes.filter((n) => n.props.accessibilityRole === "button" || n.type === "TextInput");
  expect(controls.length).toBeGreaterThan(0);
  for (const control of controls) expect(Number(flat(control.props.style).minHeight)).toBeGreaterThanOrEqual(44);
}

test("both screens pass at the largest text size", async () => {
  await start();
  expectRoomToGrow("sign-in-scroll");
  await fireEvent.changeText(addressField(), "person@example.test");
  await press(t("sendCode"));
  await screen.findByRole("header", { name: t("checkMessages") });
  expectRoomToGrow("code-scroll");
});
