// Where a tapped alert goes. Pure, so nothing here is drawn.
import { destinationFor } from "../src/alerts/destination";

const NORTH = "11111111-1111-4111-8111-111111111111";
const SOUTH = "22222222-2222-4222-8222-222222222222";
const STRANGER = "33333333-3333-4333-8333-333333333333";
const communities = [{ id: NORTH }, { id: SOUTH }];
const HOME = { communityId: null, route: "/home" };

const TYPES = [
  ["new_ride_available", "/rides"],
  ["driver_offer", "/rides"],
  ["ride_matched", "/rides"],
  ["reminder_24h", "/rides"],
  ["reminder_1h", "/rides"],
  ["driver_arriving", "/rides"],
  ["rider_checked_in", "/rides"],
  ["last_minute_cancellation", "/rides"],
  ["ride_no_show", "/rides"],
  ["pickup_changed", "/rides"],
  ["waitlist_offer", "/rides"],
  ["waitlist_update", "/rides"],
  ["household_delegate_activity", "/account/trusted-adults"],
  ["platform_test", "/alerts"],
  ["safety_alert", "/home"],
  ["organization_removed", "/home"],
  ["organization_decommission_confirmation", "/home"],
] as const;

test.each(TYPES)("%s opens %s in its own community", (t, route) => {
  expect(destinationFor({ t, o: SOUTH }, communities)).toEqual({ communityId: SOUTH, route });
});

test.each(TYPES)("%s for a community the person isn't in opens Home", (t) => {
  expect(destinationFor({ t, o: STRANGER }, communities)).toEqual(HOME);
  expect(destinationFor({ t, o: NORTH }, [])).toEqual(HOME);
});

test.each(TYPES)("%s with no community, or something that isn't one, opens Home", (t) => {
  for (const o of [7, {}, [NORTH], true, "", "toString"]) expect(destinationFor({ t, o }, communities)).toEqual(HOME);
});

test.each(TYPES.filter(([t]) => t !== "platform_test"))("%s that names no community opens Home", (t) => {
  for (const alert of [{ t, o: null }, { t, o: undefined }, { t }]) expect(destinationFor(alert, communities)).toEqual(HOME);
});

test("the server's word for the rest opens Home in its community", () => {
  expect(destinationFor({ t: "other", o: SOUTH }, communities)).toEqual({ communityId: SOUTH, route: "/home" });
});

test("the server's word for the rest leaves the community alone when it names none the person is in", () => {
  for (const o of [STRANGER, null, undefined, 7, {}, [NORTH], ""]) expect(destinationFor({ t: "other", o }, communities)).toEqual(HOME);
  expect(destinationFor({ t: "other" }, communities)).toEqual(HOME);
  expect(destinationFor({ t: "other", o: NORTH }, [])).toEqual(HOME);
});

test("the test alert is about the phone and never names a community, and it still opens Alerts", () => {
  // Exactly what the server's test-alert.ts sends.
  expect(destinationFor({ t: "platform_test", o: null }, communities)).toEqual({ communityId: null, route: "/alerts" });
  expect(destinationFor({ t: "platform_test", o: null }, [])).toEqual({ communityId: null, route: "/alerts" });
  // The same, should the empty community be left out on the way.
  expect(destinationFor({ t: "platform_test" }, communities)).toEqual({ communityId: null, route: "/alerts" });
  expect(destinationFor({ t: "platform_test", o: undefined }, [])).toEqual({ communityId: null, route: "/alerts" });
});

test.each(["", "Other", "credential_expiring", "RIDE_MATCHED", " ride_matched", "toString", "__proto__", "constructor", "hasOwnProperty"])(
  "the type %p opens Home and names no community",
  (t) => {
    expect(destinationFor({ t, o: NORTH }, communities)).toEqual(HOME);
  },
);

test.each([[undefined], [null], [7], [["ride_matched"]], [{}], [true]])("a type that is %p opens Home", (t) => {
  expect(destinationFor({ t, o: NORTH }, communities)).toEqual(HOME);
});

test("extra fields change nothing", () => {
  const alert = { aps: { alert: { title: "A", body: "B" } }, t: "ride_matched", o: NORTH, route: "/account/delete", url: "https://example.com" };
  expect(destinationFor(alert, communities)).toEqual({ communityId: NORTH, route: "/rides" });
});

const throwing = {
  get t(): string {
    throw new Error("no");
  },
  o: NORTH,
};
const throwingLater = {
  t: "ride_matched",
  get o(): string {
    throw new Error("no");
  },
};

test.each([[null], [undefined], [7], ["ride_matched"], [[]], [["ride_matched", NORTH]], [() => {}], [Symbol("x")], [throwing], [throwingLater]])(
  "input %# that isn't an alert opens Home and never throws",
  (alert) => {
    expect(destinationFor(alert, communities)).toEqual(HOME);
  },
);
