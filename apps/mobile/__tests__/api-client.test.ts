import { request } from "../src/api/client";
import { ApiError } from "../src/api/problem";
import { apiBaseUrl } from "../src/config";

const mockExtra: { apiBaseUrl?: unknown } = {};
// Its native half is looked up as soon as it's imported.
jest.mock("react-native-passkeys", () => ({}));
jest.mock("expo-constants", () => ({ __esModule: true, default: { get expoConfig() { return { extra: mockExtra }; } } }));

const TOKEN = "t".repeat(43);
const fetchMock = jest.fn<Promise<unknown>, [string, RequestInit & { headers: Record<string, string> }]>();
const realFetch = global.fetch;

function reply(status: number, body: unknown, headers: Record<string, string> = {}) {
  const text = typeof body === "string" ? body : JSON.stringify(body);
  return { ok: status >= 200 && status < 300, status, headers: new Headers(headers), text: async () => text };
}

function mockFetch(status: number, body: unknown, headers?: Record<string, string>) {
  fetchMock.mockResolvedValue(reply(status, body, headers));
  return fetchMock;
}

beforeEach(() => {
  mockExtra.apiBaseUrl = "https://staging.bandwagon.club";
  fetchMock.mockReset();
  global.fetch = fetchMock as unknown as typeof fetch;
});
afterAll(() => {
  global.fetch = realFetch;
});

test("a good answer comes back parsed, from the configured host", async () => {
  mockFetch(200, { ok: true });
  await expect(request("/api/v1/ping")).resolves.toEqual({ ok: true });
  expect(fetchMock.mock.calls[0][0]).toBe("https://staging.bandwagon.club/api/v1/ping");
  expect(fetchMock.mock.calls[0][1].method).toBe("GET");
});

test("request turns a v1 problem into an ApiError", async () => {
  mockFetch(403, { error: { code: "not_allowed", message: "You can't do that here." } });
  const failed = request("/api/v1/session");
  await expect(failed).rejects.toBeInstanceOf(ApiError);
  await expect(failed).rejects.toMatchObject({
    message: "You can't do that here.",
    problem: { code: "not_allowed", message: "You can't do that here." },
  });
});

test("a network failure is offline, and a strange body is server_problem", async () => {
  fetchMock.mockRejectedValue(new TypeError("Network request failed"));
  await expect(request("/api/v1/ping")).rejects.toMatchObject({ problem: { code: "offline", message: "You're Offline" } });
  mockFetch(502, "<html>");
  await expect(request("/api/v1/ping")).rejects.toMatchObject({ problem: { code: "server_problem" } });
});

test.each([
  ["a success that isn't JSON, like a Wi-Fi sign-in page", 200, "<html>"],
  ["a success with no body", 200, ""],
  ["a problem with a code the app doesn't know", 400, { error: { code: "teapot", message: "No." } }],
  ["a problem with no message", 400, { error: { code: "bad_request" } }],
  ["offline claimed by a server", 400, { error: { code: "offline", message: "No." } }],
  ["a JSON null", 500, null],
])("%s is server_problem", async (_name, status, body) => {
  mockFetch(status, body);
  await expect(request("/api/v1/ping")).rejects.toMatchObject({ problem: { code: "server_problem" } });
});

test("a connection lost while the body arrives is offline", async () => {
  fetchMock.mockResolvedValue({ ...reply(200, {}), text: () => Promise.reject(new TypeError("Network request failed")) });
  await expect(request("/api/v1/ping")).rejects.toMatchObject({ problem: { code: "offline" } });
});

test("a redirect the app refuses to follow is a server that isn't answering, not a phone that's offline", async () => {
  fetchMock.mockRejectedValue(new Error("fetch failed: Redirect is not allowed when redirect mode is 'error'"));
  await expect(request("/api/v1/ping")).rejects.toMatchObject({
    problem: { code: "unavailable", message: "BandWagon Isn't Answering Right Now" },
  });
});

test("the token goes in the Authorization header and nowhere else", async () => {
  mockFetch(200, {});
  await request("/api/v1/session", { token: TOKEN });
  const [url, init] = fetchMock.mock.calls[0];
  expect(url).not.toContain(TOKEN);
  expect(init.headers.authorization).toBe("Bearer " + TOKEN);
  expect(JSON.stringify({ ...init, headers: { ...init.headers, authorization: undefined } })).not.toContain(TOKEN);
});

test.each(["Authorization", "authorization"])("a caller's own %s header loses to the token", async (name) => {
  mockFetch(200, {});
  await request("/api/v1/session", { token: TOKEN, headers: { [name]: "Bearer someone-else" } });
  const { headers } = fetchMock.mock.calls[0][1];
  expect(headers.authorization).toBe("Bearer " + TOKEN);
  expect(JSON.stringify(headers)).not.toContain("someone-else");
});

test("no token means no Authorization header, and no cookies or redirects are followed", async () => {
  mockFetch(200, {});
  await request("/api/v1/ping", { token: null });
  const [, init] = fetchMock.mock.calls[0];
  expect(init.headers).not.toHaveProperty("authorization");
  expect(init.credentials).toBe("omit");
  expect(init.redirect).toBe("error");
});

test.each(["@evil.example/api", ".evil.example/api", "https://evil.example/api", "api/v1/ping", "//evil.example"])(
  "a path that could change the host is refused: %s",
  async (path) => {
    await expect(request(path, { token: TOKEN })).rejects.toThrow("path");
    expect(fetchMock).not.toHaveBeenCalled();
  },
);

test("the community and extra headers are sent", async () => {
  mockFetch(200, {});
  await request("/api/v1/dashboard", { organizationId: "org-1", headers: { "X-BandWagon-Attest-Key": "key" } });
  expect(fetchMock.mock.calls[0][1].headers).toMatchObject({
    "x-bandwagon-organization": "org-1",
    "x-bandwagon-attest-key": "key",
  });
});

test("body is turned into JSON, and bodyText is sent exactly as given", async () => {
  mockFetch(200, {});
  await request("/api/v1/auth/code/request", { method: "POST", body: { identifier: "a@example.com" } });
  expect(fetchMock.mock.calls[0][1].body).toBe('{"identifier":"a@example.com"}');
  expect(fetchMock.mock.calls[0][1].headers["content-type"]).toBe("application/json");

  const signed = '{ "identifier" : "a@example.com" }';
  await request("/api/v1/auth/code/request", { method: "POST", bodyText: signed });
  expect(fetchMock.mock.calls[1][1].body).toBe(signed);
  expect(fetchMock.mock.calls[1][1].headers["content-type"]).toBe("application/json");
});

test("no body means no content type", async () => {
  mockFetch(200, {});
  await request("/api/v1/session");
  expect(fetchMock.mock.calls[0][1].body).toBeUndefined();
  expect(fetchMock.mock.calls[0][1].headers).not.toHaveProperty("content-type");
});

test("giving both body and bodyText is a programming error", async () => {
  await expect(request("/api/v1/ping", { method: "POST", body: {}, bodyText: "{}" })).rejects.toThrow("bodyText");
  expect(fetchMock).not.toHaveBeenCalled();
});

test("a 429 carries retry-after", async () => {
  mockFetch(429, { error: { code: "too_many_requests", message: "Slow down." } }, { "retry-after": "30" });
  await expect(request("/api/v1/ping")).rejects.toMatchObject({
    problem: { code: "too_many_requests", retryAfterSeconds: 30 },
  });
});

test("a 429 with no usable retry-after leaves it out", async () => {
  mockFetch(429, { error: { code: "too_many_requests", message: "Slow down." } }, { "retry-after": "soon" });
  const error = (await request("/api/v1/ping").catch((e: unknown) => e)) as ApiError;
  expect(error.problem).toEqual({ code: "too_many_requests", message: "Slow down." });
});

describe("the timeout", () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  const hang = () =>
    fetchMock.mockImplementation(
      (_url, init) =>
        new Promise((_resolve, reject) => {
          init.signal?.addEventListener("abort", () => reject(new Error("aborted")));
        }),
    );

  test.each([
    ["10 seconds by default", undefined, 10_000],
    ["as long as asked", 500, 500],
  ])("gives up after %s and says BandWagon isn't answering", async (_name, timeoutMs, waited) => {
    hang();
    const outcome = jest.fn();
    const done = request("/api/v1/ping", { timeoutMs }).catch(outcome);
    await jest.advanceTimersByTimeAsync(waited - 1);
    expect(outcome).not.toHaveBeenCalled();
    await jest.advanceTimersByTimeAsync(1);
    await done;
    expect(outcome.mock.calls[0][0]).toMatchObject({
      problem: { code: "unavailable", message: "BandWagon Isn't Answering Right Now" },
    });
  });

  test("a body that stops arriving isn't answering either", async () => {
    fetchMock.mockImplementation(async (_url, init) => ({
      ...reply(200, {}),
      text: () => new Promise((_resolve, reject) => init.signal?.addEventListener("abort", () => reject(new Error("aborted")))),
    }));
    const done = expect(request("/api/v1/ping")).rejects.toMatchObject({ problem: { code: "unavailable" } });
    await jest.advanceTimersByTimeAsync(10_000);
    await done;
  });

  test("leaves no timer behind after an answer", async () => {
    mockFetch(200, {});
    await request("/api/v1/ping");
    expect(jest.getTimerCount()).toBe(0);
  });
});

test.each(["http://bandwagon.club", "http://localhost:3000", "bandwagon.club", "https://", "https://a@b.example", "", undefined])(
  "an http API address is refused: %s",
  (address) => {
    mockExtra.apiBaseUrl = address;
    expect(() => apiBaseUrl()).toThrow("https://");
  },
);

test("the API address comes from the build, without a trailing slash", () => {
  mockExtra.apiBaseUrl = "https://bandwagon.club/";
  expect(apiBaseUrl()).toBe("https://bandwagon.club");
});

test("the app refuses to start on an http address", () => {
  mockExtra.apiBaseUrl = "http://bandwagon.club";
  expect(() => jest.isolateModules(() => jest.requireActual("../src/app/_layout"))).toThrow("https://");
});
