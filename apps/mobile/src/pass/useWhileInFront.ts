// For what a pass screen, the driver's or the rider's, does only while it's in front.
import { useFocusEffect } from "expo-router";
import { useCallback } from "react";
import { AppState } from "react-native";

import { systemSheetOpen } from "../session/sheets";

/** Another app, the app switcher or one of iOS's own sheets is in front. */
export const appAway = (state: string | null | undefined) => state === "inactive" || state === "background";

/**
 * Calls `enter` when the screen comes to the front and `leave` when it goes, or when the
 * app stops being active. A screen first drawn with the app away enters once it's back.
 * `interrupted` is true for the app alone, with the screen still there to come back to,
 * and leaving the screen meanwhile calls `leave` once more. iOS's own question about the
 * camera makes the app "inactive" too, and that isn't leaving. Both have to be the same
 * functions on every draw.
 */
export function useWhileInFront(enter: () => void, leave: (interrupted: boolean) => void) {
  useFocusEffect(
    useCallback(() => {
      const current = AppState.currentState;
      let here = !appAway(current) || (current === "inactive" && systemSheetOpen());
      const subscription = AppState.addEventListener("change", (next) => {
        if (next === "active") {
          if (here) return;
          here = true;
          enter();
        } else if (here && !(next === "inactive" && systemSheetOpen())) {
          here = false;
          leave(true);
        }
      });
      if (here) enter();
      return () => {
        subscription.remove();
        leave(false);
      };
    }, [enter, leave]),
  );
}
