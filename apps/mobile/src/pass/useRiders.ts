// The riders on the rides this person drives now, held here and nowhere else, and only
// while the tab and the app are in front. It's read as the Rides tab's overview is: on
// opening, on coming back and on a pull. Draw the screen that calls this only while
// signed in and afresh for each community, which is what drops it on a lock, a sign-out
// and a community switch.
import { useCallback, useRef, useState } from "react";

import { ApiError, notAnswering } from "../api/problem";
import type { RidePassRidersResponse } from "../api/types";
import type { RidesState } from "../rides/store";
import { useSession } from "../session/SessionProvider";
import { sessionPass, sessionUsable } from "../session/store";
import { getRiders } from "./api";
import { useWhileInFront } from "./useWhileInFront";

/** `rides` is null until an answer has come. */
type Shown = { rides: RidePassRidersResponse["rides"] | null; state: RidesState };

const NOTHING: Shown = { rides: null, state: "loading" };

/** A refusal takes the list away. With no answer it stays, since the driver may still need it. */
function withFailure(before: Shown, error: unknown): Shown {
  const code = error instanceof ApiError ? error.problem.code : null;
  if (code === "not_allowed" || code === "not_found") return { rides: null, state: "unavailable" };
  return { ...before, state: code === "offline" ? "offline" : "unavailable" };
}

export function useRiders() {
  const { communityId } = useSession();
  const [{ rides, state }, setShown] = useState(NOTHING);
  /** Goes up with each request and on leaving, so an answer for before is dropped. */
  const latest = useRef(0);
  const inFront = useRef(false);

  const refresh = useCallback(async () => {
    // A return that ends at the lock waits for the unlock.
    if (!communityId || !inFront.current || !sessionUsable()) return;
    const mine = ++latest.current;
    const stillOpen = sessionPass();
    const mayShow = () => mine === latest.current && stillOpen();
    setShown((before) => (before.rides ? before : NOTHING));
    try {
      const answer: Partial<RidePassRidersResponse> | null = await getRiders(communityId);
      const listed = answer?.rides;
      // One without the list, or with a ride that has no riders list, is no answer.
      if (!Array.isArray(listed) || !listed.every((ride) => Array.isArray(ride?.riders))) throw notAnswering();
      if (mayShow()) setShown({ rides: listed, state: "ready" });
    } catch (error) {
      if (mayShow()) setShown((before) => withFailure(before, error));
    }
  }, [communityId]);

  const enter = useCallback(() => {
    inFront.current = true;
    void refresh();
  }, [refresh]);
  const leave = useCallback(() => {
    inFront.current = false;
    latest.current += 1;
    setShown(NOTHING);
  }, []);
  useWhileInFront(enter, leave);

  return { rides, state, refresh };
}
