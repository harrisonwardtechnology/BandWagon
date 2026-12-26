// Asks the server for what a screen shows. Nothing is kept once the screen closes.
import { useFocusEffect } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";

import { ApiError } from "../api/problem";
import { authedRequest } from "../session/store";

type Loaded<T> = { data: T | null; problem: "offline" | "unavailable" | null };

/**
 * `source` is a path, or a function that asks, which has to be the same one on every
 * draw. Null asks for nothing. With `onFocus` it asks each time the screen comes to
 * the front, for a screen that another one changes.
 */
export function useLoad<T>(source: string | (() => Promise<T>) | null, { onFocus = false } = {}) {
  const [loaded, setLoaded] = useState<Loaded<T>>({ data: null, problem: null });
  const [loading, setLoading] = useState(source !== null);
  /** Goes up whenever a read that's still out has become too old to show. */
  const latest = useRef(0);

  const load = useCallback(async () => {
    if (source === null) return;
    const mine = ++latest.current;
    setLoading(true);
    let next: Loaded<T>;
    try {
      next = { data: await (typeof source === "string" ? authedRequest<T>(source) : source()), problem: null };
    } catch (error) {
      const offline = error instanceof ApiError && error.problem.code === "offline";
      next = { data: null, problem: offline ? "offline" : "unavailable" };
    }
    if (mine !== latest.current) return;
    setLoaded(next);
    setLoading(false);
  }, [source]);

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
