// Every ride route the app calls, checked against the saved copy of the server's OpenAPI document.
import * as api from "../src/rides/api";
import { setRequestCommunity, setSessionUsable } from "../src/session/store";
import openapi from "./fixtures/openapi.json";

jest.mock("expo-secure-store", () => ({
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: 6,
  getItemAsync: jest.fn(async () => "token-1"),
  setItemAsync: jest.fn(),
  deleteItemAsync: jest.fn(),
}));
jest.mock("../src/config", () => ({ apiBaseUrl: () => "https://bandwagon.club" }));

type Sent = { path: string; method: string; headers: Record<string, string>; body?: string };
let sent: Sent[] = [];

beforeEach(() => {
  sent = [];
  setRequestCommunity("north");
  setSessionUsable(true);
  global.fetch = jest.fn(async (url: string, init: Omit<Sent, "path">) => {
    sent.push({ path: url.replace("https://bandwagon.club", ""), ...init });
    return { ok: true, status: 200, headers: { get: () => null }, text: async () => "{}" };
  }) as unknown as typeof fetch;
});

const KEY = "key-0123456789abcdef";
const AT = "2027-03-05T18:30:00.000Z";

type Operation = { requestBody?: { content: { "application/json": { schema: { properties?: object } } } } };
const paths = openapi.paths as unknown as Record<string, Record<string, Operation>>;

/** The saved document's entry for a call, or a failure naming the call. */
function operation({ method, path }: Sent): Operation {
  const found = Object.entries(paths).find(
    ([template, methods]) =>
      methods[method.toLowerCase()] && new RegExp(`^${template.replace(/\{\w+\}/g, "[^/]+")}$`).test(path),
  );
  if (!found) throw new Error(`The API has no ${method} ${path}`);
  return found[1][method.toLowerCase()];
}

/** Each function, with every field it can send, and what it should send. */
const writes: [keyof typeof api, () => Promise<unknown>, string, string, unknown][] = [
  [
    "askForRide",
    () =>
      api.askForRide(
        {
          passengerPersonId: "p",
          eventId: "e",
          direction: "to_event",
          seatsNeeded: 2,
          requestedPickupAt: AT,
          pickupAddress: "1 Test Way",
          pickupNote: "Side door",
          dropoffAddress: "2 Test Way",
          dropoffNote: "Front",
        },
        KEY,
        "north",
      ),
    "POST",
    "/api/v1/ride-requests",
    {
      passengerPersonId: "p",
      eventId: "e",
      direction: "to_event",
      seatsNeeded: 2,
      requestedPickupAt: AT,
      pickupAddress: "1 Test Way",
      pickupNote: "Side door",
      dropoffAddress: "2 Test Way",
      dropoffNote: "Front",
    },
  ],
  ["decideRequest", () => api.decideRequest("q", false, KEY, "north"), "POST", "/api/v1/ride-requests/q/approval", { approve: false }],
  [
    "offerSeats",
    () => api.offerSeats("q", { seatsOffered: 2, note: "Van", proposedPickupAt: AT }, KEY, "north"),
    "POST",
    "/api/v1/ride-requests/q/offers",
    { seatsOffered: 2, note: "Van", proposedPickupAt: AT },
  ],
  ["acceptOffer", () => api.acceptOffer("q", "o", KEY, "north"), "POST", "/api/v1/ride-requests/q/offers/o/accept", undefined],
  [
    "setRideStatus",
    () => api.setRideStatus("r", "cancelled", "Sick", KEY, "north"),
    "POST",
    "/api/v1/rides/r/status",
    { toStatus: "cancelled", reason: "Sick" },
  ],
  ["setRideSeats", () => api.setRideSeats("r", 4, KEY, "north"), "PUT", "/api/v1/rides/r/seats", { seats: 4 }],
  ["viewLocation", () => api.viewLocation("l", "r", KEY, "north"), "POST", "/api/v1/locations/l/view", { rideId: "r" }],
  ["joinWaitlist", () => api.joinWaitlist("r", "p", KEY, "north"), "POST", "/api/v1/rides/r/waitlist", { passengerPersonId: "p" }],
  ["leaveWaitlist", () => api.leaveWaitlist("w", KEY, "north"), "DELETE", "/api/v1/waitlist-entries/w", undefined],
  ["answerStandby", () => api.answerStandby("w", true, KEY, "north"), "POST", "/api/v1/waitlist-entries/w/standby", { accept: true }],
  [
    "inviteTrustedAdult",
    () =>
      api.inviteTrustedAdult(
        {
          contact: "adult@example.test",
          relationshipLabel: "Grandma",
          scopes: { requestRides: true },
          childScope: "selected",
          childIds: ["c"],
          endsAt: AT,
        },
        KEY,
        "north",
      ),
    "POST",
    "/api/v1/trusted-adults",
    {
      contactType: "email",
      contact: "adult@example.test",
      relationshipLabel: "Grandma",
      scopes: { requestRides: true },
      childScope: "selected",
      childIds: ["c"],
      endsAt: AT,
    },
  ],
  [
    "setTrustedAdultStatus",
    () => api.setTrustedAdultStatus("a", "paused", KEY, "north"),
    "POST",
    "/api/v1/trusted-adults/a/status",
    { status: "paused" },
  ],
  ["leaveFamily", () => api.leaveFamily("a", KEY, "north"), "POST", "/api/v1/trusted-adults/a/leave", undefined],
  ["cancelInvitation", () => api.cancelInvitation("i", KEY, "north"), "DELETE", "/api/v1/trusted-adults/invitations/i", undefined],
];

test.each(writes)("%s sends one write the server has, with its key and community", async (_name, call, method, path, body) => {
  await call();
  expect(sent).toHaveLength(1);
  expect(sent[0]).toMatchObject({ method, path });
  expect(sent[0].headers).toMatchObject({ "idempotency-key": KEY, "x-bandwagon-organization": "north" });
  expect(sent[0].body === undefined ? undefined : JSON.parse(sent[0].body)).toEqual(body);
  const known = operation(sent[0]).requestBody?.content["application/json"].schema.properties ?? {};
  for (const field of Object.keys((body as object | undefined) ?? {})) expect(Object.keys(known)).toContain(field);
});

test("listTrustedAdults is one read the server has", async () => {
  await api.listTrustedAdults();
  expect(sent).toHaveLength(1);
  expect(sent[0]).toMatchObject({ method: "GET", path: "/api/v1/trusted-adults" });
  expect(sent[0].headers["idempotency-key"]).toBeUndefined();
  operation(sent[0]);
});

test("every function is checked here", () => {
  expect(Object.keys(api).sort()).toEqual([...writes.map(([name]) => name), "listTrustedAdults"].sort());
});

test("a place nobody names a ride for is asked for with an empty body", async () => {
  await api.viewLocation("l", undefined, KEY, "north");
  expect(sent[0].body).toBe("{}");
});

test("an ID can't change which route is called", async () => {
  await api.leaveWaitlist("../account", KEY, "north");
  expect(sent[0].path).toBe("/api/v1/waitlist-entries/..%2Faccount");
});
