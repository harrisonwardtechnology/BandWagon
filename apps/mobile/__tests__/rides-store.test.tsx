// The ride overview every ride screen shares, and the one way a ride action is sent.
import { act, render, renderHook, waitFor } from "@testing-library/react-native";
import { useState, type ReactNode } from "react";
import { AppState } from "react-native";

import type { RideOverview } from "../src/api/types";
import { directionLabel, rideDay, rideDayAndTime, rideTime, statusLabel } from "../src/rides/format";
import { useRides } from "../src/rides/store";
import { safeWrite } from "../src/rides/useKeyedAction";
import { useRideAction } from "../src/rides/useRideAction";
import { SessionProvider, useSession } from "../src/session/SessionProvider";
import { t } from "../src/strings";
import { event, overview } from "../test-support/rides";

const mockStore = new Map<string, string>();
jest.mock("expo-secure-store", () => ({
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: 6,
  getItemAsync: jest.fn(async (key: string) => mockStore.get(key) ?? null),
  setItemAsync: jest.fn(async (key: string, value: string) => void mockStore.set(key, value)),
  deleteItemAsync: jest.fn(async (key: string) => void mockStore.delete(key)),
}));
jest.mock("../src/session/freshInstall", () => ({ clearIfFreshInstall: async () => {} }));
jest.mock("../src/config", () => ({ apiBaseUrl: () => "https://bandwagon.club" }));
jest.mock("expo-router", () => ({ useSegments: () => ["(app)", "rides"] }));
jest.mock("expo-local-authentication", () => ({ authenticateAsync: jest.fn(async () => ({ success: true })) }));
jest.mock("expo-file-system", () => ({ Paths: { cache: "" }, File: class { exists = false; } }));
jest.mock("expo-sharing", () => ({}));
jest.mock("@expo/app-integrity", () => ({ isSupported: true }));
jest.mock("expo-application", () => ({ nativeApplicationVersion: "1.0.0", nativeBuildVersion: "7" }));
jest.mock("../src/reporting/report", () => ({ report: jest.fn() }));

const report = jest.requireMock("../src/reporting/report").report as jest.Mock;
const secureStore = jest.requireMock("expo-secure-store") as { setItemAsync: jest.Mock };

type Reply = { status: number; body: unknown };
type Sent = { path: string; method: string; community: string; key: string | undefined; body: string | undefined };
let sent: Sent[] = [];
let read: (community: string) => Reply | Promise<Reply>;
let write: () => Reply | Promise<Reply>;
let listeners: Set<(state: string) => void>;
let now: number;

const ok = (dashboard: RideOverview): Reply => ({ status: 200, body: { dashboard } });
const refused = (status: number, code: string, message: string): Reply => ({ status, body: { error: { code, message } } });
const noNetwork = (): Reply => {
  throw new TypeError("Network request failed");
};
const named = (title: string) => overview({ events: [event(title, null)] });
const community = (id: string) => ({
  id,
  slug: id,
  displayName: id,
  primaryHostname: null,
  branding: { communityName: null, tagline: "", welcomeText: null, logoUrl: null, accentColor: "#000000" },
});

beforeEach(() => {
  jest.restoreAllMocks();
  report.mockClear();
  secureStore.setItemAsync.mockClear();
  mockStore.clear();
  mockStore.set("bandwagon.sessionToken", "token-1");
  sent = [];
  read = (id) => ok(named(id));
  write = () => ok(named("after the action"));
  now = 1_000_000;
  jest.spyOn(Date, "now").mockImplementation(() => now);
  listeners = new Set();
  jest.spyOn(AppState, "addEventListener").mockImplementation(((_type: string, listener: (state: string) => void) => {
    listeners.add(listener);
    return { remove: () => listeners.delete(listener) };
  }) as never);
  global.fetch = jest.fn(async (url: string, init: { method: string; headers: Record<string, string>; body?: string }) => {
    const path = url.replace("https://bandwagon.club", "");
    const { headers, method, body } = init;
    sent.push({ path, method, community: headers["x-bandwagon-organization"], key: headers["idempotency-key"], body });
    const reply: Reply =
      path === "/api/v1/session"
        ? {
            status: 200,
            body: {
              person: { id: "p", displayName: "Test Person", type: "adult" },
              householdId: null,
              communities: [community("north"), community("south")],
            },
          }
        : path === "/api/v1/devices/current/push-token"
          ? { status: 200, body: {} }
          : method === "GET"
            ? await read(headers["x-bandwagon-organization"])
            : await write();
    return {
      ok: reply.status < 400,
      status: reply.status,
      headers: { get: () => null },
      text: async () => JSON.stringify(reply.body),
    };
  }) as unknown as typeof fetch;
});

const reads = () => sent.filter((one) => one.path === "/api/v1/dashboard").map((one) => one.community);
const writes = () => sent.filter((one) => one.method === "POST");

function deferred() {
  let resolve!: (reply: Reply) => void;
  const promise = new Promise<Reply>((done) => (resolve = done));
  return { promise, resolve };
}

/** Two screens reading the store, and one that sends actions. */
async function open(status = "signedIn") {
  const hook = await renderHook(
    () => ({ session: useSession(), home: useRides(), rides: useRides(), action: useRideAction() }),
    { wrapper: ({ children }: { children: ReactNode }) => <SessionProvider>{children}</SessionProvider> },
  );
  await waitFor(() => expect(hook.result.current.session.status).toBe(status));
  const now = () => hook.result.current;
  return { ...hook, now, title: () => now().home.overview?.events[0]?.title ?? null };
}

async function loaded() {
  const app = await open();
  await waitFor(() => expect(app.now().home.state).toBe("ready"));
  return app;
}

const tell = (state: string) => act(async () => [...listeners].forEach((listener) => listener(state)));
async function away(milliseconds: number) {
  await tell("background");
  now += milliseconds;
  await tell("active");
}

const send = (key: string, communityId: string | null) =>
  safeWrite<{ dashboard: RideOverview }>("POST", "/api/v1/rides/r1/status", key, communityId, BODY);
const BODY = { toStatus: "arrived" };
type App = Awaited<ReturnType<typeof open>>;

/** One provider with a list of forms to put up and take down, each with its own useRideAction(). */
async function forms(...names: string[]) {
  const shown: Record<string, ReturnType<typeof useRideAction>> = {};
  let session!: ReturnType<typeof useSession>;
  let setNames!: (names: string[]) => void;
  function Form({ name }: { name: string }) {
    shown[name] = useRideAction();
    return null;
  }
  function Screens() {
    const [open, setOpen] = useState(names);
    setNames = setOpen;
    session = useSession();
    useRides();
    return open.map((name) => <Form key={name} name={name} />);
  }
  await render(
    <SessionProvider>
      <Screens />
    </SessionProvider>,
  );
  await waitFor(() => expect(session.status).toBe("signedIn"));
  return {
    form: (name: string) => shown[name],
    session: () => session,
    show: (...next: string[]) => act(async () => setNames(next)),
    tap: async (name: string, action = "ask", body: unknown = BODY) => {
      let worked!: boolean;
      await act(async () => void (worked = await shown[name].run(action, body, send)));
      return worked;
    },
  };
}

/** Starts an action and leaves it out. `outcome()` waits for what run() said. */
async function begin(app: App, action = "status:r1", body: unknown = BODY) {
  let running!: Promise<boolean>;
  await act(async () => void (running = app.now().action.run(action, body, send)));
  return async () => {
    let said!: boolean;
    await act(async () => void (said = await running));
    return said;
  };
}
const act1 = async (app: App, action?: string, body?: unknown) => (await begin(app, action, body))();

describe("the store", () => {
  test("two screens share one fetch and one answer", async () => {
    const app = await open();
    await waitFor(() => expect(app.now().home.state).toBe("ready"));
    expect(app.now().home.overview).toEqual(named("north"));
    expect(app.now().rides.overview).toBe(app.now().home.overview);
    expect(reads()).toEqual(["north"]);
  });

  test("it's loading until the answer is in", async () => {
    const answer = deferred();
    read = () => answer.promise;
    const app = await open();
    expect(app.now().home).toMatchObject({ overview: null, state: "loading" });
    await act(async () => answer.resolve(ok(named("north"))));
    expect(app.now().home.state).toBe("ready");
  });

  test("a late answer for the community just left is dropped", async () => {
    const late = deferred();
    read = (id) => (id === "north" ? late.promise : ok(named(id)));
    const app = await open();
    await act(async () => app.now().session.pickCommunity("south"));
    await waitFor(() => expect(app.title()).toBe("south"));
    await act(async () => late.resolve(ok(named("north"))));
    expect(app.title()).toBe("south");
  });

  test("the old community's overview is gone as soon as another is picked", async () => {
    const app = await loaded();
    const answer = deferred();
    read = () => answer.promise;
    await act(async () => app.now().session.pickCommunity("south"));
    expect(app.now().home).toMatchObject({ overview: null, state: "loading" });
    expect(app.now().rides).toMatchObject({ overview: null, state: "loading" });
    await act(async () => answer.resolve(ok(named("south"))));
    expect(app.title()).toBe("south");
  });

  test.each([
    ["offline", noNetwork],
    ["unavailable", () => refused(503, "unavailable", "Not open.")],
    ["unavailable", () => refused(403, "not_allowed", "You don't have access to that community.")],
  ] as const)("a load that fails is %s, and refresh() tries again", async (state, failure) => {
    read = failure;
    const app = await open();
    await waitFor(() => expect(app.now().home.state).toBe(state));
    expect(app.now().home.overview).toBeNull();
    read = (id) => ok(named(id));
    await act(async () => app.now().rides.refresh());
    expect(app.now().home.state).toBe("ready");
    expect(app.title()).toBe("north");
  });

  test("refresh() keeps the overview up while it asks", async () => {
    const app = await loaded();
    const answer = deferred();
    read = () => answer.promise;
    await act(async () => void app.now().home.refresh());
    expect(app.now().home).toMatchObject({ overview: named("north"), state: "ready" });
    await act(async () => answer.resolve(ok(named("newer"))));
    expect(app.title()).toBe("newer");
  });

  test("two screens ask once between them on each return from the background", async () => {
    const app = await loaded();
    await away(1_000);
    expect(reads()).toHaveLength(2);
    await tell("inactive");
    await tell("active");
    expect(reads()).toHaveLength(2);
    await away(1_000);
    expect(reads()).toHaveLength(3);
    expect(app.title()).toBe("north");
  });

  test("signing out empties it, and a late answer doesn't fill it again", async () => {
    const app = await loaded();
    const late = deferred();
    read = () => late.promise;
    await act(async () => void app.now().home.refresh());
    await act(async () => app.now().session.signOut());
    expect(app.now().home.overview).toBeNull();
    await act(async () => late.resolve(ok(named("late"))));
    expect(app.now().home.overview).toBeNull();
    expect(reads()).toHaveLength(2);
  });

  test("nothing from it is saved on the phone or reported", async () => {
    read = () => refused(500, "server_problem", "Something went wrong. Try again.");
    const app = await open();
    await waitFor(() => expect(app.now().home.state).toBe("unavailable"));
    read = (id) => ok(named(id));
    await act(async () => app.now().home.refresh());
    await act1(app);
    expect(secureStore.setItemAsync).not.toHaveBeenCalled();
    expect(report).not.toHaveBeenCalled();
  });
});

describe("with the Face ID lock on", () => {
  async function locking() {
    mockStore.set("bandwagon.faceIdLock", "on");
    const app = await open("locked");
    expect(reads()).toEqual([]);
    await act(async () => void (await app.now().session.unlock()));
    await waitFor(() => expect(app.now().home.state).toBe("ready"));
    return app;
  }

  test("locking empties the store, and unlocking asks once", async () => {
    const app = await locking();
    await away(60_000);
    expect(app.now().session.status).toBe("locked");
    expect(app.now().home.overview).toBeNull();
    await act(async () => app.now().home.refresh());
    expect(reads()).toHaveLength(1);
    await act(async () => void (await app.now().session.unlock()));
    await waitFor(() => expect(app.now().home.state).toBe("ready"));
    expect(reads()).toHaveLength(2);
  });

  test.each([
    ["its answer", () => ok(named("after the action"))],
    ["its refusal", () => refused(403, "not_allowed", "That carpool is full.")],
  ])("an action out when it locks shows nothing from %s and isn't sent again", async (_name, reply) => {
    const app = await locking();
    const answer = deferred();
    write = () => answer.promise;
    const outcome = await begin(app);
    await away(60_000);
    await act(async () => answer.resolve(reply()));
    expect(await outcome()).toBe(false);
    expect(app.now().home.overview).toBeNull();
    expect(app.now().action.words).toBeNull();
    read = () => ok(named("the server's current state"));
    await act(async () => void (await app.now().session.unlock()));
    await waitFor(() => expect(app.title()).toBe("the server's current state"));
    expect(app.now().action.words).toBeNull();
    expect(writes()).toHaveLength(1);
  });

  test("words from just before the lock are gone after the unlock", async () => {
    const app = await locking();
    write = () => refused(403, "not_allowed", "That carpool is full.");
    await act1(app);
    expect(app.now().action.words).toBe("That carpool is full.");
    await away(60_000);
    expect(app.now().action.words).toBeNull();
    await act(async () => void (await app.now().session.unlock()));
    expect(app.now().action.words).toBeNull();
  });

  test("an action that ends after the unlock has the overview read again, not shown", async () => {
    const app = await locking();
    const answer = deferred();
    write = () => answer.promise;
    const outcome = await begin(app);
    await away(60_000);
    await act(async () => void (await app.now().session.unlock()));
    await waitFor(() => expect(app.now().home.state).toBe("ready"));
    // Read before the action was finished, so it's out of date by now.
    expect(app.title()).toBe("north");
    expect(app.now().action.busy).toBe(true);
    read = () => ok(named("the server's current state"));
    await act(async () => answer.resolve(ok(named("after the action"))));
    expect(await outcome()).toBe(false);
    await waitFor(() => expect(app.title()).toBe("the server's current state"));
    expect(writes()).toHaveLength(1);
  });
});

describe("a ride action", () => {
  test("its answer replaces the overview, with no second read", async () => {
    const app = await loaded();
    expect(await act1(app)).toBe(true);
    expect(app.now().rides.overview).toEqual(named("after the action"));
    expect(app.now().home.overview).toBe(app.now().rides.overview);
    expect(reads()).toHaveLength(1);
    expect(writes()[0]).toMatchObject({ path: "/api/v1/rides/r1/status", community: "north", body: JSON.stringify(BODY) });
  });

  test("a read that was already out doesn't undo it", async () => {
    const app = await loaded();
    const old = deferred();
    read = () => old.promise;
    await act(async () => void app.now().home.refresh());
    await act1(app);
    await act(async () => old.resolve(ok(named("from before"))));
    expect(app.title()).toBe("after the action");
  });

  test("a second one is refused while the first is out", async () => {
    const app = await loaded();
    const answer = deferred();
    write = () => answer.promise;
    const outcome = await begin(app);
    expect(app.now().action.busy).toBe(true);
    expect(await act1(app)).toBe(false);
    expect(await act1(app, "something else")).toBe(false);
    await act(async () => answer.resolve(ok(named("after the action"))));
    expect(await outcome()).toBe(true);
    expect(app.now().action.busy).toBe(false);
    expect(writes()).toHaveLength(1);
  });

  test.each([
    ["the server's words for a refusal", () => refused(403, "not_allowed", "That carpool is full."), "That carpool is full."],
    ["that it isn't answering", () => refused(503, "unavailable", "Still working."), "BandWagon Isn't Answering Right Now"],
    ["that the phone is offline", noNetwork, "You're Offline"],
  ])("a failure says %s, keeps the overview and reports nothing", async (_name, failure, words) => {
    const app = await loaded();
    write = failure;
    expect(await act1(app)).toBe(false);
    expect(app.now().action).toMatchObject({ busy: false, words });
    expect(app.title()).toBe("north");
    expect(report).not.toHaveBeenCalled();
    write = () => ok(named("after the action"));
    await act1(app);
    expect(app.now().action.words).toBeNull();
  });

  test("a server problem says so and is reported once", async () => {
    const app = await loaded();
    write = () => refused(500, "server_problem", "Broke.");
    await act1(app);
    expect(app.now().action.words).toBe(t("somethingWentWrong"));
    expect(report).toHaveBeenCalledTimes(1);
    expect(report.mock.calls[0][1]).toBe("(app)/rides");
  });

  test.each([
    ["answer", () => ok(named("after the action"))],
    ["refusal", () => refused(403, "not_allowed", "That carpool is full.")],
  ])("one for the community just left lands nowhere: its %s", async (_name, reply) => {
    const app = await loaded();
    const answer = deferred();
    write = () => answer.promise;
    const outcome = await begin(app);
    await act(async () => app.now().session.pickCommunity("south"));
    await waitFor(() => expect(app.title()).toBe("south"));
    await act(async () => answer.resolve(reply()));
    expect(await outcome()).toBe(false);
    expect(app.title()).toBe("south");
    expect(app.now().action.words).toBeNull();
    expect(reads()).toEqual(["north", "south"]);
  });

  test.each([
    ["answer", () => ok(named("after the action"))],
    ["refusal", () => refused(403, "not_allowed", "That carpool is full.")],
  ])("one still out at sign-out shows nothing from its %s", async (_name, reply) => {
    const app = await loaded();
    const answer = deferred();
    write = () => answer.promise;
    const outcome = await begin(app);
    await act(async () => app.now().session.signOut());
    expect(app.now().session.status).toBe("signedOut");
    await act(async () => answer.resolve(reply()));
    expect(await outcome()).toBe(false);
    expect(app.now().home.overview).toBeNull();
    expect(app.now().action).toMatchObject({ busy: false, words: null });
    expect(writes()).toHaveLength(1);
    expect(reads()).toHaveLength(1);
  });

  test("two screens can't both have one out, and both look busy", async () => {
    const app = await forms("one", "two");
    const answer = deferred();
    write = () => answer.promise;
    let first!: Promise<boolean>;
    await act(async () => void (first = app.form("one").run("ask", BODY, send)));
    expect(app.form("one").busy).toBe(true);
    expect(app.form("two").busy).toBe(true);
    expect(await app.tap("two", "something else")).toBe(false);
    await act(async () => answer.resolve(ok(named("after the action"))));
    expect(await first).toBe(true);
    expect(app.form("two").busy).toBe(false);
    expect(writes()).toHaveLength(1);
    expect(await app.tap("two")).toBe(true);
  });

  test("one still out for another community doesn't hold this one up, or end this one's turn", async () => {
    const app = await loaded();
    const [north, south] = [deferred(), deferred()];
    write = () => north.promise;
    const first = await begin(app);
    await act(async () => app.now().session.pickCommunity("south"));
    expect(app.now().action.busy).toBe(false);
    write = () => south.promise;
    const second = await begin(app);
    await act(async () => north.resolve(ok(named("north's"))));
    await first();
    expect(app.now().action.busy).toBe(true);
    await act(async () => south.resolve(ok(named("south's"))));
    expect(await second()).toBe(true);
    expect(app.title()).toBe("south's");
  });

  test("a body that can't be turned into JSON fails without leaving the button held", async () => {
    const app = await loaded();
    const loop: { self?: unknown } = {};
    loop.self = loop;
    expect(await act1(app, "status:r1", loop)).toBe(false);
    expect(app.now().action).toMatchObject({ busy: false, words: t("somethingWentWrong") });
    expect(writes()).toHaveLength(0);
    expect(await act1(app)).toBe(true);
  });

  test("a write names the community it was tapped in, whatever is picked by the time it's sent", async () => {
    const app = await loaded();
    await act(async () => {
      void app.now().action.run("status:r1", BODY, async (key, communityId) => {
        app.now().session.pickCommunity("south");
        return send(key, communityId);
      });
    });
    await waitFor(() => expect(writes()).toHaveLength(1));
    expect(writes()[0].community).toBe("north");
  });

  test("words from one community aren't shown in the next", async () => {
    const app = await loaded();
    write = () => refused(403, "not_allowed", "That carpool is full.");
    await act1(app);
    await act(async () => app.now().session.pickCommunity("south"));
    expect(app.now().action.words).toBeNull();
  });

  test("one tapped just before a switch still goes to the community it was for", async () => {
    const app = await loaded();
    await act(async () => {
      void app.now().action.run("status:r1", BODY, send);
      app.now().session.pickCommunity("south");
    });
    await waitFor(() => expect(writes()).toHaveLength(1));
    expect(writes()[0].community).toBe("north");
  });
});

describe("the Idempotency-Key", () => {
  const keys = () => writes().map((one) => one.key);

  test("has the server's shape, and each new action gets its own", async () => {
    const app = await loaded();
    await act1(app);
    await act1(app);
    expect(keys()[0]).toMatch(/^[A-Za-z0-9_-]{16,64}$/);
    expect(keys()[1]).toMatch(/^[A-Za-z0-9_-]{16,64}$/);
    expect(keys()[1]).not.toBe(keys()[0]);
  });

  test("is the same when the same action is tried again after a failure, until it works", async () => {
    const app = await loaded();
    write = noNetwork;
    await act1(app);
    write = () => refused(503, "unavailable", "Still working.");
    await act1(app);
    write = () => ok(named("after the action"));
    await act1(app);
    await act1(app);
    const [first, second, third, fourth] = keys();
    expect([second, third]).toEqual([first, first]);
    expect(fourth).not.toBe(first);
  });

  test("changes with the body and with the action, and another action in between doesn't lose it", async () => {
    const app = await loaded();
    write = noNetwork;
    await act1(app, "offer:q1", { seatsOffered: 1 });
    await act1(app, "offer:q2", { seatsOffered: 1 });
    await act1(app, "offer:q1", { seatsOffered: 1 });
    await act1(app, "offer:q1", { seatsOffered: 2 });
    const [one, other, again, changed] = keys();
    expect(other).not.toBe(one);
    expect(again).toBe(one);
    expect(changed).not.toBe(one);
  });

  test("is new once any other action has worked, because its answer showed what is true", async () => {
    const app = await loaded();
    write = noNetwork;
    await act1(app, "join:r1");
    write = () => ok(named("after the action"));
    await act1(app, "leave:w1", undefined);
    await act1(app, "join:r1");
    expect(keys()[2]).not.toBe(keys()[0]);
  });

  test("is kept when the action in between failed, or worked in another community", async () => {
    const app = await loaded();
    write = noNetwork;
    await act1(app, "join:r1");
    await act1(app, "leave:w1");
    write = () => ok(named("after the action"));
    await act(async () => app.now().session.pickCommunity("south"));
    await act1(app, "join:r9");
    await act(async () => app.now().session.pickCommunity("north"));
    await act1(app, "join:r1");
    expect(keys()[3]).toBe(keys()[0]);
  });

  test("is the same from a form closed after a failure and opened again", async () => {
    const app = await forms("form");
    write = noNetwork;
    await app.tap("form");
    await app.show();
    await app.show("form again");
    write = () => ok(named("after the action"));
    expect(await app.tap("form again")).toBe(true);
    expect(keys()[1]).toBe(keys()[0]);
  });

  test("is forgotten at sign-out, and so is an action still out", async () => {
    const app = await forms("form");
    write = noNetwork;
    await app.tap("form");
    const answer = deferred();
    write = () => answer.promise;
    let old!: Promise<boolean>;
    await act(async () => void (old = app.form("form").run("other", BODY, send)));
    await act(async () => app.session().signOut());
    await act(async () => app.session().signIn("token-2"));
    expect(app.form("form").busy).toBe(false);
    // The new account's action fails. The old account's then works, and that changes nothing for the new one.
    write = noNetwork;
    await app.tap("form");
    await act(async () => answer.resolve(ok(named("the old account's"))));
    expect(await old).toBe(false);
    await app.tap("form");
    const [first, , second, third] = keys();
    expect(second).not.toBe(first);
    expect(third).toBe(second);
  });

  test("is still the same after a lock cut the first try off", async () => {
    mockStore.set("bandwagon.faceIdLock", "on");
    const app = await open("locked");
    await act(async () => void (await app.now().session.unlock()));
    await waitFor(() => expect(app.now().home.state).toBe("ready"));
    const answer = deferred();
    write = () => answer.promise.then(noNetwork);
    const outcome = await begin(app);
    await away(60_000);
    await act(async () => answer.resolve(ok(named("lost"))));
    await outcome();
    await act(async () => void (await app.now().session.unlock()));
    write = () => ok(named("after the action"));
    await act1(app);
    expect(keys()[1]).toBe(keys()[0]);
  });
});

describe("how long a write waits", () => {
  test("30 seconds, while a read still waits 10", async () => {
    const app = await loaded();
    const timers = jest.spyOn(global, "setTimeout");
    await act1(app);
    expect(timers.mock.calls.map((call) => call[1])).toContain(30_000);
    timers.mockClear();
    await act(async () => app.now().home.refresh());
    expect(timers.mock.calls.map((call) => call[1])).toContain(10_000);
    expect(timers.mock.calls.map((call) => call[1])).not.toContain(30_000);
  });
});

describe("the words for a ride", () => {
  const AT = "2027-03-05T18:30:00.000Z";

  test("the day and the time are in the phone's own language and time zone", () => {
    const at = new Date(AT);
    expect(rideTime(AT)).toBe(at.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" }));
    expect(rideDay(AT)).toBe(at.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" }));
    expect(rideDayAndTime(AT)).toBe(
      at.toLocaleString(undefined, { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }),
    );
  });

  test("each direction and status has its own words", () => {
    expect((["to_event", "from_event", "round_trip", "other"] as const).map(directionLabel)).toEqual([
      "To the Event",
      "Home From the Event",
      "Round Trip",
      "Another Trip",
    ]);
    expect(
      (["confirmed", "driver_en_route", "arrived", "picked_up", "completed", "cancelled", "no_show"] as const).map(statusLabel),
    ).toEqual(["Confirmed", "On the Way", "Arrived", "Picked Up", "Completed", "Cancelled", "No-Show"]);
    expect((["draft", "pending_approval", "open", "matched"] as const).map(statusLabel)).toEqual([
      "Draft",
      "Waiting for Approval",
      "Looking for a Driver",
      "Matched",
    ]);
  });
});
