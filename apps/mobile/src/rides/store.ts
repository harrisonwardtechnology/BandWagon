// The ride overview for the community on screen, shared by Home and every ride
// screen. It lives in memory only, and it's emptied when the app locks, signs out
// or changes community.
import { useCallback, useEffect, useSyncExternalStore } from "react";
import { AppState } from "react-native";

import { ApiError } from "../api/problem";
import type { DashboardResponse, RideOverview } from "../api/types";
import { useSession } from "../session/SessionProvider";
import { authedRequest, onSessionClosed, sessionUsable } from "../session/store";

export type RidesState = "loading" | "ready" | "offline" | "unavailable";

type Held = {
  communityId: string | null;
  overview: RideOverview | null;
  state: RidesState;
  /** Goes up each time the app comes back from the background, or a screen comes back to reading this. */
  returns: number;
};

let held: Held = { communityId: null, overview: null, state: "loading", returns: 0 };
/** The value of `returns` when the overview was last asked for. */
let answered = 0;
/** Goes up whenever a read that's still out has become too old to show. */
let latest = 0;

const readers = new Set<() => void>();

function show(next: Partial<Held>) {
  held = { ...held, ...next };
  readers.forEach((reader) => reader());
}

function empty(communityId: string | null = null) {
  latest += 1;
  show({ communityId, overview: null, state: "loading" });
}

onSessionClosed(() => empty());

async function load(): Promise<void> {
  const { communityId } = held;
  if (!communityId || !sessionUsable()) return;
  const mine = ++latest;
  let next: Pick<Held, "overview" | "state">;
  try {
    const { dashboard } = await authedRequest<DashboardResponse>("/api/v1/dashboard", { organizationId: communityId });
    next = { overview: dashboard, state: "ready" };
  } catch (error) {
    const offline = error instanceof ApiError && error.problem.code === "offline";
    next = { overview: null, state: offline ? "offline" : "unavailable" };
  }
  if (mine === latest) show(next);
}

/** Every reader calls this, and only the first to notice a change makes a request. */
function keepFresh(communityId: string | null) {
  // A return that ends at the lock waits for the unlock.
  if (!sessionUsable()) return;
  if (held.communityId === communityId && held.returns === answered) return;
  answered = held.returns;
  if (held.communityId !== communityId) empty(communityId);
  void load();
}

/** Asks again for one community, if it's still the one on screen. A problem goes back to loading first. */
export async function refreshRides(communityId: string | null): Promise<void> {
  if (held.communityId !== communityId || !sessionUsable()) return;
  if (held.state !== "ready") show({ state: "loading" });
  await load();
}

/** Shows the overview an action answered with, unless another community is on screen by now. */
export function putOverview(communityId: string | null, overview: RideOverview) {
  if (!communityId || held.communityId !== communityId) return;
  // A read that's still out may have been made before the action.
  latest += 1;
  show({ overview, state: "ready" });
}

/** Asked for in an effect and not here, so a return that locks the app has locked it first. */
const countReturn = () => show({ returns: held.returns + 1 });

let stopWatching = () => {};

/** Notices the app coming back from the background, once for all the readers. */
function watchReturns() {
  let away = false;
  const subscription = AppState.addEventListener("change", (state) => {
    if (state === "background") away = true;
    if (state !== "active" || !away) return;
    away = false;
    countReturn();
  });
  stopWatching = () => subscription.remove();
}

function subscribe(reader: () => void) {
  if (readers.size === 0) {
    watchReturns();
    // A hidden tab stops reading, so the app may have been away without this knowing.
    countReturn();
  }
  readers.add(reader);
  return () => {
    readers.delete(reader);
    if (readers.size === 0) stopWatching();
  };
}

const snapshot = () => held;

/**
 * The rides for the community on screen. An answer for any other community is
 * never returned. With no community at all it stays at loading.
 */
export function useRides(): { overview: RideOverview | null; state: RidesState; refresh(): Promise<void> } {
  const { status, communityId } = useSession();
  const { communityId: shown, overview, state, returns } = useSyncExternalStore(subscribe, snapshot);

  useEffect(() => {
    if (status === "signedIn") keepFresh(communityId);
  }, [status, communityId, returns]);

  const refresh = useCallback(() => refreshRides(communityId), [communityId]);
  return shown === communityId ? { overview, state, refresh } : { overview: null, state: "loading", refresh };
}
