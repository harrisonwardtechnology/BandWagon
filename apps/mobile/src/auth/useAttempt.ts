// One sign-in action at a time: busy while it runs, then a message if it failed.
import { useRef, useState } from "react";

import { useFailureWords } from "../reporting/useFailureWords";
import { signInMessage } from "./message";
import { PasskeyCancelled } from "./passkey";

export function useAttempt() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const running = useRef(false);
  const failureWords = useFailureWords();

  /** `explain` can give a failure its own words. Returns what failed, or null. */
  const run = async (action: () => Promise<void>, explain = signInMessage): Promise<unknown> => {
    if (running.current) return null;
    running.current = true;
    setBusy(true);
    // Cleared first, so the same message is announced again.
    setError(null);
    try {
      await action();
      return null;
    } catch (failure) {
      if (!(failure instanceof PasskeyCancelled)) setError(failureWords(failure, explain));
      return failure;
    } finally {
      running.current = false;
      setBusy(false);
    }
  };

  return { busy, error, run, clearError: () => setError(null) };
}
