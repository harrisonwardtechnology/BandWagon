// Asks for the session again, for a community joined or left since the app opened.
import { useCallback, useState } from "react";

import { ApiError } from "../api/problem";
import { useSession } from "./SessionProvider";

export function useCommunityCheck() {
  const { reload } = useSession();
  const [checking, setChecking] = useState(false);
  const [problem, setProblem] = useState<"offline" | "unavailable" | null>(null);
  const check = useCallback(async () => {
    setChecking(true);
    try {
      await reload();
      setProblem(null);
    } catch (error) {
      setProblem(error instanceof ApiError && error.problem.code === "offline" ? "offline" : "unavailable");
    } finally {
      setChecking(false);
    }
  }, [reload]);
  return { checking, problem, check: () => void check() };
}
