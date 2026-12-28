// For buttons drawn where something else was a moment ago.
import { useEffect, useState } from "react";

const HOLD_MS = 1000;

/**
 * True from the first draw of a new `now` until a second later, so a tap meant for what
 * was there before can't press what nobody has read. What's there on the first draw of
 * all holds nothing. It's a timer and not the clock: see useNow.ts.
 */
export function useHold<T extends string | null>(now: T): boolean {
  /** The one whose buttons may be pressed. */
  const [settled, setSettled] = useState(now);
  const holding = settled !== now;
  useEffect(() => {
    if (!holding) return;
    const timer = setTimeout(() => setSettled(now), HOLD_MS);
    return () => clearTimeout(timer);
  }, [holding, now]);
  return holding;
}
