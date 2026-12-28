// Checking a rider in, by a scanned pass or by name. Only the server's own answer says
// who is in. What the camera read is sent once and kept nowhere, and it's never part of
// what is shown. Draw the screen that calls these only while signed in and afresh for
// each community, which is what drops everything on a lock, a sign-out and a switch.
import { useCallback, useRef, useState } from "react";

import { ApiError } from "../api/problem";
import type { RideCheckInResponse } from "../api/types";
import { refreshRides } from "../rides/store";
import { useSession } from "../session/SessionProvider";
import { sessionPass } from "../session/store";
import { t } from "../strings";
import { checkOffRider, scanPass } from "./api";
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

/** The server's own words only where they were written for the driver. */
function failureWords(error: unknown): string {
  const problem = error instanceof ApiError ? error.problem : null;
  switch (problem?.code) {
    case "offline":
      return t("youAreOffline");
    case "unavailable":
      return t("notAvailable");
    case "too_many_requests":
    case "not_allowed":
    case "not_found":
      return problem.message;
    default:
      return t("somethingWentWrong");
  }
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

/** For the Check Off buttons on the riders list. `answered` is called after each one. */
export function useCheckOff(answered: () => void) {
  const { shown, phase, show, send } = useCheckIn();
  /** The one last sent, for Try Again. */
  const last = useRef<{ rideId: string; personId: string } | null>(null);

  const checkOff = async (rideId: string, personId: string) => {
    // Two questions can be up at once, and Try Again is for the one that was sent.
    if (phase.current === "sending") return;
    last.current = { rideId, personId };
    await send((communityId) => checkOffRider(rideId, personId, communityId));
    answered();
  };
  const tryAgain = () => {
    if (phase.current === "failed" && last.current) void checkOff(last.current.rideId, last.current.personId);
  };
  const close = () => {
    if (phase.current !== "sending") show(IDLE);
  };

  return { ...shown, checkOff, tryAgain, close };
}
