// What a ride screen shows until the overview is in.
import type { RidesState } from "../../rides/store";
import { StateMessage } from "../StateScreen";
import { Busy } from "../ui";

export function RidesProblem({ state, onRetry }: { state: RidesState; onRetry: () => void }) {
  if (state === "offline" || state === "unavailable") return <StateMessage kind={state} onRetry={onRetry} />;
  return <Busy busy={state === "loading"} />;
}
