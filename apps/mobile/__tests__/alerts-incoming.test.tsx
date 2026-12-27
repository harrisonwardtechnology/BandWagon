// An alert that arrives while the app is open, and one the person taps: with the app
// open, locked, signed out or closed. The whole app is drawn, with a made-up iPhone.
import { act, fireEvent, renderRouter, screen, waitFor, within } from "expo-router/testing-library";
import { router } from "expo-router";
import { AppState } from "react-native";

import { TAP_LASTS_MS } from "../src/alerts/incoming";
import { t } from "../src/strings";
import { alertFromApple, iphone, notifications, tapOn } from "../test-support/notifications";
import { event, overview } from "../test-support/rides";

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
jest.mock("react-native-passkeys", () => ({}));
jest.mock("expo-local-authentication", () => ({ authenticateAsync: jest.fn() }));
jest.mock("@expo/app-integrity", () => ({ isSupported: true }));
jest.mock("expo-status-bar", () => ({ StatusBar: () => null }));
jest.mock("../src/reporting/report", () => ({ ...jest.requireActual("../src/reporting/report"), report: jest.fn() }));

/** `broken` makes every switch of community do nothing. `afterPick` runs right after one is asked for. `signIn` is the app's own. */
const mockSession = { broken: false, signIn: (_token: string): Promise<void> => Promise.reject(new Error("not drawn")), afterPick: () => {} };
jest.mock("../src/session/SessionProvider", () => {
  const real = jest.requireActual("../src/session/SessionProvider");
  const pickThen = (pick: (id: string) => void) => (id: string) => {
    pick(id);
    mockSession.afterPick();
  };
  return {
    ...real,
    useSession: () => {
      const session = real.useSession();
      mockSession.signIn = session.signIn;
      return mockSession.broken ? { ...session, pickCommunity: () => {} } : { ...session, pickCommunity: pickThen(session.pickCommunity) };
    },
  };
});

const report = jest.requireMock("../src/reporting/report").report as jest.Mock;
const secureStore = jest.requireMock("expo-secure-store") as { setItemAsync: jest.Mock };
const { authenticateAsync } = jest.requireMock("expo-local-authentication") as { authenticateAsync: jest.Mock };

const NORTH = "11111111-1111-4111-8111-111111111111";
const SOUTH = "22222222-2222-4222-8222-222222222222";
const STRANGER = "33333333-3333-4333-8333-333333333333";
const community = (id: string, name: string) => ({
  id,
  slug: name,
  displayName: name,
  primaryHostname: null,
  branding: { communityName: null, tagline: "", welcomeText: null, logoUrl: null, accentColor: "#5b1a8a" },
});

type Reply = { status: number; body: unknown };
const ok = (body: unknown): Reply => ({ status: 200, body });
const refused = (): Reply => ({ status: 401, body: { error: { code: "not_signed_in", message: "Sign in to keep going." } } });
const unavailable = (): Reply => ({ status: 503, body: { error: { code: "unavailable", message: "Not open." } } });

const working = () => ok({ dashboard: overview({ events: [event("Band Practice", new Date(now + 86_400_000).toISOString())] }) });

let sessions: () => Reply | Promise<Reply>;
let dashboards: () => Reply | Promise<Reply>;
/** The answer to Invite a Trusted Adult. */
let invites: () => Reply | Promise<Reply>;
/** The community of each ride overview asked for, in order. */
let asked: string[];
let listeners: Set<(state: string) => void>;
let now: number;
let consoles: jest.SpyInstance[];

beforeEach(() => {
  jest.restoreAllMocks();
  iphone.reset();
  report.mockClear();
  secureStore.setItemAsync.mockClear();
  authenticateAsync.mockReset().mockResolvedValue({ success: true });
  mockStore.clear();
  mockStore.set("bandwagon.sessionToken", "token-1");
  mockSession.broken = false;
  mockSession.afterPick = () => {};
  invites = unavailable;
  asked = [];
  now = Date.now();
  listeners = new Set();
  (AppState as { currentState: unknown }).currentState = "active";
  jest.spyOn(AppState, "addEventListener").mockImplementation(((_type: string, listener: (state: string) => void) => {
    listeners.add(listener);
    return { remove: () => listeners.delete(listener) };
  }) as never);
  consoles = (["log", "info", "debug", "warn", "error"] as const).map((name) => jest.spyOn(console, name).mockImplementation(() => {}));
  sessions = () =>
    ok({
      person: { id: "p", displayName: "Test Person", type: "adult" },
      householdId: null,
      communities: [community(NORTH, "North Band"), community(SOUTH, "South Team")],
    });
  dashboards = working;
  global.fetch = jest.fn(async (url: string, init: { method: string; headers: Record<string, string> }) => {
    const path = url.replace("https://bandwagon.club", "");
    let reply: Reply;
    if (path === "/api/v1/dashboard") {
      asked.push(init.headers["x-bandwagon-organization"]);
      reply = await dashboards();
    } else if (init.method === "DELETE") reply = ok({ ok: true });
    else if (init.method === "POST") reply = await invites();
    else reply = path === "/api/v1/session" ? await sessions() : unavailable();
    return { ok: reply.status < 400, status: reply.status, headers: { get: () => null }, text: async () => JSON.stringify(reply.body) };
  }) as unknown as typeof fetch;
});

// Whatever a test did, nothing about an alert was reported, logged or saved.
afterEach(() => {
  expect(report).not.toHaveBeenCalled();
  consoles.forEach((spy) => expect(spy).not.toHaveBeenCalled());
  const saved = secureStore.setItemAsync.mock.calls.map(([name]) => name);
  expect(saved.filter((name) => !["bandwagon.lastCommunityId", "bandwagon.sessionToken"].includes(name))).toEqual([]);
});

const settle = () => act(async () => {});
let app: Awaited<ReturnType<typeof renderRouter>>;
const path = () => app.getPathname();

async function start() {
  app = await renderRouter("./src/app");
  // Not before: drawing the app puts its own clock in.
  now = Date.now();
  jest.spyOn(Date, "now").mockImplementation(() => now);
  await settle();
}

async function startOnHome() {
  await start();
  await screen.findByText("Band Practice");
}

const tap = (fields: Record<string, unknown>) => act(async () => iphone.tap(tapOn(alertFromApple(fields))));
const receive = async (fields: Record<string, unknown>) => {
  let told: unknown;
  await act(async () => {
    told = await iphone.receive(alertFromApple(fields));
  });
  return told;
};
const go = (to: string) => act(async () => router.navigate(to as never));
const press = (name: string) => fireEvent.press(screen.getByRole("button", { name }));
const locked = () => screen.queryByRole("header", { name: t("locked") }) !== null;
const inCommunity = (name: string) => screen.queryAllByRole("button", { name }).length > 0;

const change = (state: string) =>
  act(async () => {
    (AppState as { currentState: unknown }).currentState = state;
    [...listeners].forEach((listener) => listener(state));
  });

/** Away for this long, with something done before the app is in front again. */
async function away(ms: number, meanwhile: () => Promise<unknown> = settle) {
  await change("inactive");
  await change("background");
  now += ms;
  await meanwhile();
  await change("active");
}

/** On, and refusing until the test unlocks. */
function lockOn() {
  mockStore.set("bandwagon.faceIdLock", "on");
  authenticateAsync.mockResolvedValue({ success: false });
}

async function startAndLock() {
  mockStore.set("bandwagon.faceIdLock", "on");
  await startOnHome();
  lockOn();
  await away(60_000);
  expect(locked()).toBe(true);
}

async function unlock() {
  authenticateAsync.mockResolvedValue({ success: true });
  await press(t("tryAgain"));
  await waitFor(() => expect(locked()).toBe(false));
  await settle();
}

/** The screens stacked in one tab. */
function stackOf(tab: string): string[] {
  type State = { routes: { name: string; state?: State }[] };
  const find = (state: State | undefined): State | undefined => {
    for (const route of state?.routes ?? []) {
      const found = route.name === tab && route.state ? route.state : find(route.state);
      if (found) return found;
    }
    return undefined;
  };
  return (find(app.getRouterState() as State)?.routes ?? []).map((route) => route.name);
}

describe("while the app is open", () => {
  test("an alert shows a banner with its sound, stays in the list and sets no badge", async () => {
    await startOnHome();
    expect(await receive({ t: "ride_matched", o: NORTH })).toEqual({
      shouldShowBanner: true,
      shouldShowList: true,
      shouldPlaySound: true,
      shouldSetBadge: false,
    });
  });

  test("the rides are read again for the community on screen, and nothing moves", async () => {
    await startOnHome();
    await receive({ t: "ride_matched", o: SOUTH });
    expect(asked).toEqual([NORTH, NORTH]);
    expect(path()).toBe("/home");
    expect(inCommunity("North Band")).toBe(true);
  });

  test("a locked app shows the banner and reads nothing", async () => {
    await startAndLock();
    expect(await receive({ t: "ride_matched", o: NORTH })).toMatchObject({ shouldShowBanner: true });
    expect(asked).toEqual([NORTH]);
    expect(locked()).toBe(true);
  });

  test("a signed-out app shows the banner and reads nothing", async () => {
    mockStore.clear();
    await start();
    expect(await receive({ t: "ride_matched", o: NORTH })).toMatchObject({ shouldShowBanner: true });
    expect(global.fetch).not.toHaveBeenCalled();
    expect(path()).toBe("/sign-in");
  });

  test("one with nothing in it does no harm", async () => {
    await startOnHome();
    await act(async () => void (await iphone.receive({} as never)));
    expect(path()).toBe("/home");
  });
});

describe("a tap while signed in and unlocked", () => {
  test.each([
    ["ride_matched", "/rides"],
    ["household_delegate_activity", "/account/trusted-adults"],
    ["platform_test", "/alerts"],
    ["safety_alert", "/home"],
  ])("%s opens %s", async (type, route) => {
    await startOnHome();
    if (route === "/home") await go("/pass");
    await tap({ t: type, o: NORTH });
    expect(path()).toBe(route);
    expect(asked.every((id) => id === NORTH)).toBe(true);
  });

  test("the test alert as the server sends it, with no community, opens Alerts", async () => {
    await startOnHome();
    await tap({ t: "platform_test", o: null });
    expect(path()).toBe("/alerts");
  });

  test("another of the person's communities is switched to first, the way the picker does it, and then the screen opens", async () => {
    await startOnHome();
    const shownIn: (string | undefined)[] = [];
    const dismissTo = router.dismissTo;
    jest.spyOn(router, "dismissTo").mockImplementation((...args) => {
      shownIn.push(inCommunity("South Team") ? "South Team" : "North Band");
      return dismissTo(...args);
    });
    await tap({ t: "ride_matched", o: SOUTH });
    expect(shownIn).toEqual(["South Team"]);
    expect(path()).toBe("/rides");
    expect(asked.at(-1)).toBe(SOUTH);
    expect(mockStore.get("bandwagon.lastCommunityId")).toBe(SOUTH);
  });

  test("a second tap that comes before the first one's switch is drawn is the one that opens", async () => {
    await startOnHome();
    let once = true;
    mockSession.afterPick = () => {
      if (once) iphone.tap(tapOn(alertFromApple({ t: "household_delegate_activity", o: NORTH })));
      once = false;
    };
    await tap({ t: "ride_matched", o: SOUTH });
    expect(once).toBe(false);
    expect(path()).toBe("/account/trusted-adults");
    expect(mockStore.get("bandwagon.lastCommunityId")).toBe(NORTH);
    await go("/home");
    expect(inCommunity("North Band")).toBe(true);
  });

  test.each([
    ["opens another tab", { t: "ride_matched", o: NORTH }, "/rides"],
    ["only changes the community", { t: "safety_alert", o: SOUTH }, "/home"],
  ])("the open list of communities closes when a tap %s, and stays closed", async (_what, fields, route) => {
    await startOnHome();
    const sheet = () => screen.queryByTestId("community-sheet-scroll", { includeHiddenElements: true });
    await press("North Band");
    expect(sheet()).not.toBeNull();
    await tap(fields);
    expect(path()).toBe(route);
    expect(sheet()).toBeNull();
    await go("/home");
    expect(sheet()).toBeNull();
  });

  test("a switch that doesn't happen opens Home in the community on screen", async () => {
    await startOnHome();
    mockSession.broken = true;
    await go("/pass");
    await tap({ t: "ride_matched", o: SOUTH });
    expect(path()).toBe("/home");
    expect(inCommunity("North Band")).toBe(true);
    expect(asked).not.toContain(SOUTH);
    // It's done with: nothing later opens it.
    mockSession.broken = false;
    await go("/pass");
    expect(path()).toBe("/pass");
  });

  test("the server's word for the rest opens Home in its community", async () => {
    await startOnHome();
    await go("/pass");
    await tap({ t: "other", o: SOUTH });
    expect(path()).toBe("/home");
    expect(inCommunity("South Team")).toBe(true);
  });

  test.each([
    ["a community the person isn't in", { t: "ride_matched", o: STRANGER }],
    ["a type the app doesn't know", { t: "something_new", o: SOUTH }],
    ["the server's word for the rest, from a community the person isn't in", { t: "other", o: STRANGER }],
    ["nothing at all", {}],
    ["the wrong kinds of thing", { t: { a: 1 }, o: 7 }],
  ])("%s opens Home and switches nothing", async (_what, fields) => {
    await startOnHome();
    await go("/pass");
    await tap(fields);
    expect(path()).toBe("/home");
    expect(inCommunity("North Band")).toBe(true);
    expect(mockStore.has("bandwagon.lastCommunityId")).toBe(false);
  });

  test.each([[{}], [{ notification: null }], [{ notification: { request: { identifier: "x", trigger: "no" } } }], [{ notification: { request: { trigger: null } } }]])(
    "a tap the library couldn't fill in (%#) opens Home",
    async (response) => {
      await startOnHome();
      await go("/pass");
      await act(async () => iphone.tap(response as never));
      expect(path()).toBe("/home");
    },
  );

  test("the same tap delivered again does nothing more, and a new alert of the same kind does", async () => {
    await startOnHome();
    const response = tapOn(alertFromApple({ t: "ride_matched", o: NORTH }));
    await act(async () => iphone.tap(response));
    expect(path()).toBe("/rides");
    await go("/home");
    await act(async () => iphone.tap(response));
    expect(path()).toBe("/home");
    await tap({ t: "ride_matched", o: NORTH });
    expect(path()).toBe("/rides");
  });

  test("the library keeps nothing about it either", async () => {
    await startOnHome();
    await tap({ t: "ride_matched", o: NORTH });
    expect(notifications.getLastNotificationResponse()).toBeNull();
  });
});

describe("Back after a tap", () => {
  test("Rides opens at its list, with what was open in it closed and no second list", async () => {
    await startOnHome();
    await go("/rides");
    await act(async () => router.push("/rides/ask"));
    expect(stackOf("rides")).toEqual(["index", "ask"]);
    await tap({ t: "ride_matched", o: NORTH });
    expect(path()).toBe("/rides");
    expect(stackOf("rides")).toEqual(["index"]);
    await act(async () => router.push("/rides/ask"));
    await go("/home");
    await tap({ t: "ride_matched", o: NORTH });
    expect(path()).toBe("/rides");
    expect(stackOf("rides")).toEqual(["index"]);
  });

  test("Trusted Adults has Account behind it, and a second tap there adds nothing", async () => {
    await startOnHome();
    await tap({ t: "household_delegate_activity", o: NORTH });
    expect(stackOf("account")).toEqual(["index", "trusted-adults"]);
    await tap({ t: "household_delegate_activity", o: NORTH });
    expect(path()).toBe("/account/trusted-adults");
    expect(stackOf("account")).toEqual(["index", "trusted-adults"]);
    await act(async () => router.back());
    expect(path()).toBe("/account");
  });
});

describe("a tap while an invitation is being sent", () => {
  const invited = (emailSent: boolean) => ok({ canManage: true, trustedAdults: [], invitations: [], familiesHelped: [], emailSent, invitationId: "i" });

  /** Sends one, and returns how to answer it. */
  async function sending() {
    await startOnHome();
    await go("/account/trusted-adults");
    await act(async () => router.push("/account/invite-trusted-adult"));
    let answer!: (reply: Reply) => void;
    invites = () => new Promise((done) => (answer = done));
    await fireEvent.changeText(screen.getByLabelText(t("theirEmail")), "gran@example.test");
    await fireEvent.press(screen.getByRole("switch", { name: t("mayRequestRides") }));
    await press(t("allChildrenChoice"));
    await press(t("sendInvitation"));
    return (reply: Reply) => act(async () => answer(reply));
  }

  const waits = () => {
    expect(path()).toBe("/account/invite-trusted-adult");
    expect(mockStore.has("bandwagon.lastCommunityId")).toBe(false);
  };
  const opened = () => {
    expect(path()).toBe("/rides");
    expect(mockStore.get("bandwagon.lastCommunityId")).toBe(SOUTH);
  };

  test.each([
    ["sent", true, "invitationSent"],
    ["made with its email not sent", false, "emailNotSent"],
  ] as const)("waits while it's sent and while the screen says it was %s, and opens after Done", async (_how, emailSent, words) => {
    const answer = await sending();
    await tap({ t: "ride_matched", o: SOUTH });
    waits();
    await answer(invited(emailSent));
    await settle();
    expect(screen.getByText(t(words))).toBeTruthy();
    waits();
    await press(t("done"));
    await settle();
    opened();
  });

  test("a tap that comes while the result is showing waits for Done too", async () => {
    const answer = await sending();
    await answer(invited(false));
    await tap({ t: "household_delegate_activity", o: SOUTH });
    waits();
    expect(screen.getByText(t("emailNotSent"))).toBeTruthy();
    await press(t("done"));
    await settle();
    expect(path()).toBe("/account/trusted-adults");
    expect(mockStore.get("bandwagon.lastCommunityId")).toBe(SOUTH);
  });

  test("opens once the person goes to another tab with the result still there", async () => {
    const answer = await sending();
    await tap({ t: "ride_matched", o: SOUTH });
    await answer(invited(false));
    waits();
    await go("/pass");
    await settle();
    opened();
  });

  test("opens once the server has refused it, since there's no result to close", async () => {
    const answer = await sending();
    await tap({ t: "ride_matched", o: SOUTH });
    waits();
    await answer(unavailable());
    await settle();
    opened();
  });

  test.each(["while it's sent", "while the result is showing"])("is dropped if it waits longer than a tap lasts %s", async (when) => {
    const answer = await sending();
    await tap({ t: "ride_matched", o: SOUTH });
    if (when === "while it's sent") now += TAP_LASTS_MS + 1;
    await answer(invited(false));
    if (when !== "while it's sent") now += TAP_LASTS_MS + 1;
    await press(t("done"));
    await settle();
    expect(path()).toBe("/account/trusted-adults");
    expect(mockStore.has("bandwagon.lastCommunityId")).toBe(false);
  });

  test("a lock that closes the form doesn't hold taps for good", async () => {
    mockStore.set("bandwagon.faceIdLock", "on");
    await sending();
    lockOn();
    await away(60_000);
    await tap({ t: "ride_matched", o: NORTH });
    await unlock();
    expect(path()).toBe("/rides");
  });
});

describe("a tap while locked", () => {
  test("waits, asks for nothing, and opens once after the unlock", async () => {
    await startAndLock();
    await tap({ t: "ride_matched", o: SOUTH });
    expect(path()).toBe("/home");
    expect(asked).toEqual([NORTH]);
    await unlock();
    expect(path()).toBe("/rides");
    expect(asked.at(-1)).toBe(SOUTH);
    await go("/home");
    lockOn();
    await away(60_000);
    await unlock();
    expect(path()).toBe("/home");
  });

  test("a tap that brings the app back after a long time away waits for the lock it's about to meet", async () => {
    mockStore.set("bandwagon.faceIdLock", "on");
    await startOnHome();
    lockOn();
    // iOS hands over the tap before it says the app is in front.
    await away(60_000, async () => {
      await tap({ t: "ride_matched", o: SOUTH });
      expect(path()).toBe("/home");
    });
    expect(locked()).toBe(true);
    expect(path()).toBe("/home");
    expect(asked).toEqual([NORTH]);
    await unlock();
    expect(path()).toBe("/rides");
  });

  test("a tap that brings the app back with no lock opens once it's in front", async () => {
    await startOnHome();
    await away(1_000, () => tap({ t: "ride_matched", o: NORTH }));
    expect(path()).toBe("/rides");
  });

  test("the newest of two taps wins", async () => {
    await startAndLock();
    await tap({ t: "ride_matched", o: SOUTH });
    await tap({ t: "household_delegate_activity", o: NORTH });
    await unlock();
    expect(path()).toBe("/account/trusted-adults");
    expect(asked).not.toContain(SOUTH);
  });

  test.each([
    ["exactly the limit", TAP_LASTS_MS, "/rides"],
    ["longer", TAP_LASTS_MS + 1, "/home"],
    ["a clock set back", -1, "/home"],
  ])("%s before the unlock", async (_what, wait, route) => {
    await startAndLock();
    await tap({ t: "ride_matched", o: NORTH });
    now += wait;
    await unlock();
    expect(path()).toBe(route);
  });

  test("a 401 that lands behind the lock drops it", async () => {
    mockStore.set("bandwagon.faceIdLock", "on");
    await startOnHome();
    // Asked for before the lock, and answered after it.
    let answer!: (reply: Reply) => void;
    dashboards = () => new Promise((done) => (answer = done));
    await receive({ t: "ride_matched", o: NORTH });
    lockOn();
    await away(60_000);
    expect(locked()).toBe(true);
    await tap({ t: "ride_matched", o: NORTH });
    await act(async () => answer(refused()));
    await screen.findByRole("button", { name: t("passkeyButton") });
    dashboards = working;
    await signInAgain();
    expect(path()).toBe("/home");
  });

  test("signing out from the lock drops it, so it isn't there for the next person", async () => {
    await startAndLock();
    await tap({ t: "ride_matched", o: NORTH });
    await fireEvent.press(within(screen.getByTestId("lock-screen")).getByRole("button", { name: t("signOut") }));
    await screen.findByRole("button", { name: t("passkeyButton") });
    await signInAgain();
    expect(path()).toBe("/home");
  });
});

/** The next person signs in on the same phone, the way the Sign In screen does it. */
async function signInAgain() {
  sessions = () =>
    ok({ person: { id: "q", displayName: "Next Person", type: "adult" }, householdId: null, communities: [community(NORTH, "North Band")] });
  await act(async () => mockSession.signIn("token-2"));
  await screen.findByText("Band Practice");
  await settle();
}

test("a tap waiting for one person is dropped when another takes their place, sign-out seen or not", async () => {
  await startAndLock();
  await tap({ t: "ride_matched", o: NORTH });
  await signInAgain();
  expect(locked()).toBe(false);
  expect(path()).toBe("/home");
});

describe("a tap that starts the app", () => {
  const startWith = async (fields: Record<string, unknown>) => {
    const response = tapOn(alertFromApple(fields));
    iphone.tapToStart(response);
    await start();
    return response;
  };

  test.each([
    ["ride_matched", "/rides", "rides", ["index"]],
    ["household_delegate_activity", "/account/trusted-adults", "account", ["index", "trusted-adults"]],
  ] as const)("%s opens %s once the sign-in has been checked", async (type, route, tab, stack) => {
    let answer!: (reply: Reply) => void;
    const good = sessions();
    sessions = () => new Promise((done) => (answer = done));
    const response = await startWith({ t: type, o: SOUTH });
    expect(asked).toEqual([]);
    await act(async () => answer(await good));
    await settle();
    expect(path()).toBe(route);
    expect(stackOf(tab)).toEqual(stack);
    expect(mockStore.get("bandwagon.lastCommunityId")).toBe(SOUTH);
    // The library can hand over the same tap through its listener too.
    await go("/home");
    await act(async () => iphone.tap(response));
    expect(path()).toBe("/home");
  });

  test("waits for the unlock and for the sign-in to be checked", async () => {
    lockOn();
    await startWith({ t: "ride_matched", o: NORTH });
    expect(locked()).toBe(true);
    expect(global.fetch).not.toHaveBeenCalled();
    await unlock();
    await waitFor(() => expect(path()).toBe("/rides"));
  });

  test("still opens when the first check failed and Try Again worked", async () => {
    const good = sessions;
    sessions = unavailable;
    await startWith({ t: "ride_matched", o: NORTH });
    sessions = good;
    await press(t("tryAgain"));
    await waitFor(() => expect(path()).toBe("/rides"));
  });

  test("is dropped when the check only works after it's too old", async () => {
    const good = sessions;
    sessions = unavailable;
    await startWith({ t: "ride_matched", o: NORTH });
    sessions = good;
    now += TAP_LASTS_MS + 1;
    await press(t("tryAgain"));
    await screen.findByText("Band Practice");
    await settle();
    expect(path()).toBe("/home");
  });

  test("a signed-out app drops it", async () => {
    mockStore.clear();
    await startWith({ t: "ride_matched", o: NORTH });
    expect(path()).toBe("/sign-in");
    await signInAgain();
    expect(path()).toBe("/home");
  });

  test("a sign-in the server refuses drops it", async () => {
    sessions = refused;
    await startWith({ t: "ride_matched", o: NORTH });
    await screen.findByRole("button", { name: t("passkeyButton") });
    await signInAgain();
    expect(path()).toBe("/home");
  });

  test("signing out from the lock drops it", async () => {
    lockOn();
    await startWith({ t: "ride_matched", o: NORTH });
    await fireEvent.press(within(screen.getByTestId("lock-screen")).getByRole("button", { name: t("signOut") }));
    await screen.findByRole("button", { name: t("passkeyButton") });
    await signInAgain();
    expect(path()).toBe("/home");
  });
});

test("the handler is set as the app's code loads, before anything is drawn", () => {
  jest.isolateModules(() => {
    const fresh = require("../test-support/notifications") as typeof import("../test-support/notifications");
    require("../src/alerts/incoming");
    expect(fresh.notifications.setNotificationHandler).toHaveBeenCalledTimes(1);
  });
});
