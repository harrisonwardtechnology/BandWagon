// Carpools, the family's places in line, a seat that opened, and who the driver sees waiting.
import { render } from "@testing-library/react-native";
import { act, fireEvent, renderRouter, screen, within } from "expo-router/testing-library";
import { router } from "expo-router";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { Alert, type AlertButton } from "react-native";

import type { RideOverview } from "../src/api/types";
import { StandbyOffer } from "../src/components/rides/StandbyOffer";
import { rideDayAndTime, rideTime, waitlistEndLabel, waitlistStatusLabel } from "../src/rides/format";
import { refreshRides } from "../src/rides/store";
import { endSessionPass } from "../src/session/store";
import { t } from "../src/strings";
import { carpool, event, overview, place, ride, type Part } from "../test-support/rides";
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
jest.mock("@react-native-community/datetimepicker", () => ({ __esModule: true, default: () => null }));

const person = (id: string, displayName: string, more: Partial<Part<"people">> = {}): Part<"people"> => ({
  id,
  displayName,
  isSelf: false,
  actingFor: false,
  mayDo: [],
  ...more,
});
const PARENT = person("me", "Test Parent", { isSelf: true });
const CHILD = person("kid", "Test Child");
const HELPED = person("helped", "Helped Child", { actingFor: true, mayDo: ["request_rides"] });

const inDays = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString();
const LEAVES_AT = inDays(2);
const GAME = event("Away Game", inDays(3), { id: "game" });
const FULL = carpool("c1", { departureAt: LEAVES_AT, waitlistLength: 2 });

type Sent = { path: string; method: string; body: unknown; key?: string };
type Reply = { status: number; body: unknown };
let sent: Sent[] = [];
let reads = 0;
let now: RideOverview;
let write: (call: Sent) => Reply | Promise<Reply>;

const ok = (dashboard: RideOverview): Reply => ({ status: 200, body: { dashboard } });
const answer = (next: Partial<RideOverview>) => () => ok((now = { ...now, ...next }));
const refused = (code: string, message: string, next: Partial<RideOverview> = {}) => (): Reply => {
  now = { ...now, ...next };
  return { status: 400, body: { error: { code, message } } };
};

beforeEach(() => {
  jest.restoreAllMocks();
  mockStore.clear();
  mockStore.set("bandwagon.sessionToken", "token-1");
  sent = [];
  reads = 0;
  now = overview({ people: [PARENT], events: [GAME] });
  write = () => ok(now);
  global.fetch = jest.fn(async (url: string, init: { method: string; headers: Record<string, string>; body?: string }) => {
    const path = url.replace("https://bandwagon.club", "");
    let reply: Reply;
    if (path === "/api/v1/session") {
      const community = {
        id: "north",
        slug: "north",
        displayName: "North Band",
        primaryHostname: null,
        branding: { communityName: null, tagline: "", welcomeText: null, logoUrl: null, accentColor: "#5b1a8a" },
      };
      reply = { status: 200, body: { person: { id: "me", displayName: "Test Parent", type: "adult" }, householdId: null, communities: [community] } };
    } else if (path === "/api/v1/dashboard") {
      reads += 1;
      reply = ok(now);
    } else {
      const call = { path, method: init.method, body: init.body && JSON.parse(init.body), key: init.headers["idempotency-key"] };
      sent.push(call);
      reply = await write(call);
    }
    return { ok: reply.status < 400, status: reply.status, headers: { get: () => null }, text: async () => JSON.stringify(reply.body) };
  }) as unknown as typeof fetch;
});

const go = (path: string) => act(async () => router.navigate(path as never));
const list = () => within(screen.getByTestId("rides-scroll"));
const row = (id = "c1") => within(screen.getByTestId(`carpool-${id}`));
const entry = (id = "w1") => within(screen.getByTestId(`waitlist-${id}`));
const press = (within_: ReturnType<typeof within>, name: string) => fireEvent.press(within_.getByRole("button", { name }));
const askTo = t("askForRideTo").replace("{event}", "Away Game");
const joinTo = "Join the Waitlist for the Ride to Away Game";
const forChild = (key: "leaveWaitlistFor" | "takeSeatFor" | "noThanksFor") =>
  t(key).replace("{name}", "Test Child").replace("{ride}", "the Ride to Away Game");

async function rides() {
  const app = await renderRouter("./src/app");
  await screen.findByTestId("home-scroll");
  await go("/rides");
  await screen.findByRole("header", { name: t("upcomingEvents") });
  return app;
}

const alerts = () => jest.spyOn(Alert, "alert").mockImplementation(() => {});
async function choose(alert: jest.SpyInstance, name: string) {
  const buttons = alert.mock.calls.at(-1)![2] as AlertButton[];
  const one = buttons.find(({ text }) => text === name)!;
  await act(async () => one.onPress?.());
  return one.style;
}

describe("carpools", () => {
  test("aren't headed when there are none", async () => {
    await rides();
    expect(list().queryByRole("header", { name: t("carpoolsTitle") })).toBeNull();
    expect(list().queryByRole("header", { name: t("waitlistsTitle") })).toBeNull();
  });

  test("one with room shows its seats and asks for a ride to its event, with no waitlist button", async () => {
    now = overview({
      people: [PARENT],
      events: [GAME],
      carpools: [carpool("c1", { eventStartsAt: GAME.startsAt, departureAt: LEAVES_AT, remainingSeats: 2 })],
    });
    const app = await rides();
    expect(list().getByRole("header", { name: t("carpoolsTitle") })).toBeTruthy();
    expect(row().getByRole("header", { name: "Away Game" })).toBeTruthy();
    expect(row().getByText("2 Seats Left")).toBeTruthy();
    expect(row().getByText(rideDayAndTime(LEAVES_AT))).toBeTruthy();
    expect(row().getByText("Pickup Area: Test Town")).toBeTruthy();
    expect(row().queryByRole("button", { name: joinTo })).toBeNull();

    await press(row(), askTo);
    expect(app.getPathname()).toBe("/rides/ask");
    const events = await screen.findByTestId("choices-event");
    expect(within(events).getByRole("button", { name: /^Away Game, / })).toBeSelected();
  });

  const AGAIN = "That Event Is No Longer Listed. Choose Again.";
  const askForm = () => within(screen.getByTestId("ask-scroll"));
  const chosenEvents = () =>
    within(screen.getByTestId("choices-event"))
      .queryAllByRole("button", { selected: true })
      .map((one) => one.props.accessibilityLabel);

  test.each([
    ["its event isn't listed", []],
    ["two events share its title and start", [GAME, { ...GAME, id: "twin" }]],
    ["the event with its title starts at another time", [{ ...GAME, startsAt: inDays(4) }]],
  ])("no event is guessed when %s, and the form waits for a choice", async (_name, events) => {
    now = overview({ people: [PARENT], events, carpools: [carpool("c1", { eventStartsAt: GAME.startsAt, remainingSeats: 1 })] });
    const app = await rides();
    expect(row().getByText("1 Seat Left")).toBeTruthy();
    await press(row(), t("askForRide"));
    expect(app.getPathname()).toBe("/rides/ask");
    await screen.findByTestId("choices-event");
    expect(chosenEvents()).toEqual([]);
    expect(askForm().getByText(AGAIN)).toBeTruthy();
    const ask = () => askForm().getByRole("button", { name: t("askForRide") });
    expect(ask()).toBeDisabled();
    await fireEvent.press(ask());
    expect(sent).toHaveLength(0);
    // The person may still say it's for no event.
    await press(askForm(), t("anotherTripNoEvent"));
    expect(askForm().queryByText(AGAIN)).toBeNull();
    expect(ask()).toBeEnabled();
  });

  test("one with no event opens the form on Another Trip", async () => {
    now = overview({ people: [PARENT], events: [GAME], carpools: [carpool("c1", { eventTitle: null, remainingSeats: 1 })] });
    await rides();
    await press(row(), t("askForRide"));
    await screen.findByTestId("choices-event");
    expect(chosenEvents()).toEqual([t("anotherTripNoEvent")]);
    expect(askForm().queryByText(AGAIN)).toBeNull();
    expect(askForm().getByRole("button", { name: t("askForRide") })).toBeEnabled();
  });

  test("one whose event is under way is still matched to it", async () => {
    const started = { ...GAME, startsAt: inDays(-0.1) };
    now = overview({ people: [PARENT], events: [started], carpools: [carpool("c1", { eventStartsAt: started.startsAt, remainingSeats: 1 })] });
    await rides();
    await press(row(), askTo);
    await screen.findByTestId("choices-event");
    expect(chosenEvents()).toEqual([expect.stringMatching(/^Away Game, Started /)]);
  });

  test("the form takes no other word about the event from its address", async () => {
    now = overview({ people: [PARENT], events: [GAME] });
    await rides();
    await go("/rides/ask?event=sideways");
    await screen.findByTestId("choices-event");
    expect(chosenEvents()).toEqual([t("anotherTripNoEvent")]);
  });

  /** Opens the ask form from a carpool to or from the one listed game. */
  async function askFrom(direction: string, spoken: string) {
    now = overview({
      people: [PARENT],
      events: [GAME],
      carpools: [carpool("c1", { direction: direction as never, eventStartsAt: GAME.startsAt, remainingSeats: 1 })],
    });
    const app = await rides();
    await press(row(), spoken);
    expect(app.getPathname()).toBe("/rides/ask");
    const group = async (name: string) => within(await screen.findByTestId(`choices-${name}`));
    return { event: await group("event"), direction: await group("direction") };
  }

  test.each([
    ["from_event", "Ask for a Ride Home", "Ask for a Ride Home From Away Game", "directionFromEvent"],
    ["round_trip", "Ask for a Round Trip", "Ask for a Round Trip for Away Game", "directionRoundTrip"],
    ["other", "Ask for a Ride", "Ask for a Ride for Away Game", "directionOther"],
  ] as const)("a %s one asks the form for the same direction", async (direction, words, spoken, chosen) => {
    const form = await askFrom(direction, spoken);
    expect(form.event.getByRole("button", { name: /^Away Game, / })).toBeSelected();
    const name = chosen === "directionOther" ? t("anotherTripDirection") : t(chosen);
    expect(form.direction.getByRole("button", { name })).toBeSelected();
    await fireEvent.press(within(screen.getByTestId("ask-scroll")).getByRole("button", { name: t("askForRide") }));
    expect(sent).toMatchObject([{ path: "/api/v1/ride-requests", body: { eventId: "game", direction } }]);
    // The words on the button say the direction too.
    await go("/rides");
    expect(row().getByText(words)).toBeTruthy();
  });

  test("a direction the form doesn't know is left for the person to choose", async () => {
    const form = await askFrom("sideways", "Ask for a Ride for Away Game");
    for (const one of form.direction.getAllByRole("button")) expect(one).not.toBeSelected();
    const screenful = () => within(screen.getByTestId("ask-scroll"));
    expect(screenful().getByText(t("chooseDirection"))).toBeTruthy();
    expect(screenful().getByRole("button", { name: t("askForRide") })).toBeDisabled();
    await fireEvent.press(form.direction.getByRole("button", { name: t("directionFromEvent") }));
    expect(screenful().queryByText(t("chooseDirection"))).toBeNull();
    expect(screenful().getByRole("button", { name: t("askForRide") })).toBeEnabled();
  });

  test("the two ways for one game don't sound the same", async () => {
    now = overview({ people: [PARENT], carpools: [FULL, carpool("c2", { direction: "from_event" })] });
    await rides();
    expect(row("c1").getByRole("button", { name: joinTo })).toBeTruthy();
    expect(row("c2").getByRole("button", { name: "Join the Waitlist for the Ride Home From Away Game" })).toBeTruthy();
  });

  test("says when the family already rides in it, and keeps the way to join", async () => {
    now = overview({ people: [PARENT, CHILD], carpools: [FULL], rides: [ride("Away Game", LEAVES_AT, "confirmed", { id: "c1" })] });
    await rides();
    expect(row().getByText(t("familyAlreadyRides"))).toBeTruthy();
    expect(row().getByRole("button", { name: joinTo })).toBeTruthy();
  });

  test("doesn't say the family rides there for a helped child's ride, or another carpool's", async () => {
    now = overview({
      people: [PARENT, HELPED],
      carpools: [FULL],
      rides: [ride("Away Game", LEAVES_AT, "confirmed", { id: "c1", remainingSeats: null }), ride("Other", LEAVES_AT)],
    });
    await rides();
    expect(row().queryByText(t("familyAlreadyRides"))).toBeNull();
  });

  test("a full one takes a place in line, which then shows", async () => {
    now = overview({ people: [PARENT], carpools: [FULL] });
    write = answer({
      waitlists: [place("w1", { passengerPersonId: "me", passengerName: "Test Parent", position: 3, waitlistLength: 3 })],
      carpools: [{ ...FULL, waitlistLength: 3 }],
    });
    await rides();
    expect(row().getByText(t("carpoolFull"))).toBeTruthy();
    expect(row().getByText("2 in Line")).toBeTruthy();
    await press(row(), joinTo);

    expect(sent).toMatchObject([{ method: "POST", path: "/api/v1/rides/c1/waitlist", body: { passengerPersonId: "me" } }]);
    expect(entry().getByText("Number 3 of 3 in Line")).toBeTruthy();
    // Nobody is left to join, so there's no button to press for nothing.
    expect(row().getByText(t("alreadyInLine"))).toBeTruthy();
    expect(row().queryByRole("button", { name: joinTo })).toBeNull();
  });

  test("with more than one of the family, somebody has to be chosen, and a helped child isn't offered", async () => {
    now = overview({ people: [PARENT, CHILD, HELPED], carpools: [FULL] });
    await rides();
    const join = () => row().getByRole("button", { name: joinTo });
    expect(join()).toBeDisabled();
    expect(row().getByText(t("chooseRider"))).toBeTruthy();
    expect(row().queryByRole("button", { name: "Helped Child" })).toBeNull();
    expect(row().getByRole("button", { name: "Test Child" })).not.toBeSelected();
    await press(row(), "Test Child");
    await fireEvent.press(join());
    expect(sent).toMatchObject([{ body: { passengerPersonId: "kid" } }]);
  });

  test("one of the family already in line isn't offered, and nobody takes their place", async () => {
    now = overview({ people: [PARENT, CHILD], carpools: [FULL], waitlists: [place("w1")] });
    await rides();
    expect(row().queryByRole("button", { name: "Test Child" })).toBeNull();
    expect(row().getByRole("button", { name: "Test Parent" })).not.toBeSelected();
    expect(row().getByRole("button", { name: joinTo })).toBeDisabled();
  });

  test("a full one with waitlists off says so, with no button at all", async () => {
    now = overview({ people: [PARENT], carpools: [{ ...FULL, waitlistsEnabled: false }] });
    await rides();
    expect(row().getByText(t("carpoolFull"))).toBeTruthy();
    expect(row().queryByRole("button")).toBeNull();
  });

  test("a trusted adult with no family of their own gets no join button", async () => {
    now = overview({ people: [HELPED], carpools: [FULL] });
    await rides();
    expect(row().queryByRole("button")).toBeNull();
  });

  test("a refusal is shown in the server's words and the rides are read again", async () => {
    now = overview({ people: [PARENT], carpools: [FULL] });
    write = refused("bad_request", "This Carpool Still Has Open Seats", { carpools: [{ ...FULL, remainingSeats: 1 }] });
    await rides();
    await press(row(), joinTo);
    expect(await row().findByText("1 Seat Left")).toBeTruthy();
    expect(row().getByRole("alert")).toHaveTextContent("This Carpool Still Has Open Seats");
  });

  test("the words stay when the carpool is gone", async () => {
    now = overview({ people: [PARENT], carpools: [FULL] });
    write = refused("not_found", "We Couldn't Find That. It May Have Changed.", { carpools: [] });
    await rides();
    await press(row(), joinTo);
    expect(screen.queryByTestId("carpool-c1")).toBeNull();
    expect(list().getByRole("alert")).toHaveTextContent("We Couldn't Find That. It May Have Changed.");
  });

  test("two taps send one request", async () => {
    now = overview({ people: [PARENT], carpools: [FULL] });
    let finish!: (reply: Reply) => void;
    write = () => new Promise((done) => (finish = done));
    await rides();
    await press(row(), joinTo);
    expect(row().getByRole("button", { name: joinTo })).toBeDisabled();
    expect(row().getByLabelText(t("loading"))).toBeTruthy();
    await press(row(), joinTo);
    expect(sent).toHaveLength(1);
    await act(async () => finish(ok(now)));
  });
});

describe("a place in line", () => {
  test("leaving a ride home says so", async () => {
    now = overview({ waitlists: [place("w1", { direction: "from_event" })] });
    await rides();
    expect(entry().getByRole("button", { name: "Leave the Waitlist for Test Child, the Ride Home From Away Game" })).toBeTruthy();
  });

  test("shows who, when and the place", async () => {
    now = overview({ waitlists: [place("w1", { departureAt: LEAVES_AT })] });
    await rides();
    expect(list().getByRole("header", { name: t("waitlistsTitle") })).toBeTruthy();
    expect(entry().getByRole("header", { name: "Away Game" })).toBeTruthy();
    expect(entry().getByText("Test Child")).toBeTruthy();
    expect(entry().getByText(rideDayAndTime(LEAVES_AT))).toBeTruthy();
    expect(entry().getByText("Number 2 of 3 in Line")).toBeTruthy();
    expect(entry().queryByText(t("awaitingGuardian"))).toBeNull();
  });

  test("says when it waits for a guardian", async () => {
    now = overview({ waitlists: [place("w1", { awaitingApproval: true })] });
    await rides();
    expect(entry().getByText(t("awaitingGuardian"))).toBeTruthy();
  });

  test("leaving asks first, then sends", async () => {
    now = overview({ waitlists: [place("w1")] });
    write = answer({ waitlists: [place("w1", { status: "left", endReason: "left", position: null })] });
    const alert = alerts();
    await rides();
    await press(entry(), forChild("leaveWaitlistFor"));
    expect(sent).toEqual([]);
    expect(alert.mock.calls[0][0]).toBe(t("leaveWaitlistTitle"));
    await choose(alert, t("keepPlace"));
    expect(sent).toEqual([]);

    await press(entry(), forChild("leaveWaitlistFor"));
    expect(await choose(alert, t("leaveWaitlist"))).toBe("destructive");
    expect(sent).toMatchObject([{ method: "DELETE", path: "/api/v1/waitlist-entries/w1" }]);
    expect(entry().getByText(waitlistEndLabel("left"))).toBeTruthy();
    expect(entry().queryByRole("button")).toBeNull();
  });

  test("an ended one shows its reason and no buttons", async () => {
    now = overview({ waitlists: [place("w1", { status: "cancelled", endReason: "ride_cancelled", position: null })] });
    await rides();
    expect(entry().getByText("The Carpool Was Cancelled")).toBeTruthy();
    expect(entry().queryByText(/in Line/)).toBeNull();
    expect(entry().queryByRole("button")).toBeNull();
  });

  test("an ended one with no reason shows its status", async () => {
    now = overview({ waitlists: [place("w1", { status: "removed", position: null })] });
    await rides();
    expect(entry().getByText(waitlistStatusLabel("removed"))).toBeTruthy();
    expect(entry().queryByRole("button")).toBeNull();
  });

  test.each([
    ["status", { status: "made_up" as never }],
    ["end reason", { status: "removed" as const, endReason: "made_up" as never }],
  ])("one with a %s the app doesn't know still draws", async (_name, more) => {
    now = overview({ waitlists: [place("w1", { ...more, position: null })] });
    await rides();
    expect(entry().getByText("Something Else Set on the Website")).toBeTruthy();
    expect(entry().queryByRole("button")).toBeNull();
  });

  test("every status and end reason the server documents has words", () => {
    const { properties } = openapi.paths["/api/v1/dashboard"].get.responses["200"].content["application/json"].schema.properties
      .dashboard.properties.waitlists.items;
    const statuses = properties.status.enum;
    const reasons = properties.endReason.anyOf[0].enum!;
    expect(statuses.length).toBeGreaterThan(0);
    expect(reasons.length).toBeGreaterThan(0);
    for (const status of statuses) expect(waitlistStatusLabel(status as never)).not.toBe(t("notListed"));
    for (const reason of reasons) expect(waitlistEndLabel(reason as never)).not.toBe(t("notListed"));
  });
});

describe("a seat that opened", () => {
  const ENDS_AT = inDays(1);
  const OFFER = place("w1", { status: "offered", position: 1, standbyOfferExpiresAt: ENDS_AT });
  const endsAt = () => t("offerEndsAt").replace("{time}", rideDayAndTime(ENDS_AT));

  test("shows when the offer ends", async () => {
    now = overview({ waitlists: [OFFER] });
    await rides();
    expect(entry().getByRole("header", { name: t("seatOpened") })).toBeTruthy();
    expect(entry().getByText("Test Child")).toBeTruthy();
    expect(entry().getByText(endsAt())).toBeTruthy();
  });

  const LINE = { busy: false, sending: false, words: null, send: () => {} };
  /** Noon today, on this phone's clock. */
  const NOON = new Date(new Date().setHours(12, 0, 0, 0)).getTime();
  const later = (hours: number) => new Date(NOON + hours * 3_600_000).toISOString();

  test.each([
    ["today", 1, rideTime],
    ["another day", 25, rideDayAndTime],
  ] as const)("shows the end of an offer that's over %s", async (_name, hours, words) => {
    await render(<StandbyOffer entry={{ ...OFFER, standbyOfferExpiresAt: later(hours) }} line={LINE} now={NOON} />);
    expect(screen.getByText(t("offerEndsAt").replace("{time}", words(later(hours))))).toBeTruthy();
  });

  test("goes by the time it's given, with the same offer", async () => {
    const one = { ...OFFER, standbyOfferExpiresAt: later(1) };
    const drawn = await render(<StandbyOffer entry={one} line={LINE} now={NOON} />);
    expect(screen.getByRole("header", { name: t("seatOpened") })).toBeTruthy();
    await drawn.rerender(<StandbyOffer entry={one} line={LINE} now={NOON + 3_600_000} />);
    expect(screen.getByRole("header", { name: t("offerHasEnded") })).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();
  });

  test("coming back to the screen after the time has passed takes the buttons away, with no new read", async () => {
    now = overview({ waitlists: [OFFER] });
    await rides();
    expect(entry().getByRole("button", { name: forChild("takeSeatFor") })).toBeTruthy();
    const before = reads;
    jest.spyOn(Date, "now").mockReturnValue(Date.parse(ENDS_AT) + 1);
    await go("/home");
    await go("/rides");
    expect(reads).toBe(before);
    expect(entry().getByRole("header", { name: t("offerHasEnded") })).toBeTruthy();
    expect(entry().queryByRole("button")).toBeNull();
  });

  // Jest doesn't run the React Compiler and the app does. It caches a bare
  // Date.now() for as long as a screen is up, so the clock's hook has to opt out.
  test("the React Compiler leaves the clock alone", () => {
    const root = join(__dirname, "..");
    const preset = createRequire(require.resolve("babel-preset-expo", { paths: [root] }));
    const compiled = (code: string): string =>
      preset("@babel/core").transformSync(code, {
        babelrc: false,
        configFile: false,
        filename: "useNow.ts",
        plugins: [[preset.resolve("babel-plugin-react-compiler"), {}]],
        parserOpts: { plugins: ["typescript"] },
      }).code;
    const hook = readFileSync(join(root, "src/rides/useNow.ts"), "utf8");
    // Without its opt-out the hook would be cached, so this check can tell.
    expect(compiled(hook.replace('"use no memo";', ""))).toContain("react/compiler-runtime");
    expect(compiled(hook)).not.toContain("react/compiler-runtime");
  });

  test("taking it sends at once, and it becomes a ride", async () => {
    now = overview({ waitlists: [OFFER] });
    write = answer({
      waitlists: [place("w1", { status: "accepted", endReason: "accepted", position: null })],
      rides: [ride("Away Game", LEAVES_AT)],
    });
    const alert = alerts();
    await rides();
    await press(entry(), forChild("takeSeatFor"));
    expect(alert).not.toHaveBeenCalled();
    expect(sent).toMatchObject([{ method: "POST", path: "/api/v1/waitlist-entries/w1/standby", body: { accept: true } }]);
    expect(screen.queryByRole("header", { name: t("seatOpened") })).toBeNull();
    expect(entry().queryByRole("button")).toBeNull();
    expect(list().getByRole("button", { name: /^Away Game, .*Confirmed/ })).toBeTruthy();
  });

  test("No Thanks asks first, and the offer goes", async () => {
    now = overview({ waitlists: [OFFER] });
    write = answer({ waitlists: [place("w1", { status: "declined", endReason: "declined", position: null })] });
    const alert = alerts();
    await rides();
    await press(entry(), forChild("noThanksFor"));
    expect(sent).toEqual([]);
    expect(alert.mock.calls[0][0]).toBe(t("passSeatTitle"));
    await choose(alert, t("keepOffer"));
    expect(sent).toEqual([]);

    await press(entry(), forChild("noThanksFor"));
    expect(await choose(alert, t("noThanks"))).toBe("destructive");
    expect(sent).toMatchObject([{ path: "/api/v1/waitlist-entries/w1/standby", body: { accept: false } }]);
    expect(screen.queryByRole("header", { name: t("seatOpened") })).toBeNull();
    expect(entry().getByText(waitlistEndLabel("declined"))).toBeTruthy();
    expect(entry().queryByRole("button")).toBeNull();
  });

  test("an offer whose time has passed has no buttons", async () => {
    now = overview({ waitlists: [{ ...OFFER, standbyOfferExpiresAt: inDays(-1) }] });
    await rides();
    expect(entry().getByRole("header", { name: t("offerHasEnded") })).toBeTruthy();
    expect(entry().queryByRole("button")).toBeNull();
    expect(entry().queryByText(/Offer Ends at/)).toBeNull();
  });

  test("a read after the time has passed takes the buttons away", async () => {
    now = overview({ waitlists: [OFFER] });
    await rides();
    expect(entry().getByRole("button", { name: forChild("takeSeatFor") })).toBeTruthy();
    jest.spyOn(Date, "now").mockReturnValue(Date.parse(ENDS_AT) + 1);
    await act(async () => refreshRides("north"));
    expect(entry().getByRole("header", { name: t("offerHasEnded") })).toBeTruthy();
    expect(entry().queryByRole("button")).toBeNull();
  });

  test("the server's refusal of a late press is shown", async () => {
    now = overview({ waitlists: [OFFER] });
    write = refused("bad_request", "That Seat Isn't Available Anymore", {
      waitlists: [place("w1", { status: "expired", endReason: "offer_expired", position: null })],
    });
    await rides();
    await press(entry(), forChild("takeSeatFor"));
    expect(await entry().findByText(waitlistEndLabel("offer_expired"))).toBeTruthy();
    expect(entry().getByRole("alert")).toHaveTextContent("That Seat Isn't Available Anymore");
  });

  test("an old refusal goes for good when another offer comes", async () => {
    now = overview({ waitlists: [OFFER] });
    write = refused("bad_request", "That Seat Isn't Available Anymore");
    await rides();
    await press(entry(), forChild("takeSeatFor"));
    expect(entry().getByRole("alert")).toBeTruthy();
    now = overview({ waitlists: [{ ...OFFER, standbyOfferExpiresAt: inDays(2) }] });
    await act(async () => refreshRides("north"));
    expect(entry().queryByRole("alert")).toBeNull();
    now = overview({ waitlists: [place("w1")] });
    await act(async () => refreshRides("north"));
    expect(entry().queryByRole("alert")).toBeNull();
  });

  test.each([
    ["Leave", place("w1"), "leaveWaitlistFor", "leaveWaitlist"],
    ["No Thanks", OFFER, "noThanksFor", "noThanks"],
  ] as const)("an alert left up past a lock does nothing for %s", async (_name, one, button, confirm) => {
    now = overview({ waitlists: [one] });
    const alert = alerts();
    await rides();
    await press(entry(), forChild(button));
    // What a lock does to anything asked before it.
    endSessionPass();
    await choose(alert, t(confirm));
    expect(sent).toEqual([]);
  });
});

describe("the driver's ride", () => {
  const WAITING = [
    { id: "a", passengerName: "Sam Sample", seatsNeeded: 1, position: 1, status: "waiting" as const, pickupArea: "Test Town" },
    { id: "b", passengerName: "Pat Placeholder", seatsNeeded: 2, position: 2, status: "waiting" as const, pickupArea: null },
  ];

  test("shows who is waiting, with nothing to press for them", async () => {
    now = overview({ rides: [ride("r1", LEAVES_AT, "confirmed", { role: "driver", waitlist: WAITING })] });
    await rides();
    await go("/rides/ride/r1");
    const day = within(await screen.findByTestId("ride-scroll"));
    expect(day.getByRole("header", { name: t("driverWaitingTitle") })).toBeTruthy();
    expect(day.getByRole("header", { name: "Sam Sample" })).toBeTruthy();
    expect(day.getByRole("header", { name: "Pat Placeholder" })).toBeTruthy();
    expect(day.getByText("2 Seats")).toBeTruthy();
    expect(day.getByText("Number 2 in Line")).toBeTruthy();
    expect(day.getByText("Pickup Area: Test Town")).toBeTruthy();
    expect(day.queryByRole("button")).toBeNull();
  });

  test.each([
    ["an empty line", "driver", []],
    ["a rider", "rider", WAITING],
  ] as const)("shows nothing for %s", async (_name, role, waitlist) => {
    now = overview({ rides: [ride("r1", LEAVES_AT, "confirmed", { role, waitlist: [...waitlist] })] });
    await rides();
    await go("/rides/ride/r1");
    const day = within(await screen.findByTestId("ride-scroll"));
    expect(day.queryByRole("header", { name: t("driverWaitingTitle") })).toBeNull();
    expect(day.queryByText("Sam Sample")).toBeNull();
  });
});
