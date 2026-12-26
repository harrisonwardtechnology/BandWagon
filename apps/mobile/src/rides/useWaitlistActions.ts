// The writes of the carpool and waitlist cards. One hook serves the whole list, so
// a refusal stays with the card it's about, and isn't lost when that card goes.
import { useState } from "react";

import { ApiError } from "../api/problem";
import type { DashboardResponse, RideOverview } from "../api/types";
import { useRides } from "./store";
import { useRideAction } from "./useRideAction";

/** Refusals that mean things have changed since the overview was read. */
const OUT_OF_DATE = ["bad_request", "not_allowed", "not_found"];

/** What one card needs to send its writes and say how they went. */
export type Line = {
  /** A write is out, from this card or any other. */
  busy: boolean;
  /** It's this card's. */
  sending: boolean;
  /** Why this card's last write was refused. */
  words: string | null;
  /** `action` and `body` are what useRideAction() takes. */
  send(action: string, body: unknown, call: (key: string, communityId: string | null) => Promise<DashboardResponse>): void;
};

export function useWaitlistActions(waitlists: RideOverview["waitlists"]) {
  const { run, busy, words } = useRideAction();
  const { refresh } = useRides();
  /** The card that last sent, by its ride's or entry's ID, and the offer that card showed then. */
  const [last, setLast] = useState<{ id: string; offer: string | null } | null>(null);

  // Words about one offer of a seat are wrong under the next, so they go for good.
  const offered = waitlists.find((entry) => entry.id === last?.id)?.standbyOfferExpiresAt;
  if (last && offered && offered !== last.offer) setLast(null);

  const at = (id: string, offer: string | null = null): Line => ({
    busy,
    sending: busy && last?.id === id,
    words: last?.id === id ? words : null,
    send: async (action, body, call) => {
      setLast({ id, offer });
      let code = "";
      await run(action, body, (key, communityId) =>
        call(key, communityId).catch((error) => {
          if (error instanceof ApiError) code = error.problem.code;
          throw error;
        }),
      );
      if (OUT_OF_DATE.includes(code)) void refresh();
    },
  });

  /** The last refusal, when none of these cards is the one it was for. */
  const goneWords = (ids: string[]) => (last && !ids.includes(last.id) ? words : null);

  return { at, goneWords };
}
