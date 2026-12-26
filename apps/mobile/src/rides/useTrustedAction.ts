// A write about trusted adults. These answer with the trusted adults lists and not
// the ride overview, so the overview is read again: who the person may ask for a
// ride for can have changed.
import type { TrustedAdultsResponse } from "../api/types";
import { useSession } from "../session/SessionProvider";
import { refreshRides } from "./store";
import { useKeyedAction } from "./useKeyedAction";

export function useTrustedAction() {
  const { communityId } = useSession();
  const { run: send, busy, words } = useKeyedAction();

  /** As useKeyedAction()'s run(). `done` isn't called after a lock or for another community. */
  const run = async <T extends TrustedAdultsResponse>(
    action: string,
    body: unknown,
    call: (key: string, communityId: string | null) => Promise<T>,
    done: (answer: T) => void,
  ) => {
    const outcome = await send(action, body, call, done);
    if (outcome === "done" || outcome === "dropped") void refreshRides(communityId);
    return outcome;
  };

  return { run, busy, words };
}
