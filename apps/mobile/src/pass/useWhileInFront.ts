// For what the driver's side holds only while its screen and the app are in front.
import { useFocusEffect } from "expo-router";
import { useCallback } from "react";
import { AppState } from "react-native";

import { systemSheetOpen } from "../session/sheets";

/**
 * Calls `enter` when the screen comes to the front and `leave` when it goes, or when the
 * app stops being active. iOS's own question about the camera makes the app "inactive"
 * too, and that isn't leaving. Both have to be the same functions on every draw.
 */
export function useWhileInFront(enter: () => void, leave: () => void) {
  useFocusEffect(
    useCallback(() => {
      let here = true;
      const subscription = AppState.addEventListener("change", (next) => {
        if (next === "active") {
          if (here) return;
          here = true;
          enter();
        } else if (here && !(next === "inactive" && systemSheetOpen())) {
          here = false;
          leave();
        }
      });
      enter();
      return () => {
        subscription.remove();
        if (here) leave();
      };
    }, [enter, leave]),
  );
}
