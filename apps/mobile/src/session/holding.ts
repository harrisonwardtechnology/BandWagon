// Whether the screen in front is holding itself open, because leaving it now would lose
// what came of something it sent. A tapped alert waits for that too.
import { useEffect, useSyncExternalStore } from "react";

let holding = 0;
const watchers = new Set<() => void>();

function count(change: number) {
  holding += change;
  watchers.forEach((watcher) => watcher());
}

function watch(watcher: () => void) {
  watchers.add(watcher);
  return () => void watchers.delete(watcher);
}

const isHeld = () => holding > 0;

/** Call it in a screen that takes its ways back away while `on`. It lets go when the screen closes. */
export function useHoldOpen(on: boolean) {
  useEffect(() => {
    if (!on) return;
    count(1);
    return () => count(-1);
  }, [on]);
}

export const useHeldOpen = () => useSyncExternalStore(watch, isHeld);
