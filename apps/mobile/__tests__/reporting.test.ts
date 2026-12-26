import { act, fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import { createElement } from "react";
import { Text } from "react-native";

import { ApiError } from "../src/api/problem";
import { ErrorBoundary } from "../src/components/ErrorBoundary";
import { report } from "../src/reporting/report";
import { scrub } from "../src/reporting/scrub";
import { t } from "../src/strings";

const mockStore = new Map<string, string>();
jest.mock("expo-secure-store", () => ({
  getItemAsync: jest.fn(async (key: string) => mockStore.get(key) ?? null),
}));
jest.mock("@expo/app-integrity", () => ({ isSupported: true }));
jest.mock("expo-application", () => ({ nativeApplicationVersion: "1.0.0", nativeBuildVersion: "7" }));
jest.mock("../src/config", () => ({ apiBaseUrl: () => "https://bandwagon.club" }));

const TOKEN = "bandwagon.sessionToken";
const KEY = "bandwagon.attestKeyId";

type Sent = { url: string; headers: Record<string, string>; body: string };
let sent: Sent[] = [];
let answer: () => { status: number; body: unknown };
// Each test starts in its own minute, so one test's reports don't count against the next.
let now = 1_000_000;

beforeEach(() => {
  mockStore.clear();
  mockStore.set(TOKEN, "token-1");
  sent = [];
  now += 3_600_000;
  jest.spyOn(Date, "now").mockImplementation(() => now);
  answer = () => ({ status: 200, body: { ok: true } });
  global.fetch = jest.fn(async (url: string, init: { headers: Record<string, string>; body: string }) => {
    sent.push({ url, headers: init.headers, body: init.body });
    const reply = answer();
    return {
      ok: reply.status < 400,
      status: reply.status,
      headers: { get: () => null },
      text: async () => JSON.stringify(reply.body),
    };
  }) as unknown as typeof fetch;
});

afterEach(() => jest.restoreAllMocks());

/** Lets a report finish, or find that it has nothing to send. */
const settle = () => act(async () => new Promise((done) => setTimeout(done, 20)));

async function reported(error: unknown, screenName = "(app)/home") {
  report(error, screenName);
  await settle();
}

test.each([
  ["an email", "No account for pat.doe+band@example.co.uk today", "No account for [removed] today"],
  ["a phone number", "Texting +1 214 555 0100 failed", "Texting [removed] failed"],
  ["a phone number with brackets", "Texting (214) 555-0100 failed", "Texting [removed] failed"],
  ["a short phone number", "Call 555-0100 now", "Call [removed] now"],
  ["a token", `Bad token ${"aB3_-".repeat(8)}xyz here`, "Bad token [removed] here"],
  ["a street address", "Pickup at 1234 Park Bend Dr failed", "Pickup at [removed] failed"],
  ["a full address", "At 12 N. Main Street, Flower Mound, TX 75028.", "At [removed]."],
  ["a sign-in code", "Code 123456 was refused", "Code [removed] was refused"],
  ["a quoted name", 'Cannot show "North Band" here', 'Cannot show "[removed]" here'],
  ["a quoted name, single quotes", "Cannot show 'Pat Doe' here", "Cannot show '[removed]' here"],
  ["a quoted name with an apostrophe", 'Cannot show "Pat\'s Band" here', 'Cannot show "[removed]" here'],
  ["a single quoted name with an apostrophe", "Cannot show 'St Mary's Band' here", "Cannot show '[removed]' here"],
  ["a number with the country code run in", "Texting 12145550100 failed", "Texting [removed] failed"],
  ["a number right after a colon", "phone:2145550100", "phone:[removed]"],
  ["a number in a tel link", "tel:+12145550100", "tel:[removed]"],
  ["a number with a spaced country code", "1 214 555 0100", "[removed]"],
  ["a code right after a colon", "code:123456", "code:[removed]"],
  ["a one-time code right after a colon", "otp:123456", "otp:[removed]"],
])("scrub removes %s", (_name, text, expected) => {
  expect(scrub(text)).toBe(expected);
});

test.each([
  "TypeError: Cannot read property 'title' of undefined",
  "Can't reach it, and it isn't there",
  "    at Home (index.ios.bundle:1:1234567)",
  "    at render (address at /main.jsbundle:12:345)",
  "    at f (file.js:123:45)",
  "    at f (index.ios.bundle:123456:1234567)",
])("scrub leaves ordinary error text alone: %s", (text) => {
  expect(scrub(text)).toBe(text);
});

// A pattern that rescans the rest of the text from every character takes many times longer.
test.each(["a", "a."])("scrub gets through 20,000 characters of %s with no spaces quickly", (piece) => {
  const long = piece.repeat(20_000 / piece.length);
  const started = performance.now();
  scrub(long);
  expect(performance.now() - started).toBeLessThan(100);
});

test("a signed-in report has the token, the route and the app version, and nothing else", async () => {
  const error = new Error("No account for pat@example.com");
  error.stack = "Error: No account for pat@example.com\n    at Home (main.jsbundle:1:200)";
  await reported(error);
  expect(sent).toHaveLength(1);
  expect(sent[0].url).toBe("https://bandwagon.club/api/v1/client-errors");
  expect(sent[0].headers.authorization).toBe("Bearer token-1");
  expect(sent[0].headers["x-bandwagon-attest-key"]).toBeUndefined();
  expect(sent[0].headers["x-bandwagon-organization"]).toBeUndefined();
  expect(JSON.parse(sent[0].body)).toEqual({
    message: "No account for [removed]",
    stack: "Error: No account for [removed]\n    at Home (main.jsbundle:1:200)",
    screen: "(app)/home",
    appVersion: "1.0.0 (7)",
  });
});

test("signed out, the registered app key goes instead of a token", async () => {
  mockStore.delete(TOKEN);
  mockStore.set(KEY, "key-1");
  await reported(new Error("boom"), "(auth)/sign-in");
  expect(sent[0].headers["x-bandwagon-attest-key"]).toBe("key-1");
  expect(sent[0].headers.authorization).toBeUndefined();
});

test("signed out with no app key, nothing is sent", async () => {
  mockStore.clear();
  await reported(new Error("boom"));
  expect(sent).toEqual([]);
});

test.each(["offline", "not_signed_in", "too_many_requests", "unavailable"] as const)(
  "an expected %s problem isn't reported",
  async (code) => {
    await reported(new ApiError({ code, message: "Expected." }));
    expect(sent).toEqual([]);
  },
);

test("a server problem is reported by its code, never the server's sentence", async () => {
  await reported(new ApiError({ code: "server_problem", message: "Could not read the ride for Pat." }));
  const body = JSON.parse(sent[0].body);
  expect(body.message).toBe("server_problem");
  expect(body.stack).toContain("reporting.test");
  expect(sent[0].body).not.toContain("Pat");
});

test("Apple's code goes along, short enough that neither cleaning takes it for a token", async () => {
  await reported(new ApiError({ code: "server_problem", message: "Broke.", appleCode: "ERR_APP_INTEGRITY_FEATURE_UNSUPPORTED" }));
  expect(JSON.parse(sent[0].body).message).toBe("server_problem (Apple: FEATURE_UNSUPPORTED)");
});

test("a server problem and a thrown string are reported", async () => {
  await reported(new ApiError({ code: "server_problem", message: "Broke." }));
  await reported("plain words");
  expect(sent.map((call) => JSON.parse(call.body).message)).toEqual(["server_problem", "plain words"]);
});

test("the sixth report in a minute is dropped, and later ones go again", async () => {
  for (let i = 0; i < 6; i++) report(new Error("boom"), "(app)/home");
  await settle();
  expect(sent).toHaveLength(5);
  now += 60_000;
  await reported(new Error("boom"));
  expect(sent).toHaveLength(6);
});

test.each([
  ["the phone is offline", () => {
    throw new TypeError("Network request failed");
  }],
  ["the server refuses", () => ({ status: 503, body: { error: { code: "unavailable", message: "Closed." } } })],
  ["the server breaks", () => ({ status: 500, body: "no" })],
] as const)("a report that fails because %s is dropped quietly, with no loop", async (_name, failure) => {
  answer = failure;
  const log = jest.spyOn(console, "error");
  expect(() => report(new Error("boom"), "(app)/home")).not.toThrow();
  await settle();
  expect(sent).toHaveLength(1);
  expect(log).not.toHaveBeenCalled();
});

test("report never throws, even for something that can't be read", async () => {
  const awkward = {
    toString() {
      throw new Error("no");
    },
  };
  expect(() => report(awkward, "(app)/home")).not.toThrow();
  await settle();
  expect(sent).toEqual([]);
});

test.each([
  ["plain", "x y ".repeat(5_000)],
  ["many bytes", "é \u0001 ".repeat(5_000)],
])("the body stays under 8 KB (%s)", async (_name, long) => {
  const error = new Error(long);
  error.stack = long;
  await reported(error);
  expect(new TextEncoder().encode(sent[0].body).length).toBeLessThanOrEqual(8 * 1024);
  expect(JSON.parse(sent[0].body).message.length).toBeGreaterThan(0);
});

let broken = true;
function Fragile() {
  if (broken) throw new Error("Render broke for pat@example.com");
  return createElement(Text, null, "Working");
}

test("a render error shows Something Went Wrong, sends one report, and Try Again remounts", async () => {
  // React logs every error a boundary catches.
  jest.spyOn(console, "error").mockImplementation(() => {});
  broken = true;
  await render(createElement(ErrorBoundary, { screen: "(app)/rides", children: createElement(Fragile) }));
  await settle();
  expect(screen.getByRole("header", { name: t("problemTitle") })).toBeTruthy();
  expect(screen.queryByText(/pat@example/)).toBeNull();
  expect(sent).toHaveLength(1);
  expect(JSON.parse(sent[0].body)).toMatchObject({ screen: "(app)/rides", message: "Render broke for [removed]" });

  broken = false;
  await fireEvent.press(screen.getByRole("button", { name: t("tryAgain") }));
  await waitFor(() => expect(screen.getByText("Working")).toBeTruthy());
  expect(screen.queryByRole("header", { name: t("problemTitle") })).toBeNull();
  expect(sent).toHaveLength(1);
});
