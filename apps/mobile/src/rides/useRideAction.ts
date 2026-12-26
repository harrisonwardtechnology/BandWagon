// Everything a person does to a ride goes through here. The server answers each
// ride write with the whole overview, and that's what the screens then show.
import type { DashboardResponse } from "../api/types";
import { useSession } from "../session/SessionProvider";
import { putOverview, refreshRides } from "./store";
import { useKeyedAction } from "./useKeyedAction";

export function useRideAction() {
  const { communityId } = useSession();
  const { run: send, busy, words } = useKeyedAction();

  /**
   * `action` names what is done and to what, and `body` is what `call` sends with
   * its key and community. True means it worked and the screens show it. False means
   * it failed, one is still running on any screen, or the app locked or changed community first.
   */
  const run = async (
    action: string,
    body: unknown,
    call: (key: string, communityId: string | null) => Promise<DashboardResponse>,
  ): Promise<boolean> => {
    const outcome = await send(action, body, call, ({ dashboard }) => putOverview(communityId, dashboard));
    // After an unlock, the overview may have been read before this write was made.
    if (outcome === "dropped") void refreshRides(communityId);
    return outcome === "done";
  };

  return { run, busy, words };
}
