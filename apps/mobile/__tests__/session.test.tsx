import { act, fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react-native";
import type { ReactNode } from "react";
import { AccessibilityInfo } from "react-native";

import RootLayout from "../src/app/_layout";
import { lockEnabled, unlock } from "../src/session/lock";
import { SessionProvider, useSession } from "../src/session/SessionProvider";
import { authedRequest, clearToken, readToken, saveToken } from "../src/session/store";
import { t } from "../src/strings";

const mockStore = new Map<string, string>();
jest.mock("expo-secure-store", () => ({
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: 6,
  getItemAsync: jest.fn(async (key: string) => mockStore.get(key) ?? null),
  setItemAsync: jest.fn(async (key: string, value: string) => void mockStore.set(key, value)),
  deleteItemAsync: jest.fn(async (key: string) => void mockStore.delete(key)),
}));
const secureStore = jest.requireMock("expo-secure-store") as {
  getItemAsync: jest.Mock;
  setItemAsync: jest.Mock;
  deleteItemAsync: jest.Mock;
};

jest.mock("../src/session/lock", () => ({ lockEnabled: jest.fn(), unlock: jest.fn(), lockIsOn: () => false }));
const lockEnabledMock = jest.mocked(lockEnabled);
const unlockMock = jest.mocked(unlock);

jest.mock("expo-router", () => {
  const { Text } = jest.requireActual("react-native");
  const Stack = () => <Text>the screens</Text>;
  return { Stack: Object.assign(Stack, { Protected: () => null, Screen: () => null }), useSegments: () => [] };
});
jest.mock("../src/config", () => ({ apiBaseUrl: () => "https://bandwagon.club" }));
// Its native half is looked up as soon as it's imported.
jest.mock("react-native-passkeys", () => ({}));
jest.mock("expo-status-bar", () => ({ StatusBar: () => null }));

const TOKEN_KEY = "bandwagon.sessionToken";
const COMMUNITY_KEY = "bandwagon.lastCommunityId";

const community = (id: string) => ({
  id,
  slug: id,
  displayName: id,
  primaryHostname: null,
  branding: { communityName: null, tagline: "Tagline", welcomeText: null, logoUrl: null, accentColor: "#000000" },
});
const SESSION = {
  person: { id: "person-1", displayName: "Test Person", type: "adult" as const },
  householdId: "household-1",
  communities: [community("north"), community("south")],
};

const answer = (status: number, body: unknown) => ({
  ok: status < 400,
  status,
  headers: { get: () => null },
  text: async () => JSON.stringify(body),
});
const good = () => answer(200, SESSION);
const refused = () => answer(401, { error: { code: "not_signed_in", message: "Sign in to keep going." } });
const unavailable = () => answer(503, { error: { code: "unavailable", message: "Not open." } });
const noNetwork = () => {
  throw new TypeError("Network request failed");
};

type Sent = { url: string; method: string; headers: Record<string, string> };
let sent: Sent[] = [];
let respond: (call: Sent) => unknown;

beforeEach(() => {
  mockStore.clear();
  jest.clearAllMocks();
  secureStore.setItemAsync.mockReset().mockImplementation(async (key: string, value: string) => void mockStore.set(key, value));
  secureStore.deleteItemAsync.mockReset().mockImplementation(async (key: string) => void mockStore.delete(key));
  lockEnabledMock.mockResolvedValue(false);
  unlockMock.mockResolvedValue(true);
  sent = [];
  respond = good;
  global.fetch = jest.fn(async (url: string, init: { method: string; headers: Record<string, string> }) => {
    const call = { url, method: init.method, headers: init.headers };
    sent.push(call);
    return respond(call);
  }) as unknown as typeof fetch;
});

/** The provider, with every status it has shown, repeats left out. */
async function session() {
  const statuses: string[] = [];
  const hook = await renderHook(
    () => {
      const value = useSession();
      if (statuses[statuses.length - 1] !== value.status) statuses.push(value.status);
      return value;
    },
    { wrapper: ({ children }: { children: ReactNode }) => <SessionProvider>{children}</SessionProvider> },
  );
  return { ...hook, statuses };
}

async function signedIn() {
  mockStore.set(TOKEN_KEY, "token-1");
  const hook = await session();
  await waitFor(() => expect(hook.result.current.status).toBe("signedIn"));
  return hook;
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => (resolve = done));
  return { promise, resolve };
}

test("the token is kept for this unlocked phone only", async () => {
  await saveToken("token-1");
  expect(secureStore.setItemAsync).toHaveBeenCalledWith(TOKEN_KEY, "token-1", { keychainAccessible: 6 });
  expect(await readToken()).toBe("token-1");
  await clearToken();
  expect(await readToken()).toBeNull();
});

test("start with no token: signed out, and nothing is asked of the server", async () => {
  const { result } = await session();
  await waitFor(() => expect(result.current.status).toBe("signedOut"));
  expect(result.current.account).toBeNull();
  expect(sent).toEqual([]);
});

test("the status is loading while the token is being read", async () => {
  const read = deferred<string | null>();
  secureStore.getItemAsync.mockImplementationOnce(() => read.promise);
  const { result } = await session();
  expect(result.current.status).toBe("loading");
  await act(async () => read.resolve(null));
  await waitFor(() => expect(result.current.status).toBe("signedOut"));
});

test("start with a good token: signed in with the account, communities and first community", async () => {
  const { result } = await signedIn();
  expect(result.current.account).toEqual(SESSION.person);
  expect(result.current.communities).toEqual(SESSION.communities);
  expect(result.current.communityId).toBe("north");
  expect(result.current.problem).toBeNull();
  expect(sent).toHaveLength(1);
  expect(sent[0].url).toBe("https://bandwagon.club/api/v1/session");
  expect(sent[0].headers.authorization).toBe("Bearer token-1");
});

test("start with a token the server refuses: the token is cleared and the person is signed out", async () => {
  mockStore.set(TOKEN_KEY, "token-1");
  respond = refused;
  const { result } = await session();
  await waitFor(() => expect(result.current.status).toBe("signedOut"));
  expect(mockStore.has(TOKEN_KEY)).toBe(false);
  expect(sent).toHaveLength(1);
});

test.each([
  ["offline", noNetwork],
  ["unavailable", unavailable],
  ["unavailable", () => answer(500, "not the problem shape")],
])("start while %s keeps the token, and retry signs in", async (problem, failure) => {
  mockStore.set(TOKEN_KEY, "token-1");
  respond = failure;
  const { result } = await session();
  await waitFor(() => expect(result.current.problem).toBe(problem));
  expect(result.current.status).toBe("loading");
  expect(mockStore.get(TOKEN_KEY)).toBe("token-1");

  respond = good;
  await act(async () => result.current.retry());
  expect(result.current.status).toBe("signedIn");
  expect(result.current.problem).toBeNull();
});

test("a Keychain that can't be read at start means signed out", async () => {
  secureStore.getItemAsync.mockRejectedValueOnce(new Error("keychain"));
  const { result } = await session();
  await waitFor(() => expect(result.current.status).toBe("signedOut"));
  expect(sent).toEqual([]);
});

test("ten refusals at once clear the token once, sign out once, and nothing is retried", async () => {
  const { result, statuses } = await signedIn();
  sent = [];
  respond = refused;
  await act(async () => {
    const calls = Array.from({ length: 10 }, () => authedRequest("/api/v1/devices"));
    const outcomes = await Promise.allSettled(calls);
    expect(outcomes.map((o) => o.status)).toEqual(Array(10).fill("rejected"));
    for (const o of outcomes) expect((o as PromiseRejectedResult).reason.problem.code).toBe("not_signed_in");
  });
  expect(result.current.status).toBe("signedOut");
  expect(result.current.account).toBeNull();
  expect(result.current.communities).toEqual([]);
  expect(result.current.communityId).toBeNull();
  expect(secureStore.deleteItemAsync).toHaveBeenCalledTimes(1);
  expect(statuses).toEqual(["loading", "signedIn", "signedOut"]);
  expect(sent).toHaveLength(10);
});

test("a late refusal for an old token leaves the new sign-in alone", async () => {
  const { result } = await signedIn();
  const slow = deferred<unknown>();
  respond = (call) => (call.url.endsWith("/devices") ? slow.promise : good());
  const old = authedRequest("/api/v1/devices").catch((error) => error.problem.code);
  await waitFor(() => expect(sent).toHaveLength(2));

  await act(async () => result.current.signIn("token-2"));
  await act(async () => {
    slow.resolve(refused());
    expect(await old).toBe("not_signed_in");
  });
  expect(mockStore.get(TOKEN_KEY)).toBe("token-2");
  expect(result.current.status).toBe("signedIn");
});

test("a request with no token is refused without reaching the server", async () => {
  await expect(authedRequest("/api/v1/devices")).rejects.toMatchObject({ problem: { code: "not_signed_in" } });
  expect(sent).toEqual([]);
});

test("another failure mid-session changes nothing", async () => {
  const { result } = await signedIn();
  respond = noNetwork;
  await act(async () => {
    await expect(authedRequest("/api/v1/devices")).rejects.toMatchObject({ problem: { code: "offline" } });
  });
  expect(result.current.status).toBe("signedIn");
  expect(mockStore.get(TOKEN_KEY)).toBe("token-1");
});

test("signing in saves the token and loads the session", async () => {
  const { result } = await session();
  await waitFor(() => expect(result.current.status).toBe("signedOut"));
  await act(async () => result.current.signIn("token-9"));
  expect(mockStore.get(TOKEN_KEY)).toBe("token-9");
  expect(result.current.status).toBe("signedIn");
  expect(sent[0].headers.authorization).toBe("Bearer token-9");
});

test("a token that can't be saved fails the sign-in and leaves the person signed out", async () => {
  const { result } = await session();
  await waitFor(() => expect(result.current.status).toBe("signedOut"));
  secureStore.setItemAsync.mockRejectedValueOnce(new Error("keychain"));
  await act(async () => {
    await expect(result.current.signIn("token-9")).rejects.toThrow("keychain");
  });
  expect(result.current.status).toBe("signedOut");
  expect(sent).toEqual([]);
});

test("sign-out tells the server, then clears the token", async () => {
  const { result } = await signedIn();
  sent = [];
  respond = () => {
    expect(mockStore.get(TOKEN_KEY)).toBe("token-1");
    return answer(200, { ok: true });
  };
  await act(async () => result.current.signOut());
  expect(sent).toMatchObject([
    { method: "DELETE", url: "https://bandwagon.club/api/v1/devices/current/push-token" },
    { method: "DELETE", url: "https://bandwagon.club/api/v1/session" },
  ]);
  expect(sent.map((call) => call.headers.authorization)).toEqual(["Bearer token-1", "Bearer token-1"]);
  expect(mockStore.has(TOKEN_KEY)).toBe(false);
  expect(result.current.status).toBe("signedOut");
});

test.each([
  ["there's no network", noNetwork],
  ["the server fails", () => answer(500, {})],
  ["the server already forgot the phone", refused],
])("sign-out clears the token when %s", async (_why, failure) => {
  const { result } = await signedIn();
  respond = failure;
  await act(async () => result.current.signOut());
  expect(mockStore.has(TOKEN_KEY)).toBe(false);
  expect(result.current.status).toBe("signedOut");
});

// ---- A Sign-Out the Server Never Heard ----

/** Signs out with this answer to the session's DELETE. Everything else about it works. */
async function signOutWith(ending: () => unknown) {
  const hook = await signedIn();
  respond = (call) => (call.url.endsWith("/api/v1/session") ? ending() : answer(200, { ok: true }));
  await act(async () => hook.result.current.signOut());
  expect(hook.result.current.status).toBe("signedOut");
  return hook.result;
}

test.each([
  ["there's no network", noNetwork],
  ["the server fails", () => answer(500, {})],
  ["the server isn't answering", unavailable],
])("a sign-out is known to be unheard when %s", async (_why, ending) => {
  expect((await signOutWith(ending)).current.signOutUnheard).toBe(true);
});

test("a sign-out is known to be unheard when the server takes too long", async () => {
  jest.useFakeTimers();
  try {
    const { result } = await signedIn();
    global.fetch = jest.fn(
      (_url: string, init: { signal: AbortSignal }) =>
        new Promise((_resolve, reject) => init.signal.addEventListener("abort", () => reject(new Error("aborted")))),
    ) as unknown as typeof fetch;
    await act(async () => {
      const leaving = result.current.signOut();
      await jest.advanceTimersByTimeAsync(20_000);
      await leaving;
    });
    expect(result.current.status).toBe("signedOut");
    expect(result.current.signOutUnheard).toBe(true);
  } finally {
    jest.useRealTimers();
  }
});

test.each([
  ["the server heard", () => answer(200, { ok: true })],
  ["the server had already ended the session", refused],
])("a sign-out isn't called unheard when %s", async (_why, ending) => {
  expect((await signOutWith(ending)).current.signOutUnheard).toBe(false);
});

test("a session the server ended on the way out isn't called unheard, even if the network then goes", async () => {
  const { result } = await signedIn();
  respond = (call) => (call.url.endsWith("/push-token") ? refused() : noNetwork());
  await act(async () => result.current.signOut());
  expect(result.current.status).toBe("signedOut");
  expect(result.current.signOutUnheard).toBe(false);
});

test("a forced sign-out isn't called unheard", async () => {
  const { result } = await signedIn();
  respond = refused;
  await act(async () => void (await authedRequest("/api/v1/devices").catch(() => {})));
  expect(result.current.status).toBe("signedOut");
  expect(result.current.signOutUnheard).toBe(false);
});

test("an unheard sign-out is forgotten by the next sign-in and the next start, and nothing of it is saved", async () => {
  const first = await signedIn();
  await signOutOffline(first.result);
  expect(first.result.current.signOutUnheard).toBe(true);
  expect(mockStore.size).toBe(0);
  const next = await session();
  await waitFor(() => expect(next.result.current.status).toBe("signedOut"));
  expect(next.result.current.signOutUnheard).toBe(false);

  respond = good;
  await act(async () => first.result.current.signIn("token-2"));
  expect(first.result.current.signOutUnheard).toBe(false);
});

test("a load that overlaps a sign-out doesn't leave the app signed in", async () => {
  mockStore.set(TOKEN_KEY, "token-1");
  lockEnabledMock.mockResolvedValue(true);
  const { result } = await session();
  await waitFor(() => expect(result.current.status).toBe("locked"));
  const slow = deferred<unknown>();
  respond = (call) => (call.method === "DELETE" ? slow.promise : good());

  let leaving!: Promise<void>;
  await act(async () => {
    leaving = result.current.signOut();
  });
  await act(async () => void (await result.current.unlock()));
  expect(result.current.status).toBe("signedIn");
  await act(async () => {
    slow.resolve(answer(500, {}));
    await leaving;
  });
  expect(mockStore.has(TOKEN_KEY)).toBe(false);
  expect(result.current.status).toBe("signedOut");
  expect(result.current.account).toBeNull();
});

test("a token that has gone missing mid-session signs the app out", async () => {
  const { result } = await signedIn();
  mockStore.delete(TOKEN_KEY);
  await act(async () => {
    await expect(authedRequest("/api/v1/devices")).rejects.toMatchObject({ problem: { code: "not_signed_in" } });
  });
  expect(result.current.status).toBe("signedOut");
  expect(result.current.account).toBeNull();
});

/** Signs out with the server unreachable, so only the phone can forget the token. */
async function signOutOffline(result: { current: ReturnType<typeof useSession> }) {
  respond = noNetwork;
  await act(async () => result.current.signOut());
  expect(result.current.status).toBe("signedOut");
}

async function expectSignedOutAtNextStart() {
  sent = [];
  respond = good;
  const next = await session();
  await waitFor(() => expect(next.result.current.status).toBe("signedOut"));
  expect(sent).toEqual([]);
}

test("sign-out tries a failed Keychain delete again", async () => {
  const first = await signedIn();
  secureStore.deleteItemAsync.mockRejectedValueOnce(new Error("keychain"));
  await signOutOffline(first.result);
  expect(secureStore.deleteItemAsync).toHaveBeenCalledTimes(2);
  expect(mockStore.has(TOKEN_KEY)).toBe(false);
  await first.unmount();
  await expectSignedOutAtNextStart();
});

test("sign-out blanks a token the Keychain won't delete", async () => {
  const first = await signedIn();
  secureStore.deleteItemAsync.mockRejectedValue(new Error("keychain"));
  await signOutOffline(first.result);
  expect(mockStore.get(TOKEN_KEY)).toBe("");
  expect(secureStore.setItemAsync).toHaveBeenLastCalledWith(TOKEN_KEY, "", { keychainAccessible: 6 });
  await first.unmount();
  await expectSignedOutAtNextStart();
});

test("sign-out tells its caller when the token can't be removed, and still signs out", async () => {
  const { result } = await signedIn();
  secureStore.deleteItemAsync.mockRejectedValue(new Error("keychain delete"));
  secureStore.setItemAsync.mockRejectedValue(new Error("keychain write"));
  respond = noNetwork;
  await act(async () => {
    await expect(result.current.signOut()).rejects.toThrow("keychain write");
  });
  expect(result.current.status).toBe("signedOut");
  expect(result.current.account).toBeNull();
});

test("the last community picked is remembered by its ID alone and sent with requests", async () => {
  const first = await signedIn();
  await act(async () => first.result.current.pickCommunity("south"));
  expect(first.result.current.communityId).toBe("south");
  expect(mockStore.get(COMMUNITY_KEY)).toBe("south");
  await authedRequest("/api/v1/dashboard");
  expect(sent[sent.length - 1].headers["x-bandwagon-organization"]).toBe("south");
  await first.unmount();

  const second = await signedIn();
  expect(second.result.current.communityId).toBe("south");
});

test("a remembered community the person has left falls back to the first", async () => {
  mockStore.set(COMMUNITY_KEY, "gone");
  const { result } = await signedIn();
  expect(result.current.communityId).toBe("north");
  await authedRequest("/api/v1/dashboard");
  expect(sent[sent.length - 1].headers["x-bandwagon-organization"]).toBe("north");
});

test("a community that isn't in the session can't be picked", async () => {
  const { result } = await signedIn();
  await act(async () => result.current.pickCommunity("elsewhere"));
  expect(result.current.communityId).toBe("north");
  expect(mockStore.has(COMMUNITY_KEY)).toBe(false);
});

test("with the lock on, nothing is loaded until unlock succeeds", async () => {
  mockStore.set(TOKEN_KEY, "token-1");
  lockEnabledMock.mockResolvedValue(true);
  const { result } = await session();
  await waitFor(() => expect(result.current.status).toBe("locked"));
  expect(result.current.account).toBeNull();

  // Retry is for the offline screen and must not get past the lock.
  await act(async () => result.current.retry());
  unlockMock.mockResolvedValueOnce(false);
  await act(async () => expect(await result.current.unlock()).toBe(false));
  unlockMock.mockRejectedValueOnce(new Error("Face ID"));
  await act(async () => expect(await result.current.unlock()).toBe(false));
  expect(result.current.status).toBe("locked");
  expect(sent).toEqual([]);

  await act(async () => expect(await result.current.unlock()).toBe(true));
  expect(result.current.status).toBe("signedIn");
});

test("a lock setting that can't be read keeps the app locked", async () => {
  mockStore.set(TOKEN_KEY, "token-1");
  lockEnabledMock.mockRejectedValue(new Error("keychain"));
  const { result } = await session();
  await waitFor(() => expect(result.current.status).toBe("locked"));
  expect(sent).toEqual([]);
});

test("the lock starts off", async () => {
  const real = jest.requireActual("../src/session/lock") as typeof import("../src/session/lock");
  expect(await real.lockEnabled()).toBe(false);
});

test("the layout shows loading, then the screens", async () => {
  const read = deferred<string | null>();
  secureStore.getItemAsync.mockImplementationOnce(() => read.promise);
  await render(<RootLayout />);
  expect(screen.getByLabelText(t("loading"))).toBeTruthy();
  await act(async () => read.resolve(null));
  await waitFor(() => expect(screen.queryByLabelText(t("loading"))).toBeNull());
  expect(screen.getByText("the screens")).toBeTruthy();
});

test.each([
  ["youAreOffline", noNetwork],
  ["notAvailable", unavailable],
] as const)("the layout shows %s with Try Again", async (title, failure) => {
  mockStore.set(TOKEN_KEY, "token-1");
  respond = failure;
  const announce = jest.spyOn(AccessibilityInfo, "announceForAccessibility").mockImplementation(() => {});
  announce.mockClear();
  await render(<RootLayout />);
  expect(await screen.findByRole("header", { name: t(title) })).toBeTruthy();
  // VoiceOver is told, and told again when trying again ends the same way.
  expect(announce.mock.calls).toEqual([[t(title)]]);
  const again = () => fireEvent.press(screen.getByRole("button", { name: t("tryAgain") }));
  await again();
  await waitFor(() => expect(announce.mock.calls).toEqual([[t(title)], [t(title)]]));
  respond = good;
  await again();
  await waitFor(() => expect(screen.getByText("the screens")).toBeTruthy());
  await waitFor(() => expect(screen.queryByRole("header", { name: t(title) })).toBeNull());
  expect(announce).toHaveBeenCalledTimes(2);
});
