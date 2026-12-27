// Where a tapped alert goes. An alert only names its type and a community, and both are
// checked here against what the app already knows. Nothing else in it is read.

export type Destination = {
  /** The community to be in. Null to stay in the one on screen. */
  communityId: string | null;
  route: "/home" | "/rides" | "/alerts" | "/account/trusted-adults";
};

/**
 * Every type the server has words for (ALERT_WORDS in apps/web/src/lib/apns-copy.ts).
 * apps/web/tests/alert-destination-drift.test.ts reads these rows, one to a line, and
 * fails when one is missing.
 */
const ROUTES = new Map<unknown, Destination["route"]>([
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
  // The app has no screen of their own for these.
  ["safety_alert", "/home"],
  ["organization_removed", "/home"],
  ["organization_decommission_confirmation", "/home"],
]);

/**
 * Never throws, whatever it's given. A type the app doesn't know, or a community the
 * person isn't in, goes to Home and leaves the community alone. "other" is the server's own
 * word for a type it has no words for, so it goes to Home in its community.
 */
export function destinationFor(alert: unknown, communities: { id: string }[]): Destination {
  const home: Destination = { communityId: null, route: "/home" };
  try {
    const { t: type, o: named } = alert as { t?: unknown; o?: unknown };
    const route = type === "other" ? "/home" : ROUTES.get(type);
    if (!route) return home;
    // A test is about this iPhone, so the server sends it with no community.
    if (type === "platform_test" && named == null) return { communityId: null, route };
    const community = communities.find(({ id }) => id === named);
    return community ? { communityId: community.id, route } : home;
  } catch {
    return home;
  }
}
