// The passes for one ride, held here and nowhere else, and only while the screen and
// the app are in front. Whoever holds a code can be checked in with it, so leaving
// drops it, and an answer that comes too late is dropped too. Draw the screen that
// calls this only while signed in and afresh for each community and ride, which is
// what drops it on a lock, a sign-out and a community switch.
import { useFocusEffect } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { AppState } from "react-native";

import { ApiError } from "../api/problem";
import type { RidePassesResponse, RidePassesStatusResponse } from "../api/types";
import { isOver } from "../rides/format";
import { useSession } from "../session/SessionProvider";
import { sessionPass, sessionUsable } from "../session/store";
import { getPasses, getPassesStatus } from "./api";

const WATCH_EVERY_MS = 5000;

/** How the last answer went. "refused" comes with the server's words. */
export type PassesState = "loading" | "ready" | "offline" | "unavailable" | "refused";

type Shown = { held: RidePassesResponse | null; state: PassesState; words: string | null };

const NOTHING: Shown = { held: null, state: "loading", words: null };

/** Whether a pass can still be used: somebody isn't in yet, and the ride isn't over. */
export const passesLeft = ({ ride, passes }: RidePassesStatusResponse) =>
  !isOver(ride) && passes.some(({ checkedInAt }) => !checkedInAt);

/** What's held, brought up to date. A pass that's used or whose ride is over loses its code and picture here. */
function withStatus(held: RidePassesResponse, { ride, passes }: RidePassesStatusResponse): RidePassesResponse {
  const over = isOver(ride);
  return {
    ...held,
    ride: { ...held.ride, status: ride.status },
    passes: held.passes.flatMap((pass) => {
      const now = passes.find(({ personId }) => personId === pass.personId);
      // A rider who isn't named anymore is one whose pass this person may not show.
      if (!now) return [];
      const { checkedInAt } = now;
      return [checkedInAt || over ? { ...pass, checkedInAt, code: null, qr: null } : { ...pass, checkedInAt }];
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
  const [{ held, state, words }, setShown] = useState(NOTHING);
  /** Goes up with each request and on leaving, so an answer for before is dropped. */
  const latest = useRef(0);
  const asking = useRef(false);
  /** The ride's status as last heard, so one change reads the passes again once. */
  const heard = useRef<RidePassesResponse["ride"]["status"] | null>(null);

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
      () => getPasses(rideId, communityId),
      (answer) => {
        heard.current = answer.ride.status;
        setShown({ held: answer, state: "ready", words: null });
      },
    );
  }, [ask, rideId, communityId]);

  const look = useCallback(
    () =>
      ask(
        () => getPassesStatus(rideId, communityId),
        (answer) => {
          const changed = answer.ride.status !== heard.current;
          heard.current = answer.ride.status;
          setShown((before) =>
            before.held ? { held: withStatus(before.held, answer), state: "ready", words: null } : before,
          );
          // The last check-in can move the ride on too, and then there's no code left to read.
          if (changed && passesLeft(answer)) void refresh();
        },
      ),
    [ask, refresh, rideId, communityId],
  );

  useFocusEffect(
    useCallback(() => {
      let away = false;
      const leave = () => {
        latest.current += 1;
        asking.current = false;
        setShown(NOTHING);
      };
      // With the lock on or off, so the app switcher's picture never has a code.
      const subscription = AppState.addEventListener("change", (next) => {
        if (next !== "active") {
          away = true;
          leave();
        } else if (away) {
          away = false;
          void refresh();
        }
      });
      void refresh();
      return () => {
        subscription.remove();
        leave();
      };
    }, [refresh]),
  );

  // Leaving empties `held`, so that stops this too.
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
