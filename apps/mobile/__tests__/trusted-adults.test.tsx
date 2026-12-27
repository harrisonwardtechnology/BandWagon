// Trusted adults: who may act for a child, so every word and every send is checked.
import { act, fireEvent, renderRouter, screen, waitFor, within } from "expo-router/testing-library";
import { router } from "expo-router";
import { Alert, AppState, type AlertButton } from "react-native";

import type { TrustedAdultsResponse } from "../src/api/types";
import { dateAndTime, mayDoLabel, trustedStatusLabel } from "../src/rides/format";
import { t } from "../src/strings";
import { overview } from "../test-support/rides";
import { nodes, type Node } from "../test-support/tree";
import openapi from "./fixtures/openapi.json";

const mockStore = new Map<string, string>();
jest.mock("expo-secure-store", () => ({
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: 6,
  getItemAsync: jest.fn(async (key: string) => mockStore.get(key) ?? null),
  setItemAsync: jest.fn(async (key: string, value: string) => void mockStore.set(key, value)),
  deleteItemAsync: jest.fn(async (key: string) => void mockStore.delete(key)),
}));
jest.mock("../src/session/freshInstall", () => ({ clearIfFreshInstall: async () => {} }));
jest.mock("../src/config", () => ({ apiBaseUrl: () => "https://bandwagon.club" }));
jest.mock("react-native-passkeys", () => ({}));
jest.mock("expo-local-authentication", () => ({ authenticateAsync: jest.fn(async () => ({ success: true })) }));
jest.mock("@expo/app-integrity", () => ({ isSupported: true }));
jest.mock("expo-status-bar", () => ({ StatusBar: () => null }));
jest.mock("@react-native-community/datetimepicker", () => {
  const { View } = jest.requireActual("react-native");
  return { __esModule: true, default: (props: object) => <View testID="ends-picker" {...props} /> };
});
/** Drawn above every screen, so a test can change the community with a screen still in front. */
let mockPick: (id: string) => void;
jest.mock("../src/components/PasskeyOffer", () => {
  const { useSession } = jest.requireActual("../src/session/SessionProvider");
  return {
    PasskeyOffer: () => {
      mockPick = useSession().pickCommunity;
      return null;
    },
  };
});

const EMAIL = "gran@example.test";
const HINT = "g***@example.test";
const DAY = 86_400_000;
const later = (days: number) => new Date(Date.now() + days * DAY).toISOString();
const ENDS = later(400);
const EXPIRES = later(7);

type Lists = TrustedAdultsResponse;
type Adult = Lists["trustedAdults"][number];

const adult = (id: string, name: string, more: Partial<Adult> = {}): Adult => ({
  id,
  name,
  relationshipLabel: null,
  status: "active",
  mayDo: ["request_rides"],
  allChildren: true,
  childNames: ["Test Child", "Other Child"],
  endsAt: null,
  ...more,
});
const GRAN = adult("a1", "Gran Sample", {
  relationshipLabel: "Grandma",
  mayDo: ["request_rides", "approve_rides", "view_ride_details", "receive_notifications"],
});
const NANNY = adult("a2", "Nan Sample", { status: "paused", allChildren: false, childNames: ["Test Child"], endsAt: ENDS });
const invitation = (id: string, contactHint: string | null, sentAt = later(-1)) => ({
  id,
  contactHint,
  relationshipLabel: null,
  sentAt,
  expiresAt: EXPIRES,
});
const FAMILY = { id: "g1", householdName: "The Testers", status: "active" as const, mayDo: ["view_ride_details" as const], endsAt: null };

const person = (id: string, displayName: string, more = {}) => ({
  id,
  displayName,
  isSelf: false,
  actingFor: false,
  mayDo: [],
  ...more,
});
const PEOPLE = [
  person("me", "Test Parent", { isSelf: true }),
  person("k1", "Test Child"),
  person("k2", "Other Child"),
  person("h1", "Helped Child", { actingFor: true, mayDo: ["request_rides"] }),
];

type Sent = { path: string; method: string; body: unknown; key?: string; community?: string };
type Reply = { status: number; body: unknown; retryAfter?: string };
let sent: Sent[] = [];
let lists: Lists;
let listReads = 0;
let dashboardReads = 0;
let offline = false;
let write: (call: Sent) => Reply | Promise<Reply>;
let listeners: Set<(state: string) => void>;

const ok = (body: unknown): Reply => ({ status: 200, body });
const problem = (status: number, code: string, message: string, retryAfter?: string): Reply => ({
  status,
  body: { error: { code, message } },
  retryAfter,
});
const invited = (emailSent: boolean) => () => {
  // The newest is listed first, as the server does.
  lists = { ...lists, invitations: [invitation("new", HINT, later(0)), ...lists.invitations] };
  return ok({ ...lists, emailSent, invitationId: "new" });
};
const community = (id: string, displayName: string) => ({
  id,
  slug: id,
  displayName,
  primaryHostname: null,
  branding: { communityName: null, tagline: "", welcomeText: null, logoUrl: null, accentColor: "#5b1a8a" },
});
let communities = [community("north", "North Band"), community("south", "South Team")];
const faceId = () => jest.requireMock("expo-local-authentication").authenticateAsync as jest.Mock;

beforeEach(() => {
  jest.restoreAllMocks();
  mockStore.clear();
  mockStore.set("bandwagon.sessionToken", "token-1");
  sent = [];
  listReads = 0;
  dashboardReads = 0;
  offline = false;
  communities = [community("north", "North Band"), community("south", "South Team")];
  lists = { canManage: true, trustedAdults: [GRAN, NANNY], invitations: [invitation("i1", "o***@example.test")], familiesHelped: [FAMILY] };
  write = () => ok(lists);
  listeners = new Set();
  jest.spyOn(AppState, "addEventListener").mockImplementation(((_type: string, listener: (state: string) => void) => {
    listeners.add(listener);
    return { remove: () => listeners.delete(listener) };
  }) as never);
  faceId().mockReset().mockResolvedValue({ success: true });
  global.fetch = jest.fn(async (url: string, init: { method: string; headers: Record<string, string>; body?: string }) => {
    const path = url.replace("https://bandwagon.club", "");
    let reply: Reply;
    if (path === "/api/v1/session") {
      reply = ok({ person: { id: "me", displayName: "Test Parent", type: "adult" }, householdId: null, communities });
    } else if (path === "/api/v1/dashboard") {
      dashboardReads += 1;
      reply = ok({ dashboard: overview({ people: PEOPLE }) });
    } else if (path === "/api/v1/trusted-adults" && init.method === "GET") {
      listReads += 1;
      if (offline) throw new TypeError("Network request failed");
      reply = ok(lists);
    } else {
      const call = {
        path,
        method: init.method,
        body: init.body && JSON.parse(init.body),
        key: init.headers["idempotency-key"],
        community: init.headers["x-bandwagon-organization"],
      };
      sent.push(call);
      reply = await write(call);
    }
    return {
      ok: reply.status < 400,
      status: reply.status,
      headers: { get: () => reply.retryAfter ?? null },
      text: async () => JSON.stringify(reply.body),
    };
  }) as unknown as typeof fetch;
});

const go = (path: string) => act(async () => router.navigate(path as never));
const list = () => within(screen.getByTestId("trusted-scroll"));
const form = () => within(screen.getByTestId("invite-scroll"));
const pressList = (name: string) => fireEvent.press(list().getByRole("button", { name }));
const pressForm = (name: string) => fireEvent.press(form().getByRole("button", { name }));
const toggle = (name: string) => fireEvent.press(form().getByRole("switch", { name }));
const named = (key: Parameters<typeof t>[0], name: string) => t(key).replace("{name}", name);
const sendButton = () => form().getByRole("button", { name: t("sendInvitation") });
const emailField = () => form().getByLabelText(t("theirEmail"));

async function openList() {
  const app = await renderRouter("./src/app");
  await screen.findByTestId(communities.length ? "home-scroll" : "state-empty-scroll");
  await go("/account");
  await fireEvent.press(await screen.findByRole("button", { name: t("trustedAdults") }));
  await screen.findByTestId("trusted-scroll");
  return app;
}

async function openForm() {
  const app = await openList();
  await fireEvent.press(await screen.findByRole("button", { name: t("inviteTrustedAdult") }));
  await screen.findByTestId("invite-scroll");
  return app;
}

/** Enough of the form to send it. */
async function fill(email = EMAIL) {
  await fireEvent.changeText(emailField(), email);
  await toggle(t("mayRequestRides"));
  await pressForm(t("allChildrenChoice"));
}

const alerts = () => jest.spyOn(Alert, "alert").mockImplementation(() => {});
const asked = (alert: jest.SpyInstance) => alert.mock.calls.at(-1)! as [string, string | undefined, AlertButton[]];
async function confirm(alert: jest.SpyInstance) {
  const buttons = asked(alert)[2];
  expect(buttons.map((b) => b.style)).toEqual(["cancel", "destructive"]);
  await act(async () => buttons[1].onPress!());
}

async function lockAndUnlock(whileLocked?: () => void) {
  const to = [...listeners];
  const appState = (state: string) => act(async () => to.forEach((listener) => listener(state)));
  let clock = Date.now();
  jest.spyOn(Date, "now").mockImplementation(() => clock);
  faceId().mockResolvedValueOnce({ success: false });
  await appState("background");
  clock += 60_000;
  await appState("active");
  await screen.findByRole("header", { name: t("locked") });
  whileLocked?.();
  await fireEvent.press(within(screen.getByTestId("lock-screen")).getByRole("button", { name: t("tryAgain") }));
  await waitFor(() => expect(screen.queryByRole("header", { name: t("locked") })).toBeNull());
}

function held() {
  let answer!: (reply: Reply) => void;
  write = () => new Promise<Reply>((resolve) => (answer = resolve));
  return (reply: Reply) => act(async () => answer(reply));
}

// ---- Words ----

type Item = { items: { properties: { mayDo?: { items: { enum: string[] } }; status?: { enum: string[] } } } };
const answer = openapi.paths["/api/v1/trusted-adults"].get.responses["200"].content["application/json"].schema.properties;
const rows = [answer.trustedAdults, answer.familiesHelped] as unknown as Item[];

test("every permission and every status the server can send has words", () => {
  const scopes = rows.flatMap((row) => row.items.properties.mayDo!.items.enum);
  const statuses = rows.flatMap((row) => row.items.properties.status!.enum);
  expect(scopes.length).toBeGreaterThan(0);
  expect(statuses.length).toBeGreaterThan(0);
  for (const scope of scopes) expect(mayDoLabel(scope as never)).not.toBe(t("notListed"));
  for (const status of statuses) expect(trustedStatusLabel(status as never)).not.toBe(t("notListed"));
  expect([...new Set(scopes)].map((scope) => mayDoLabel(scope as never))).toEqual([
    "Ask for Rides",
    "Approve Rides",
    "See Ride Details",
    "Get Ride Alerts",
  ]);
});

// ---- The List ----

test("each adult shows their children, what they may do and when it ends", async () => {
  await openList();
  expect(await list().findByRole("header", { name: "Gran Sample" })).toBeTruthy();
  expect(list().getByText("Grandma")).toBeTruthy();
  expect(list().getByText(t("allChildrenChoice"))).toBeTruthy();
  expect(list().getByText("Children: Test Child")).toBeTruthy();
  expect(list().getByText("May: Ask for Rides, Approve Rides, See Ride Details, Get Ride Alerts")).toBeTruthy();
  expect(list().getByText(t("trustedPaused"))).toBeTruthy();
  expect(list().getByText(`Access Ends ${dateAndTime(ENDS)}`)).toBeTruthy();
  expect(list().getByRole("header", { name: "o***@example.test" })).toBeTruthy();
  expect(list().getByText(`Invitation Ends ${dateAndTime(EXPIRES)}`)).toBeTruthy();
  expect(list().getByRole("header", { name: "The Testers" })).toBeTruthy();
  expect(list().getByText("May: See Ride Details")).toBeTruthy();
  // Gran's access and the family's have no end.
  expect(list().getAllByText(t("noEndDate"))).toHaveLength(2);
});

test("someone who manages no household sees only the families they help", async () => {
  lists = { canManage: false, trustedAdults: [], invitations: [], familiesHelped: [FAMILY] };
  await openList();
  expect(await list().findByText(t("managerOnly"))).toBeTruthy();
  expect(list().getByRole("header", { name: "The Testers" })).toBeTruthy();
  expect(list().queryByRole("button", { name: t("inviteTrustedAdult") })).toBeNull();
  expect(list().queryByRole("header", { name: t("trustedAdults") })).toBeNull();
});

test("Pause and Resume send at once, and the rides are read again", async () => {
  const alert = alerts();
  await openList();
  await list().findByRole("header", { name: "Gran Sample" });
  const reads = dashboardReads;
  write = () => ok((lists = { ...lists, trustedAdults: [{ ...GRAN, status: "paused" }, NANNY] }));
  await pressList(named("pauseNamed", "Gran Sample"));
  await waitFor(() => expect(list().getByRole("button", { name: named("resumeNamed", "Gran Sample") })).toBeTruthy());
  await waitFor(() => expect(dashboardReads).toBe(reads + 1));
  write = () => ok((lists = { ...lists, trustedAdults: [GRAN, NANNY] }));
  await pressList(named("resumeNamed", "Gran Sample"));
  await waitFor(() => expect(list().getByRole("button", { name: named("pauseNamed", "Gran Sample") })).toBeTruthy());
  await waitFor(() => expect(dashboardReads).toBe(reads + 2));
  expect(sent.map(({ path, body, community }) => [path, body, community])).toEqual([
    ["/api/v1/trusted-adults/a1/status", { status: "paused" }, "north"],
    ["/api/v1/trusted-adults/a1/status", { status: "active" }, "north"],
  ]);
  expect(sent[0].key).toBeTruthy();
  expect(alert).not.toHaveBeenCalled();
});

test.each([
  ["expired", false, false],
  ["not_started", true, false],
] as const)("an adult who is %s offers Pause (%s) and Resume (%s)", async (status, pause, resume) => {
  lists = { ...lists, trustedAdults: [adult("a1", "Gran Sample", { status })] };
  await openList();
  await list().findByRole("header", { name: "Gran Sample" });
  expect(Boolean(list().queryByRole("button", { name: named("pauseNamed", "Gran Sample") }))).toBe(pause);
  expect(Boolean(list().queryByRole("button", { name: named("resumeNamed", "Gran Sample") }))).toBe(resume);
  expect(list().getByRole("button", { name: named("removeNamed", "Gran Sample") })).toBeTruthy();
});

test.each([
  [
    "removeNamed",
    "Gran Sample",
    "Remove Gran Sample?",
    "This cannot be undone. They stop being able to act for your children at once.",
    "POST",
    "/api/v1/trusted-adults/a1/status",
    { status: "revoked" },
  ],
  ["cancelInvitationFor", "o***@example.test", "Cancel the Invitation to o***@example.test?", undefined, "DELETE", "/api/v1/trusted-adults/invitations/i1", undefined],
  [
    "stopHelpingNamed",
    "The Testers",
    "Stop Helping The Testers?",
    "You stop being able to act for their children at once.",
    "POST",
    "/api/v1/trusted-adults/g1/leave",
    undefined,
  ],
] as const)("%s asks first", async (key, name, title, message, method, path, body) => {
  const alert = alerts();
  await openList();
  await list().findByRole("header", { name: "Gran Sample" });
  const reads = dashboardReads;
  await pressList(named(key, name));
  expect(asked(alert).slice(0, 2)).toEqual([title, message]);
  expect(sent).toHaveLength(0);
  write = () => ok((lists = { canManage: true, trustedAdults: [], invitations: [], familiesHelped: [] }));
  await confirm(alert);
  await waitFor(() => expect(list().queryByRole("header", { name })).toBeNull());
  expect(sent).toMatchObject([{ method, path }]);
  expect(sent[0].body).toEqual(body);
  await waitFor(() => expect(dashboardReads).toBe(reads + 1));
});

test("Remove left up through a lock does nothing", async () => {
  const alert = alerts();
  mockStore.set("bandwagon.faceIdLock", "on");
  await openList();
  await list().findByRole("header", { name: "Gran Sample" });
  await pressList(named("removeNamed", "Gran Sample"));
  await lockAndUnlock();
  await confirm(alert);
  expect(sent).toHaveLength(0);
});

test("a change that fails says why and shows what is true now", async () => {
  await openList();
  await list().findByRole("header", { name: "Gran Sample" });
  write = () => {
    lists = { ...lists, trustedAdults: [NANNY] };
    return problem(404, "not_found", "That Is Not Here.");
  };
  await pressList(named("pauseNamed", "Gran Sample"));
  expect(await list().findByText("That Is Not Here.")).toBeTruthy();
  await waitFor(() => expect(list().queryByRole("header", { name: "Gran Sample" })).toBeNull());
});

test("two taps send one change", async () => {
  await openList();
  await list().findByRole("header", { name: "Gran Sample" });
  const finish = held();
  await pressList(named("pauseNamed", "Gran Sample"));
  await pressList(named("pauseNamed", "Gran Sample"));
  expect(list().getByRole("button", { name: named("resumeNamed", "Nan Sample") }).props.accessibilityState.disabled).toBe(true);
  await finish(ok(lists));
  expect(sent).toHaveLength(1);
});

test("an answer after a change of community is never shown", async () => {
  await openList();
  await list().findByRole("header", { name: "Gran Sample" });
  const finish = held();
  await pressList(named("pauseNamed", "Gran Sample"));
  await act(async () => mockPick("south"));
  await finish(ok({ ...lists, trustedAdults: [adult("x", "Stale Sample")] }));
  expect(screen.queryByText("Stale Sample")).toBeNull();
});

test("the list is read again after a lock", async () => {
  mockStore.set("bandwagon.faceIdLock", "on");
  await openList();
  await list().findByRole("header", { name: "Gran Sample" });
  const reads = listReads;
  await lockAndUnlock(() => (lists = { ...lists, trustedAdults: [NANNY] }));
  await waitFor(() => expect(listReads).toBeGreaterThan(reads));
  expect(await list().findByRole("header", { name: "Nan Sample" })).toBeTruthy();
  expect(list().queryByRole("header", { name: "Gran Sample" })).toBeNull();
});

test("offline offers Try Again", async () => {
  offline = true;
  await openList();
  expect(await list().findByRole("header", { name: t("youAreOffline") })).toBeTruthy();
  offline = false;
  await pressList(t("tryAgain"));
  expect(await list().findByRole("header", { name: "Gran Sample" })).toBeTruthy();
});

test("with no community nothing is asked for", async () => {
  communities = [];
  await openList();
  expect(await list().findByRole("header", { name: t("noCommunities") })).toBeTruthy();
  expect(listReads).toBe(0);
});

test("with no community, Check Again finds one joined since", async () => {
  communities = [];
  await openList();
  communities = [community("north", "North Band")];
  await pressList("Check Again");
  expect(await list().findByRole("header", { name: "Gran Sample" })).toBeTruthy();
  expect(list().queryByRole("header", { name: t("noCommunities") })).toBeNull();
});

// ---- The Invite Form ----

test("the form says how they accept, and offers only the person's own children", async () => {
  await openForm();
  expect(form().getByText(t("inviteHow"))).toBeTruthy();
  await pressForm(t("chosenChildrenChoice"));
  expect(form().getByRole("switch", { name: "Test Child" }).props.accessibilityState.checked).toBe(false);
  expect(form().getByRole("switch", { name: "Other Child" }).props.accessibilityState.checked).toBe(false);
  expect(form().queryByRole("switch", { name: "Helped Child" })).toBeNull();
  expect(form().queryByRole("switch", { name: "Test Parent" })).toBeNull();
});

test("nothing is chosen for the person, and it says what is still needed", async () => {
  await openForm();
  for (const name of ["mayRequestRides", "mayApproveRides", "mayViewRideDetails", "mayReceiveAlerts"] as const) {
    expect(form().getByRole("switch", { name: t(name) }).props.accessibilityState.checked).toBe(false);
  }
  const needs = (key: Parameters<typeof t>[0]) => {
    expect(form().getByText(t(key))).toBeTruthy();
    expect(sendButton().props.accessibilityState.disabled).toBe(true);
  };
  needs("needEmail");
  await fireEvent.changeText(emailField(), EMAIL);
  needs("needPermission");
  await toggle(t("mayApproveRides"));
  needs("needChildScope");
  await pressForm(t("chosenChildrenChoice"));
  needs("needChild");
  await toggle("Test Child");
  expect(sendButton().props.accessibilityState.disabled).toBe(false);
});

test("an invitation for chosen children sends only what was filled in", async () => {
  const log = [jest.spyOn(console, "log"), jest.spyOn(console, "warn"), jest.spyOn(console, "error")];
  const app = await openForm();
  write = invited(true);
  const reads = dashboardReads;
  await fireEvent.changeText(emailField(), `  ${EMAIL}  `);
  await toggle(t("mayRequestRides"));
  await toggle(t("mayViewRideDetails"));
  await pressForm(t("chosenChildrenChoice"));
  await toggle("Other Child");
  await pressForm(t("sendInvitation"));
  expect(await form().findByRole("header", { name: t("invitationSent") })).toBeTruthy();
  expect(sent).toMatchObject([{ method: "POST", path: "/api/v1/trusted-adults", community: "north" }]);
  expect(sent[0].body).toEqual({
    contactType: "email",
    contact: EMAIL,
    scopes: { requestRides: true, viewRideDetails: true },
    childScope: "selected",
    childIds: ["k2"],
  });
  // Only the server's hint is left on screen.
  expect(form().getByText(`We Emailed a Link to ${HINT}`)).toBeTruthy();
  expect(screen.queryByDisplayValue(new RegExp(EMAIL), { includeHiddenElements: true })).toBeNull();
  expect(screen.queryByText(new RegExp(EMAIL), { includeHiddenElements: true })).toBeNull();
  await waitFor(() => expect(dashboardReads).toBe(reads + 1));
  await pressForm(t("done"));
  expect(app.getPathname()).toBe("/account/trusted-adults");
  expect(await list().findByRole("header", { name: HINT })).toBeTruthy();
  for (const spy of log) expect(spy).not.toHaveBeenCalled();
});

test("an invitation for all children carries a relationship and an end, and no child IDs", async () => {
  await openForm();
  write = invited(true);
  await fill();
  await fireEvent.changeText(form().getByLabelText(t("relationshipOptional")), " Grandma ");
  await pressForm(t("addEndDate"));
  const at = new Date(Date.now() + 60 * DAY);
  at.setSeconds(0, 0);
  await fireEvent(form().getByTestId("ends-picker"), "valueChange", {}, at);
  expect(form().getByText(dateAndTime(at.toISOString()))).toBeTruthy();
  await pressForm(t("sendInvitation"));
  await form().findByRole("header", { name: t("invitationSent") });
  expect(sent[0].body).toEqual({
    contactType: "email",
    contact: EMAIL,
    relationshipLabel: "Grandma",
    scopes: { requestRides: true },
    childScope: "all",
    endsAt: at.toISOString(),
  });
});

test("an end that has passed is never sent", async () => {
  await openForm();
  await fill();
  await pressForm(t("addEndDate"));
  await fireEvent(form().getByTestId("ends-picker"), "valueChange", {}, new Date());
  await pressForm(t("sendInvitation"));
  expect(await form().findByText(t("endDatePassed"))).toBeTruthy();
  expect(sent).toHaveLength(0);
});

test("an email that could not be sent is never called sent, and can be cancelled there", async () => {
  const alert = alerts();
  await openForm();
  write = invited(false);
  await fill();
  await pressForm(t("sendInvitation"));
  expect(await form().findByText("The Email Could Not Be Sent")).toBeTruthy();
  expect(form().getByText("Cancel This Invitation and Try Again, or Share a Link From the Website")).toBeTruthy();
  expect(form().getByRole("header", { name: HINT })).toBeTruthy();
  expect(screen.queryByText(/Invitation Sent|We Emailed/, { includeHiddenElements: true })).toBeNull();
  await pressForm(named("cancelInvitationFor", HINT));
  expect(asked(alert)[0]).toBe(`Cancel the Invitation to ${HINT}?`);
  expect(sent).toHaveLength(1);
  write = () => ok((lists = { ...lists, invitations: [] }));
  await confirm(alert);
  expect(await form().findByText(t("invitationCancelled"))).toBeTruthy();
  expect(sent[1]).toMatchObject({ method: "DELETE", path: "/api/v1/trusted-adults/invitations/new" });
  expect(emailField().props.value).toBe("");
});

test.each([
  [problem(400, "bad_request", "You cannot invite yourself"), "You cannot invite yourself"],
  [problem(429, "too_many_requests", "Slow down.", "1800"), "Too Many Tries. Try Again in 30 Minutes."],
])("a refused invitation says why", async (reply, words) => {
  await openForm();
  write = () => reply;
  await fill();
  await pressForm(t("sendInvitation"));
  expect(await form().findByText(words)).toBeTruthy();
  expect(emailField().props.value).toBe(EMAIL);
});

test("two taps send one invitation", async () => {
  await openForm();
  await fill();
  const finish = held();
  await pressForm(t("sendInvitation"));
  await pressForm(t("sendInvitation"));
  await finish(invited(true)());
  expect(sent).toHaveLength(1);
});

const emailGone = () => expect(screen.queryByDisplayValue(EMAIL, { includeHiddenElements: true })).toBeNull();

test("a typed address is gone when the form closes", async () => {
  await openForm();
  await fill();
  await act(async () => router.back());
  emailGone();
  await pressList(t("inviteTrustedAdult"));
  expect(emailField().props.value).toBe("");
});

test("a typed address is gone after a lock", async () => {
  mockStore.set("bandwagon.faceIdLock", "on");
  await openForm();
  await fill();
  await lockAndUnlock(emailGone);
  await screen.findByTestId("invite-scroll");
  emailGone();
  expect(emailField().props.value).toBe("");
});

test("a typed address is gone when the community changes", async () => {
  await openForm();
  await fill();
  await act(async () => mockPick("south"));
  emailGone();
  expect(emailField().props.value).toBe("");
});

test("an invitation made after a lock still shows on the list", async () => {
  mockStore.set("bandwagon.faceIdLock", "on");
  await openForm();
  await lockAndUnlock();
  write = invited(true);
  await screen.findByTestId("invite-scroll");
  await fill();
  await pressForm(t("sendInvitation"));
  await form().findByRole("header", { name: t("invitationSent") });
  await pressForm(t("done"));
  expect(await list().findByRole("header", { name: HINT })).toBeTruthy();
});


// ---- Lost Answers and Screens Left Early ----

test("trying again after a lost answer sends the same end and the same key", async () => {
  await openForm();
  await fill();
  await pressForm(t("addEndDate"));
  let giveUp!: (error: Error) => void;
  write = () => new Promise<Reply>((_, reject) => (giveUp = reject));
  await pressForm(t("sendInvitation"));
  const { endsAt } = sent[0].body as { endsAt: string };
  // The answer is given up on minutes later, and the form draws again.
  jest.setSystemTime(Date.now() + 5 * 60_000);
  await act(async () => giveUp(new TypeError("Network request failed")));
  await form().findByText(t("youAreOffline"));
  write = invited(true);
  // The date on screen hasn't moved either.
  expect(form().getByText(dateAndTime(endsAt))).toBeTruthy();
  await pressForm(t("sendInvitation"));
  await form().findByRole("header", { name: t("invitationSent") });
  expect(sent[1].body).toEqual(sent[0].body);
  expect(sent[1].key).toBe(sent[0].key);
});

test.each(["closed and opened again", "left open"])("a change still out when the list is %s is read once it lands", async (how) => {
  await openList();
  await list().findByRole("header", { name: "Gran Sample" });
  const finish = held();
  await pressList(named("pauseNamed", "Gran Sample"));
  if (how !== "left open") {
    await act(async () => router.back());
    await fireEvent.press(screen.getByRole("button", { name: t("trustedAdults") }));
    await list().findByRole("button", { name: named("pauseNamed", "Gran Sample") });
  }
  const reads = listReads;
  lists = { ...lists, trustedAdults: [{ ...GRAN, status: "paused" }, NANNY] };
  await finish(ok(lists));
  await waitFor(() => expect(list().getByRole("button", { name: named("resumeNamed", "Gran Sample") })).toBeTruthy());
  // The screen that sent it already has the answer.
  expect(listReads).toBe(how === "left open" ? reads : reads + 1);
});

/** What the iPhone is told about going back from the invite screen. */
function back() {
  const all = nodes(screen.container as unknown as Node);
  const holds = (node: Node) =>
    node.children.some(
      (child) => typeof child !== "string" && child.type === "RNSScreenStackHeaderConfig" && child.props.title === t("inviteTrustedAdult"),
    );
  const stackScreen = all.find((node) => node.type === "RNSScreen" && nodes(node).some(holds))!;
  const header = all.filter((node) => node.type === "RNSScreenStackHeaderConfig" && node.props.title === t("inviteTrustedAdult"))[0];
  const inner = nodes(stackScreen).filter((node) => node.type === "RNSScreen");
  return { button: !header.props.hideBackButton, swipe: inner.at(-1)!.props.gestureEnabled !== false };
}

test.each([
  ["works", () => invited(true)()],
  ["fails", () => problem(400, "bad_request", "No.")],
])("there is no going back while an invitation is being sent, until it %s", async (_how, reply) => {
  await openForm();
  await fill();
  expect(back()).toEqual({ button: true, swipe: true });
  const finish = held();
  await pressForm(t("sendInvitation"));
  expect(back()).toEqual({ button: false, swipe: false });
  await finish(reply());
  await waitFor(() => expect(back()).toEqual({ button: true, swipe: true }));
});

test("nothing on the form changes while it is being sent", async () => {
  await openForm();
  await fill();
  await pressForm(t("addEndDate"));
  const finish = held();
  await pressForm(t("sendInvitation"));
  const approve = () => form().getByRole("switch", { name: t("mayApproveRides") });
  expect(approve().props.accessibilityState).toEqual({ checked: false, disabled: true });
  await toggle(t("mayApproveRides"));
  expect(approve().props.accessibilityState.checked).toBe(false);
  await pressForm(t("chosenChildrenChoice"));
  expect(form().queryByRole("switch", { name: "Test Child" })).toBeNull();
  expect(emailField().props.editable).toBe(false);
  expect(form().getByLabelText(t("relationshipOptional")).props.editable).toBe(false);
  expect(form().getByTestId("ends-picker").props.disabled).toBe(true);
  await pressForm(t("removeEndDate"));
  expect(form().getByTestId("ends-picker")).toBeTruthy();
  await finish(invited(true)());
});

// ---- Which Invitation the Call Made ----

const OTHER = "z***@example.test";

/** This call's invitation, and another guardian's that was sent after it. */
const withAnother = (emailSent: boolean) => () => {
  lists = { ...lists, invitations: [invitation("theirs", OTHER, later(1)), invitation("mine", HINT, later(0))] };
  return ok({ ...lists, emailSent, invitationId: "mine" });
};

async function inviteWith(reply: () => Reply) {
  await openForm();
  write = reply;
  await fill();
  await pressForm(t("sendInvitation"));
  await form().findByRole("button", { name: t("done") });
}

const noAddress = () => expect(screen.getByTestId("invite-scroll")).not.toHaveTextContent(/\*\*\*@/);

test.each([true, false])("the invitation shown is the one this call made, not the newest (email sent: %s)", async (emailSent) => {
  await inviteWith(withAnother(emailSent));
  expect(form().getByRole("header", { name: HINT })).toBeTruthy();
  expect(screen.getByTestId("invite-scroll")).not.toHaveTextContent(new RegExp("z\\*\\*\\*"));
  expect(Boolean(form().queryByRole("button", { name: named("cancelInvitationFor", HINT) }))).toBe(!emailSent);
});

test("cancelling after a failed email sends the ID of this call's invitation", async () => {
  const alert = alerts();
  await inviteWith(withAnother(false));
  await pressForm(named("cancelInvitationFor", HINT));
  expect(asked(alert)[0]).toBe(`Cancel the Invitation to ${HINT}?`);
  write = () => ok(lists);
  await confirm(alert);
  expect(sent[1]).toMatchObject({ method: "DELETE", path: "/api/v1/trusted-adults/invitations/mine" });
});

test.each([
  ["an ID that is not listed", "gone", true],
  ["an ID that is not listed", "gone", false],
  ["no ID", null, true],
  ["no ID", null, false],
])("with %s (%s), no card and no address is shown (email sent: %s)", async (_name, invitationId, emailSent) => {
  await inviteWith(() => ok({ ...lists, invitations: [invitation("theirs", OTHER, later(1))], emailSent, invitationId }));
  if (emailSent) {
    expect(form().getByRole("header", { name: t("invitationSent") })).toBeTruthy();
    expect(form().getByText(t("sentNotShown"))).toBeTruthy();
  } else {
    expect(form().getByText(t("emailNotSent"))).toBeTruthy();
    expect(form().getByText(t("emailNotSentNotShown"))).toBeTruthy();
    expect(screen.queryByText(/Invitation Sent|We Emailed/, { includeHiddenElements: true })).toBeNull();
  }
  noAddress();
  expect(form().queryByRole("button", { name: /Cancel/ })).toBeNull();
});

test("an invitation whose address is hidden is still asked about in plain words", async () => {
  const alert = alerts();
  lists = { ...lists, invitations: [invitation("i1", null)] };
  await openList();
  await pressList(named("cancelInvitationFor", t("hiddenAddress")));
  expect(asked(alert)[0]).toBe("Cancel This Invitation?");
});
