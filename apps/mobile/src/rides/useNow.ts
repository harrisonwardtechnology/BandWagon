// The phone's clock, for a screen to read as it draws. A redraw reads it again, and
// coming to the front or leaving it is a redraw.
import { useIsFocused } from "expo-router";

export function useNow(): number {
  // The React Compiler caches a bare Date.now() for as long as a screen is up.
  "use no memo";
  useIsFocused();
  return Date.now();
}
