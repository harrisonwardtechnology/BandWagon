// The passes for one ride, held here and nowhere else, and only until the screen is
// left. A code checks its rider in when the ride's own driver scans it, and only then.
// Leaving drops it, and an answer that comes too late is dropped too. An interruption,
// such as Control Center, isn't leaving: nothing is given out to draw meanwhile, but the
// pass is held, since a phone with no signal couldn't read it again. Draw the screen that
// calls this only while signed in and afresh for each community and ride, which is what
// drops it on a lock, a sign-out and a community switch.
import { useFocusEffect } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { AppState } from "react-native";

import { ApiError, notAnswering } from "../api/problem";
import type { RidePassesResponse, RidePassesStatusResponse } from "../api/types";
import { isOver } from "../rides/format";
import { useSession } from "../session/SessionProvider";
import { sessionPass, sessionUsable } from "../session/store";
import { getPasses, getPassesStatus } from "./api";
import { appAway } from "./useWhileInFront";

const WATCH_EVERY_MS = 5000;

/** How the last answer went. "refused" comes with the server's words. */
export type PassesState = "loading" | "ready" | "offline" | "unavailable" | "refused";

type Shown = { held: RidePassesResponse | null; state: PassesState; words: string | null };

const NOTHING: Shown = { held: null, state: "loading", words: null };

/** An answer, once it has the ride and the list the screen draws from. One without them is no answer. */
function whole<T extends RidePassesStatusResponse>(answer: T | null): T {
  if (!answer?.ride || !Array.isArray(answer.passes)) throw notAnswering();
  return answer;
}

/** Whether a pass can still be used: somebody isn't in yet, and the ride isn't over. */
export const passesLeft = ({ ride, passes }: RidePassesStatusResponse) =>
  !isOver(ride) && passes.some(({ checkedInAt }) => !checkedInAt);

/**
 * What's held, brought up to date. A pass that's used or whose ride is over loses its
 * code and picture here. The riders in `gone` are taken out: the status left them out,
 * so this person may not be able to show their pass now.
 */
function withStatus(held: RidePassesResponse, { ride, passes }: RidePassesStatusResponse, gone: string[]): RidePassesResponse {
  const over = isOver(ride);
  return {
    ...held,
    ride: { ...held.ride, status: ride.status },
    passes: held.passes
      .filter(({ personId }) => !gone.includes(personId))
      .map((pass) => {
        const { checkedInAt } = passes.find(({ personId }) => personId === pass.personId) ?? pass;
        return checkedInAt || over ? { ...pass, checkedInAt, code: null, qr: null } : { ...pass, checkedInAt };
      }),
  };
}

/** A refusal takes the passes away. With no answer they stay, since a driver can scan one with this phone offline. */
function withFailure(before: Shown, error: unknown): Shown {
  const problem = error instanceof ApiError ? error.problem : null;
  if (problem?.code === "not_allowed" || problem?.code === "not_found") {
    return { held: null, state: "refused", words: problem.message };
  }
  return { ...before, state: problem?.code === "offline" ? "offline" : "unavailable", words: null };
}

export function usePasses(rideId: string) {
  const { communityId } = useSession();
  const [shown, setShown] = useState(NOTHING);
  const [away, setAway] = useState(false);
  // Nothing to draw while away, so the app switcher's picture never has a code under the cover.
  const { held, state, words } = away ? NOTHING : shown;
  /** Goes up with each request and on leaving, so an answer for before is dropped. */
  const latest = useRef(0);
  const asking = useRef(false);
  /** The ride's status as last heard, so one change reads the passes again once. */
  const heard = useRef<RidePassesResponse["ride"]["status"] | null>(null);
  /** The riders the passes named, and which of them the last status left out. Each one newly left out reads the passes again once too. */
  const named = useRef<string[]>([]);
  const leftOut = useRef<string[]>([]);

  const ask = useCallback(async <T>(call: () => Promise<T>, show: (answer: T) => void) => {
    const mine = ++latest.current;
    const stillOpen = sessionPass();
    const mayShow = () => mine === latest.current && stillOpen();
    asking.current = true;
    try {
      const answer = await call();
      if (mayShow()) show(answer);
    } catch (error) {
      if (mayShow()) setShown((before) => withFailure(before, error));
    }
    if (mine === latest.current) asking.current = false;
  }, []);

  const refresh = useCallback(async () => {
    // A return that ends at the lock waits for the unlock.
    if (!sessionUsable()) return;
    setShown((before) => (before.held ? before : NOTHING));
    await ask(
      async () => whole(await getPasses(rideId, communityId)),
      (answer) => {
        heard.current = answer.ride.status;
        named.current = answer.passes.map(({ personId }) => personId);
        setShown({ held: answer, state: "ready", words: null });
      },
    );
  }, [ask, rideId, communityId]);

  const look = useCallback(
    () =>
      ask(
        async () => whole(await getPassesStatus(rideId, communityId)),
        (answer) => {
          const changed = answer.ride.status !== heard.current;
          heard.current = answer.ride.status;
          const missing = named.current.filter((id) => !answer.passes.some(({ personId }) => personId === id));
          const gone = missing.filter((id) => !leftOut.current.includes(id));
          leftOut.current = missing;
          setShown((before) => {
            if (!before.held) return before;
            const held = withStatus(before.held, answer, gone);
            // Only the passes themselves can say there are none.
            return held.passes.length ? { held, state: "ready", words: null } : NOTHING;
          });
          // The last check-in can move the ride on too, and then there's no code left to read.
          if (gone.length || (changed && passesLeft(answer))) void refresh();
        },
      ),
    [ask, refresh, rideId, communityId],
  );

  useFocusEffect(
    useCallback(() => {
      /** What's still out is for before. */
      const stop = () => {
        latest.current += 1;
        asking.current = false;
      };
      // Another community can be opened while the app is away.
      let gone = appAway(AppState.currentState);
      setAway(gone);
      const subscription = AppState.addEventListener("change", (next) => {
        if (next !== "active") {
          gone = true;
          stop();
          setAway(true);
        } else if (gone) {
          gone = false;
          // Away long enough to lock. The session hears of it first.
          if (!sessionUsable()) setShown(NOTHING);
          setAway(false);
          void refresh();
        }
      });
      if (!gone) void refresh();
      return () => {
        subscription.remove();
        stop();
        setShown(NOTHING);
      };
    }, [refresh]),
  );

  // Leaving empties `held`, and so does being away, so that stops this too.
  const watching = held !== null && passesLeft(held);
  useEffect(() => {
    if (!watching) return;
    const timer = setInterval(() => {
      if (!asking.current) void look();
    }, WATCH_EVERY_MS);
    return () => clearInterval(timer);
  }, [watching, look]);

  return {
    state,
    words,
    ride: held?.ride ?? null,
    passes: held?.passes ?? [],
    walletReady: held?.walletReady ?? false,
    refresh,
  };
}
