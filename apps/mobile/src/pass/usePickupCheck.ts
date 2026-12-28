// The two-sided pickup check for one ride. Both phones show the same color, word and
// icon, and each side says they match. Only the server's own answer says a pickup is
// verified. It's held here and nowhere else, until the screen is left. While the app is
// interrupted it's held and not drawn, since a phone with no signal couldn't read it again.
// Draw the screen that calls usePickupCheck() only while signed in and afresh for each
// community and ride, which is what drops it on a lock, a sign-out and a switch.
import { useCallback, useEffect, useRef, useState } from "react";

import { ApiError, notAnswering } from "../api/problem";
import type { PickupCheck, RideOverview } from "../api/types";
import { putOverview, refreshRides } from "../rides/store";
import { useSession } from "../session/SessionProvider";
import { sessionPass, sessionUsable } from "../session/store";
import { t } from "../strings";
import { confirmPickupCheck, getPickupCheck, startPickupCheck } from "./api";
import { failureWords } from "./failureWords";
import { useWhileInFront } from "./useWhileInFront";

const READ_EVERY_MS = 3000;

type Status = RideOverview["rides"][number]["status"];
type Check = PickupCheck["check"];

/** How the last read went. "refused" comes with the server's words. */
export type PickupCheckState = "loading" | "ready" | "offline" | "unavailable" | "refused";

type Shown = {
  /** Null until an answer has come. */
  held: PickupCheck | null;
  state: PickupCheckState;
  /** Why it was refused, or why the last tap didn't work. */
  words: string | null;
  /** The last tap got no answer, so `words` are only true until a read gets one. */
  unheard: "start" | "confirm" | null;
};

const NOTHING: Shown = { held: null, state: "loading", words: null, unheard: null };

/** Nothing more will happen to it by itself. */
const settled = (check: Check) => check?.status === "verified" || check?.status === "expired";

const unchanged = (before: Check, now: Check) =>
  before?.id === now?.id &&
  before?.status === now?.status &&
  before?.iConfirmed === now?.iConfirmed &&
  before?.theyConfirmed === now?.theyConfirmed;

/** The check in an answer. One without it is no answer. */
function checkIn(answer: { pickupCheck?: PickupCheck } | null | undefined): PickupCheck {
  if (!answer?.pickupCheck) throw notAnswering();
  return answer.pickupCheck;
}

/**
 * What a read's answer leaves on screen. A refusal's words last until the check has moved
 * on, since they're about how it was, and `keep` is one to show even over a new check. A
 * confirm nobody heard is said while the same check still waits for this side. Once this
 * side counts, there are no words.
 */
function withRead(before: Shown, now: PickupCheck, keep: string | null): Shown {
  const next: Shown = { held: now, state: "ready", words: null, unheard: null };
  const check = before.held?.check ?? null;
  if (now.check?.status === "verified" || now.check?.iConfirmed) return next;
  if (keep) return { ...next, words: keep };
  if (before.unheard === "confirm" && now.check?.id === check?.id && !settled(now.check)) {
    return { ...next, words: t("confirmUnheard"), unheard: "confirm" };
  }
  return before.held && !before.unheard && unchanged(check, now.check) ? { ...next, words: before.words } : next;
}

/** A ride this person can't see takes the phrase away. With no answer it stays, for the other phone to match. */
function withFailedRead(before: Shown, error: unknown): Shown {
  const problem = error instanceof ApiError ? error.problem : null;
  if (problem?.code === "not_allowed" || problem?.code === "not_found") {
    return { ...NOTHING, state: "refused", words: problem.message };
  }
  return { ...before, state: problem?.code === "offline" ? "offline" : "unavailable" };
}

/** Here a bad_request is written for the person too: the check on screen isn't the ride's newest. */
const tapWords = (error: unknown): string =>
  error instanceof ApiError && error.problem.code === "bad_request" ? error.problem.message : failureWords(error);

/** Whether the server said no, in words for the person. Anything else may have counted. */
const REFUSALS = ["bad_request", "not_allowed", "not_found", "too_many_requests"];
const refused = (error: unknown) => error instanceof ApiError && REFUSALS.includes(error.problem.code);

/** A failed start or confirm leaves the check as it was, unless the ride can't be found. */
function withFailedTap(before: Shown, error: unknown, what: "start" | "confirm"): Shown {
  const notFound = error instanceof ApiError && error.problem.code === "not_found";
  return notFound ? withFailedRead(before, error) : { ...before, words: tapWords(error), unheard: refused(error) ? null : what };
}

export function usePickupCheck(rideId: string) {
  const { communityId } = useSession();
  const [shown, setShown] = useState(NOTHING);
  const [away, setAway] = useState(false);
  const { held, state, words } = away ? NOTHING : shown;
  const [busy, setBusy] = useState(false);
  /** Goes up with each request and on leaving, so an answer for before is dropped. */
  const latest = useRef(0);
  /** What the newest request is. A second tap comes before the next draw, so it looks here. */
  const out = useRef<"read" | "tap" | null>(null);
  const inFront = useRef(false);

  const read = useCallback(async (keep: string | null = null) => {
    // A return that ends at the lock waits for the unlock, and a tap's own answer is newer than a read's.
    if (!inFront.current || out.current === "tap" || !sessionUsable()) return;
    const mine = ++latest.current;
    const stillOpen = sessionPass();
    const mayShow = () => mine === latest.current && stillOpen();
    out.current = "read";
    setShown((before) => (before.held || keep ? before : NOTHING));
    try {
      const pickupCheck = checkIn(await getPickupCheck(rideId, communityId));
      if (mayShow()) {
        setShown((before) => withRead(before, pickupCheck, keep));
        // The other side confirmed last, which can move the ride on.
        if (pickupCheck.check?.status === "verified") void refreshRides(communityId);
      }
    } catch (error) {
      if (mayShow()) setShown((before) => withFailedRead(before, error));
    }
    if (mine === latest.current) out.current = null;
  }, [rideId, communityId]);
  const refresh = useCallback(() => read(), [read]);

  /**
   * One start or confirm at a time. `call` gets a way to ask if its answer may still be
   * shown. A confirm that fails reads the check again at once, under a refusal's words.
   */
  const tap = async (what: "start" | "confirm", call: (mayShow: () => boolean) => Promise<PickupCheck>) => {
    if (!inFront.current || out.current === "tap") return;
    const mine = ++latest.current;
    const stillOpen = sessionPass();
    const mayShow = () => mine === latest.current && stillOpen();
    out.current = "tap";
    setBusy(true);
    // Cleared first, so the same words are announced again.
    setShown((before) => ({ ...before, words: null, unheard: null }));
    let failure: unknown = null;
    try {
      const pickupCheck = await call(mayShow);
      if (mayShow()) setShown({ ...NOTHING, held: pickupCheck, state: "ready" });
    } catch (error) {
      failure = error;
      if (mayShow()) setShown((before) => withFailedTap(before, error, what));
    }
    if (mine === latest.current) {
      out.current = null;
      setBusy(false);
      if (failure !== null && what === "confirm") void read(refused(failure) ? tapWords(failure) : null);
    }
  };

  /** Starts a check, or gets the one that's already open. Only for a tap. */
  const start = () => tap("start", async () => checkIn(await startPickupCheck(rideId, communityId)));

  /** Says for this side that both phones match. `checkId` is the check that was on screen when it was tapped. */
  const confirm = (checkId: string) =>
    tap("confirm", async (mayShow) => {
      const answer = await confirmPickupCheck(rideId, checkId, communityId);
      const pickupCheck = checkIn(answer);
      if (pickupCheck.check?.status === "verified") {
        if (mayShow()) putOverview(communityId, answer.dashboard);
        else void refreshRides(communityId);
      }
      return pickupCheck;
    });

  const enter = useCallback(() => {
    inFront.current = true;
    // Away long enough to lock.
    if (!sessionUsable()) setShown(NOTHING);
    setAway(false);
    void refresh();
  }, [refresh]);
  const leave = useCallback((interrupted: boolean) => {
    inFront.current = false;
    latest.current += 1;
    out.current = null;
    setBusy(false);
    setAway(interrupted);
    if (!interrupted) setShown(NOTHING);
  }, []);
  useWhileInFront(enter, leave);

  // Leaving empties `held`, and so does being away, so that stops this too.
  const watching = held !== null && !settled(held.check);
  useEffect(() => {
    if (!watching) return;
    const timer = setInterval(() => {
      if (out.current === null) void refresh();
    }, READ_EVERY_MS);
    return () => clearInterval(timer);
  }, [watching, refresh]);

  return { state, words, busy, held, start, confirm, refresh };
}

type Ride = {
  rideId: string;
  status: Status | undefined;
  /** Whether the ride's own row, or its riders, leave room for a check. */
  needed: boolean;
};

/** Answers that say no for good. After anything else, nobody knows yet. */
const isNo = (error: unknown) =>
  error instanceof ApiError && (error.problem.code === "not_found" || error.problem.code === "not_allowed");

/**
 * Which rides to offer this person the check on, and beside whom: a check covers one
 * rider. A ride can need one that only another family may do, so the server is asked
 * once, and again when the ride's status changes. With no answer it's asked again on
 * coming back to the front and by askAgain(), and nobody is told. The answers belong to
 * the screen, so a list that empties and fills again doesn't ask for them again.
 */
export function usePickupCheckOffers(rides: Ride[]) {
  const { communityId } = useSession();
  /** The covered rider for each ride and status that was answered. Null is a no. */
  const [answers, setAnswers] = useState<ReadonlyMap<string, string | null>>(new Map());
  /** The ones that are out or answered. */
  const asked = useRef(new Set<string>());
  const inFront = useRef(false);

  const possible = rides.filter(({ status, needed }) => needed && (status === "driver_en_route" || status === "arrived"));
  const keyFor = ({ rideId, status }: Pick<Ride, "rideId" | "status">) => `${status}:${rideId}`;
  const keys = possible.map(keyFor).join();
  const wanted = useRef("");

  const ask = useCallback(() => {
    if (!inFront.current || !sessionUsable()) return;
    for (const key of wanted.current.split(",")) {
      if (!key || asked.current.has(key)) continue;
      asked.current.add(key);
      const stillOpen = sessionPass();
      const answer = (rider: string | null) => {
        if (stillOpen()) setAnswers((before) => new Map(before).set(key, rider));
      };
      getPickupCheck(key.slice(key.indexOf(":") + 1), communityId)
        .then(({ pickupCheck: { required, riderPersonId } }) => answer(required ? riderPersonId : null))
        // An answer that isn't a pickup check ends here too, as no answer.
        .catch((error) => {
          if (isNo(error)) answer(null);
          else asked.current.delete(key);
        });
    }
  }, [communityId]);

  useEffect(() => {
    wanted.current = keys;
    ask();
  }, [keys, ask]);

  const enter = useCallback(() => {
    inFront.current = true;
    ask();
  }, [ask]);
  const leave = useCallback(() => {
    inFront.current = false;
  }, []);
  useWhileInFront(enter, leave);

  const offered = new Map(possible.map((ride) => [ride.rideId, answers.get(keyFor(ride)) ?? null]));
  return {
    /** The one rider the ride's check covers, or null for no offer. */
    coveredRider: (rideId: string): string | null => offered.get(rideId) ?? null,
    askAgain: ask,
  };
}
