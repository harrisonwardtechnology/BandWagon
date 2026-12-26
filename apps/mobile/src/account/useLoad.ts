// Asks the server for what a screen shows. Nothing is kept once the screen closes.
import { useCallback, useEffect, useState } from "react";

import { ApiError } from "../api/problem";
import { authedRequest } from "../session/store";

type Loaded<T> = { data: T | null; problem: "offline" | "unavailable" | null };

export function useLoad<T>(path: string) {
  const [loaded, setLoaded] = useState<Loaded<T>>({ data: null, problem: null });
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setLoaded({ data: await authedRequest<T>(path), problem: null });
    } catch (error) {
      const offline = error instanceof ApiError && error.problem.code === "offline";
      setLoaded({ data: null, problem: offline ? "offline" : "unavailable" });
    } finally {
      setLoading(false);
    }
  }, [path]);

  useEffect(() => {
    void load();
  }, [load]);

  return { ...loaded, loading, load };
}
