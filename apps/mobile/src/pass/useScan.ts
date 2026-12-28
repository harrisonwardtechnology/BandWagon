// Checking a rider in, by a scanned pass or by name. Only the server's own answer says
// who is in. What the camera read is sent once and kept nowhere, and it's never part of
// what is shown. Draw the screen that calls these only while signed in and afresh for
// each community, which is what drops everything on a lock, a sign-out and a switch.
import { useCallback, useRef, useState } from "react";

import type { RideCheckInResponse } from "../api/types";
import { refreshRides } from "../rides/store";
import { useSession } from "../session/SessionProvider";
import { sessionPass } from "../session/store";
import { t } from "../strings";
import { checkOffRider, scanPass } from "./api";
import { failureWords } from "./failureWords";
import { useWhileInFront } from "./useWhileInFront";

/** "refused" is the server saying stop. "failed" is no answer about the rider at all. */
export type CheckInPhase = "idle" | "scanning" | "sending" | "checkedIn" | "already" | "refused" | "failed";

export type CheckIn = {
  phase: CheckInPhase;
  /** The server's words, or why there was no answer. */
  message: string | null;
  /** Only once the server says this rider is in. */
  riderName: string | null;
  ridersLeft: number | null;
};

const IDLE: CheckIn = { phase: "idle", message: null, riderName: null, ridersLeft: null };

/** The most the server takes. A pass is far shorter. */
const MAX_CODE = 400;

/** Null for a result this app doesn't know, which must never look like a check-in. */
function fromAnswer({ result, message, riderName, ridersLeft }: RideCheckInResponse): CheckIn | null {
  if (result === "refused") return { ...IDLE, phase: "refused", message };
  if (result !== "checked_in" && result !== "already") return null;
  return {
    phase: result === "already" ? "already" : "checkedIn",
    message,
    riderName: riderName ?? null,
    ridersLeft: ridersLeft ?? null,
  };
}

function useCheckIn() {
  const { communityId } = useSession();
  const [shown, setShown] = useState(IDLE);
  /** The phase right now. A second read or tap comes before the next draw, so it looks here. */
  const phase = useRef<CheckInPhase>("idle");
  /** Goes up on leaving, so an answer for before is dropped. */
  const latest = useRef(0);
  const inFront = useRef(false);

  const show = useCallback((next: CheckIn) => {
    phase.current = next.phase;
    setShown(next);
  }, []);
  const enter = useCallback(() => {
    inFront.current = true;
  }, []);
  const leave = useCallback(() => {
    inFront.current = false;
    latest.current += 1;
    show(IDLE);
  }, [show]);
  useWhileInFront(enter, leave);

  /** Resolves once it's answered or failed. One at a time. */
  const send = async (call: (communityId: string | null) => Promise<RideCheckInResponse>) => {
    if (phase.current === "sending" || !inFront.current) return;
    show({ ...IDLE, phase: "sending" });
    const mine = latest.current;
    const stillOpen = sessionPass();
    const mayShow = () => mine === latest.current && stillOpen();
    try {
      const next = fromAnswer(await call(communityId));
      // The first rider in can move the ride on, and the last one does. "already" may be
      // the retry of a check-in whose answer was lost.
      if (next?.phase === "checkedIn" || next?.phase === "already") void refreshRides(communityId);
      if (mayShow()) show(next ?? { ...IDLE, phase: "failed", message: t("somethingWentWrong") });
    } catch (error) {
      if (mayShow()) show({ ...IDLE, phase: "failed", message: failureWords(error) });
    }
  };

  return { shown, phase, inFront, show, send };
}

/** For the scan screen. The camera may be on only while `phase` is "scanning". */
export function useScan() {
  const { shown, phase, inFront, show, send } = useCheckIn();

  /** Give it everything the camera reads. Only the first after next() counts. */
  const onCode = (code: string) => {
    if (phase.current !== "scanning") return;
    if (code.length > MAX_CODE) show({ ...IDLE, phase: "refused", message: t("notAPass") });
    else void send((communityId) => scanPass(code, communityId));
  };

  /** Starts reading, for the first rider or the next one. Does nothing once the screen has been left. */
  const next = () => {
    if (inFront.current && phase.current !== "sending") show({ ...IDLE, phase: "scanning" });
  };

  /** Stops reading, when the camera has stopped by itself. */
  const stop = () => {
    if (phase.current === "scanning") show(IDLE);
  };

  return { ...shown, onCode, next, stop };
}

type Rider = { rideId: string; personId: string };

/**
 * For Check Off on the riders list, which asks first, about one rider at a time. The
 * question is part of the screen, so the privacy cover and the lock are over it, and
 * leaving takes it away. `answered` is called after each check-in.
 */
export function useCheckOff(answered: () => void) {
  const { shown, phase, show, send } = useCheckIn();
  /** The one last sent, for Try Again. */
  const last = useRef<Rider | null>(null);
  /** The one the question is about. `turn` is a new number each time it's opened, even for the same rider. */
  const [asking, setAsking] = useState<(Rider & { turn: number }) | null>(null);
  const turns = useRef(0);

  const notNow = useCallback(() => setAsking(null), []);
  useWhileInFront(notNow, notNow);

  /** Opens the question, in place of any other. */
  const ask = (rider: Rider) => {
    if (phase.current !== "sending") setAsking({ ...rider, turn: ++turns.current });
  };
  /** For a yes. A second tap comes before the next draw, and Try Again is for the one that was sent. */
  const checkOff = async ({ rideId, personId }: Rider) => {
    if (phase.current === "sending") return;
    setAsking(null);
    last.current = { rideId, personId };
    await send((communityId) => checkOffRider(rideId, personId, communityId));
    answered();
  };
  const tryAgain = () => {
    if (phase.current === "failed" && last.current) void checkOff(last.current);
  };
  const close = () => {
    if (phase.current !== "sending") show(IDLE);
  };

  return { ...shown, asking, ask, notNow, checkOff, tryAgain, close };
}
