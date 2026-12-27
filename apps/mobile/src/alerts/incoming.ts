// What happens when an alert arrives while the app is open, and when the person taps
// one. A tap is only in memory, one at a time, until the app is signed in, unlocked and
// in front. Nothing from an alert is saved, logged or reported.
import * as Notifications from "expo-notifications";
import { router, useSegments } from "expo-router";
import { useEffect, useState, useSyncExternalStore } from "react";
import { AppState } from "react-native";

import { refreshRides } from "../rides/store";
import { useHeldOpen } from "../session/holding";
import { useSession } from "../session/SessionProvider";
import { sessionUsable } from "../session/store";
import { destinationFor } from "./destination";

/** A tap that has waited longer than this for an unlock is dropped. */
export const TAP_LASTS_MS = 5 * 60_000;

// Set as this file loads and not in the hook, so it's in place before anything is drawn.
// It's the library's own default without the badge, which the server never sends.
Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowBanner: true,
    shouldShowList: true,
    shouldPlaySound: true,
    shouldSetBadge: false,
  }),
});

type Tap = {
  /** Tells this tap from any other. */
  number: number;
  /** When the app heard of it. */
  at: number;
  /** Only what destinationFor() reads. */
  alert: { t?: unknown; o?: unknown };
};

let waiting: Tap | null = null;
let taps = 0;
/** iOS's own identifier for the last alert tapped. It's the same however the tap gets here. */
let lastTapped: string | null = null;
const watchers = new Set<() => void>();

function hold(tap: Tap | null) {
  waiting = tap;
  watchers.forEach((watcher) => watcher());
}

function watchTap(watcher: () => void) {
  watchers.add(watcher);
  return () => void watchers.delete(watcher);
}

const waitingTap = () => waiting;

/**
 * On iOS the whole of what the server sent is in the trigger's `payload`. The content's
 * `data` is only for Expo's own push service, and is empty here.
 */
function read({ notification }: Notifications.NotificationResponse): { id: string | null; alert: Tap["alert"] } {
  try {
    const { identifier, trigger } = notification.request;
    const payload = trigger && "payload" in trigger ? trigger.payload : undefined;
    return { id: identifier ?? null, alert: { t: payload?.t, o: payload?.o } };
  } catch {
    return { id: null, alert: {} };
  }
}

function take(response: Notifications.NotificationResponse) {
  // The library would otherwise keep it, and hand it over again.
  Notifications.clearLastNotificationResponse();
  const { id, alert } = read(response);
  // A tap that starts the app can come from the library twice.
  if (id !== null && id === lastTapped) return;
  lastTapped = id;
  hold({ number: ++taps, at: Date.now(), alert });
}

function watchFront(watcher: () => void) {
  const subscription = AppState.addEventListener("change", watcher);
  return () => subscription.remove();
}

const inFront = () => AppState.currentState !== "background" && AppState.currentState !== "inactive";

/** Goes back to the screen if it's already open in its tab, so there's never a second copy. */
function open(route: ReturnType<typeof destinationFor>["route"]) {
  hold(null);
  router.dismissTo(route);
}

/** Mount once, under the session. */
export function useIncomingAlerts() {
  const { status, account, communities, communityId, pickCommunity } = useSession();
  const tap = useSyncExternalStore(watchTap, waitingTap);
  // iOS can hand over a tap before it says the app is in front, which is when the app locks.
  const front = useSyncExternalStore(watchFront, inFront);
  // The first screen after a sign-in goes to Home by itself, so a tap opens after that.
  const inTabs = useSegments()[0] === "(app)";
  // Such as an invitation being sent, or its result still to be read.
  const held = useHeldOpen();
  /** The number of the tap that a switch of community was last asked for. */
  const [switchedFor, setSwitchedFor] = useState(0);
  const personId = account?.id ?? null;

  useEffect(() => {
    // For the community on screen, whichever one the alert is about. Locked or signed
    // out, refreshRides() does nothing.
    const arrived = Notifications.addNotificationReceivedListener(() => {
      if (communityId) void refreshRides(communityId);
    });
    return () => arrived.remove();
  }, [communityId]);

  useEffect(() => {
    const tapped = Notifications.addNotificationResponseReceivedListener(take);
    // The tap that started the app came before anything could listen.
    const first = Notifications.getLastNotificationResponse();
    if (first) take(first);
    return () => tapped.remove();
  }, []);

  // A tap meant for one person is never there for the next. A lock keeps the account.
  useEffect(() => {
    if (personId !== null) return () => hold(null);
  }, [personId]);

  useEffect(() => {
    if (!tap || tap !== waiting) return;
    if (status === "signedOut") return hold(null);
    // sessionUsable() goes false the moment the app locks, before the status here does. If
    // the app being in front were ever drawn before the lock, only this would stop the tap.
    if (status !== "signedIn" || !sessionUsable() || !front || !inTabs || held) return;
    const waited = Date.now() - tap.at;
    // A clock set back while it waited counts as too long.
    if (waited < 0 || waited > TAP_LASTS_MS) return hold(null);
    const { communityId: named, route } = destinationFor(tap.alert, communities);
    if (named === null || named === communityId) return open(route);
    // Asked for already, and it's still another community on screen, so it didn't work.
    if (switchedFor === tap.number) return open("/home");
    // Both show in the same drawing, and this runs again after it.
    setSwitchedFor(tap.number);
    pickCommunity(named);
  }, [tap, status, front, inTabs, held, communities, communityId, switchedFor, pickCommunity]);
}
