// The two-sided pickup check for one ride. Both phones show the same color, word and
// icon, and each side says they match. Only the server's own answer says a pickup is
// verified. It's held here and nowhere else, while the screen and the app are in front.
// Draw the screen that calls usePickupCheck() only while signed in and afresh for each
// community and ride, which is what drops it on a lock, a sign-out and a switch.
import { useCallback, useEffect, useRef, useState } from "react";

import { ApiError } from "../api/problem";
import type { PickupCheck, RideOverview } from "../api/types";
import { putOverview, refreshRides } from "../rides/store";
import { useSession } from "../session/SessionProvider";
import { sessionPass, sessionUsable } from "../session/store";
import { confirmPickupCheck, getPickupCheck, startPickupCheck } from "./api";
import { failureWords } from "./failureWords";
import { useWhileInFront } from "./useWhileInFront";

const READ_EVERY_MS = 3000;

type Status = RideOverview["rides"][number]["status"];
type Check = PickupCheck["check"];

/** How the last read went. "refused" comes with the server's words. */
export type PickupCheckState = "loading" | "ready" | "offline" | "unavailable" | "refused";

/** `held` is null until an answer has come. `words` say why it was refused, or why the last tap didn't work. */
type Shown = { held: PickupCheck | null; state: PickupCheckState; words: string | null };

const NOTHING: Shown = { held: null, state: "loading", words: null };

/** Nothing more will happen to it by itself. */
const settled = (check: Check) => check?.status === "verified" || check?.status === "expired";

const unchanged = (before: Check, now: Check) =>
  before?.id === now?.id &&
  before?.status === now?.status &&
  before?.iConfirmed === now?.iConfirmed &&
  before?.theyConfirmed === now?.theyConfirmed;

/** A tap's words last until the check has moved on, since they're about how it was. */
const withRead = (before: Shown, now: PickupCheck): Shown => ({
  held: now,
  state: "ready",
  words: before.held && unchanged(before.held.check, now.check) ? before.words : null,
});

/** A ride this person can't see takes the phrase away. With no answer it stays, for the other phone to match. */
function withFailedRead(before: Shown, error: unknown): Shown {
  const problem = error instanceof ApiError ? error.problem : null;
  if (problem?.code === "not_allowed" || problem?.code === "not_found") {
    return { held: null, state: "refused", words: problem.message };
  }
  return { ...before, state: problem?.code === "offline" ? "offline" : "unavailable" };
}

/** A refused start or confirm leaves the check as it was, unless the ride can't be found. */
function withFailedTap(before: Shown, error: unknown): Shown {
  const notFound = error instanceof ApiError && error.problem.code === "not_found";
  return notFound ? withFailedRead(before, error) : { ...before, words: failureWords(error) };
}

export function usePickupCheck(rideId: string) {
  const { communityId } = useSession();
  const [{ held, state, words }, setShown] = useState(NOTHING);
  const [busy, setBusy] = useState(false);
  /** Goes up with each request and on leaving, so an answer for before is dropped. */
  const latest = useRef(0);
  /** What the newest request is. A second tap comes before the next draw, so it looks here. */
  const out = useRef<"read" | "tap" | null>(null);
  const inFront = useRef(false);

  const refresh = useCallback(async () => {
    // A return that ends at the lock waits for the unlock, and a tap's own answer is newer than a read's.
    if (!inFront.current || out.current === "tap" || !sessionUsable()) return;
    const mine = ++latest.current;
    const stillOpen = sessionPass();
    const mayShow = () => mine === latest.current && stillOpen();
    out.current = "read";
    setShown((before) => (before.held ? before : NOTHING));
    try {
      const { pickupCheck } = await getPickupCheck(rideId, communityId);
      if (mayShow()) {
        setShown((before) => withRead(before, pickupCheck));
        // The other side confirmed last, which can move the ride on.
        if (pickupCheck.check?.status === "verified") void refreshRides(communityId);
      }
    } catch (error) {
      if (mayShow()) setShown((before) => withFailedRead(before, error));
    }
    if (mine === latest.current) out.current = null;
  }, [rideId, communityId]);

  /** One start or confirm at a time. `call` gets a way to ask if its answer may still be shown. */
  const tap = async (call: (shows: () => boolean) => Promise<PickupCheck>) => {
    if (!inFront.current || out.current === "tap") return;
    const mine = ++latest.current;
    const stillOpen = sessionPass();
    const mayShow = () => mine === latest.current && stillOpen();
    out.current = "tap";
    setBusy(true);
    // Cleared first, so the same words are announced again.
    setShown((before) => ({ ...before, words: null }));
    try {
      const pickupCheck = await call(mayShow);
      if (mayShow()) setShown({ held: pickupCheck, state: "ready", words: null });
    } catch (error) {
      if (mayShow()) setShown((before) => withFailedTap(before, error));
    }
    if (mine === latest.current) {
      out.current = null;
      setBusy(false);
    }
  };

  /** Starts a check, or gets the one that's already open. Only for a tap. */
  const start = () => tap(async () => (await startPickupCheck(rideId, communityId)).pickupCheck);

  /** Says for this side that both phones match. */
  const confirm = () =>
    tap(async (mayShow) => {
      const { pickupCheck, dashboard } = await confirmPickupCheck(rideId, communityId);
      if (pickupCheck.check?.status === "verified") {
        if (mayShow()) putOverview(communityId, dashboard);
        else void refreshRides(communityId);
      }
      return pickupCheck;
    });

  const enter = useCallback(() => {
    inFront.current = true;
    void refresh();
  }, [refresh]);
  const leave = useCallback(() => {
    inFront.current = false;
    latest.current += 1;
    out.current = null;
    setBusy(false);
    setShown(NOTHING);
  }, []);
  useWhileInFront(enter, leave);

  // Leaving empties `held`, so that stops this too.
  const watching = held !== null && !settled(held.check);
  useEffect(() => {
    if (!watching) return;
    const timer = setInterval(() => {
      if (out.current === null) void refresh();
    }, READ_EVERY_MS);
    return () => clearInterval(timer);
  }, [watching, refresh]);

  return { state, words, busy, loaded: held !== null, check: held?.check ?? null, start, confirm, refresh };
}

/**
 * Whether to offer this person the check. A ride can need one that only another family may
 * do, so the server is asked once, and again when the ride's status changes. Anything but
 * an answer is a no, and nobody is told. `needed` is whether the ride's own row leaves room
 * for one.
 */
export function usePickupCheckOffered(rideId: string, status: Status | undefined, needed: boolean): boolean {
  const { communityId } = useSession();
  const [offered, setOffered] = useState(false);
  const possible = needed && (status === "driver_en_route" || status === "arrived");
  useEffect(() => {
    if (!possible) return;
    let here = true;
    const stillOpen = sessionPass();
    getPickupCheck(rideId, communityId).then(
      () => {
        if (here && stillOpen()) setOffered(true);
      },
      () => {},
    );
    return () => {
      here = false;
      setOffered(false);
    };
  }, [possible, status, rideId, communityId]);
  return possible && offered;
}
