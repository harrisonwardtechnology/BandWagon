// Asks the server for what a screen shows. Nothing is kept once the screen closes.
import { useFocusEffect } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";

import { ApiError } from "../api/problem";
import { authedRequest } from "../session/store";

type Loaded<T> = { data: T | null; problem: "offline" | "unavailable" | null };

/**
 * With `onFocus` it asks each time the screen comes to the front, for a screen that
 * another one changes. A null `path` asks for nothing.
 */
export function useLoad<T>(path: string | null, { onFocus = false } = {}) {
  const [loaded, setLoaded] = useState<Loaded<T>>({ data: null, problem: null });
  const [loading, setLoading] = useState(path !== null);
  /** Goes up whenever a read that's still out has become too old to show. */
  const latest = useRef(0);

  const load = useCallback(async () => {
    if (path === null) return;
    const mine = ++latest.current;
    setLoading(true);
    let next: Loaded<T>;
    try {
      next = { data: await authedRequest<T>(path), problem: null };
    } catch (error) {
      const offline = error instanceof ApiError && error.problem.code === "offline";
      next = { data: null, problem: offline ? "offline" : "unavailable" };
    }
    if (mine !== latest.current) return;
    setLoaded(next);
    setLoading(false);
  }, [path]);

  /** Shows what a write answered with. */
  const put = useCallback((data: T) => {
    latest.current += 1;
    setLoaded({ data, problem: null });
    setLoading(false);
  }, []);

  useEffect(() => {
    if (!onFocus) void load();
  }, [load, onFocus]);
  useFocusEffect(
    useCallback(() => {
      if (onFocus) void load();
    }, [load, onFocus]),
  );

  return { ...loaded, loading, load, put };
}
