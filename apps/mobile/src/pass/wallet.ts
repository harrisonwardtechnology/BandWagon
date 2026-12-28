// Add to Apple Wallet. The server gives an address that hands over the pass once, to
// whoever opens it, so it goes straight to Safari and is kept nowhere: not in state, a
// message, a report or an error. Safari shows Apple's own sheet for adding it.
import { useCallback, useRef, useState } from "react";
import { Linking } from "react-native";

import { apiBaseUrl } from "../config";
import { useSession } from "../session/SessionProvider";
import { sessionPass } from "../session/store";
import { t } from "../strings";
import { getWalletLink } from "./api";
import { failureWords } from "./failureWords";
import { useWhileInFront } from "./useWhileInFront";

/**
 * Whether it's an https address on the server the app talks to. apiBaseUrl() is https and
 * a host alone, so with the slash after it nothing that follows can name another host.
 */
const onOurServer = (url: unknown): url is string => typeof url === "string" && url.startsWith(`${apiBaseUrl()}/`);

/**
 * Asks for one link and opens it, if `wanted` still says so by then. A refusal is thrown,
 * for its words. Nothing thrown or returned has the address in it.
 */
export async function addToWallet(
  rideId: string,
  personId: string,
  communityId: string | null,
  wanted: () => boolean,
): Promise<"opened" | "failed"> {
  const { url } = await getWalletLink(rideId, personId, communityId);
  if (!wanted() || !onOurServer(url)) return "failed";
  // What iOS says when it can't open an address repeats the address.
  return Linking.openURL(url).then(
    () => "opened" as const,
    () => "failed" as const,
  );
}

/** For the buttons on one ride's passes, one link at a time. `failure` names the pass its words are about. */
export function useAddToWallet(rideId: string) {
  const { communityId } = useSession();
  const [asking, setAsking] = useState(false);
  const [failure, setFailure] = useState<{ personId: string; words: string } | null>(null);
  /** A second tap comes before the next draw, so it looks here. */
  const out = useRef(false);
  /** Goes up on leaving, so a link that comes after is never opened. */
  const latest = useRef(0);
  const inFront = useRef(false);

  const enter = useCallback(() => {
    inFront.current = true;
  }, []);
  const leave = useCallback(() => {
    inFront.current = false;
    latest.current += 1;
    out.current = false;
    setAsking(false);
    setFailure(null);
  }, []);
  useWhileInFront(enter, leave);

  const add = async (personId: string) => {
    if (out.current || !inFront.current) return;
    out.current = true;
    setAsking(true);
    // Cleared first, so the same words are announced again.
    setFailure(null);
    const mine = latest.current;
    const stillOpen = sessionPass();
    const wanted = () => mine === latest.current && stillOpen();
    let words: string | null = null;
    try {
      if ((await addToWallet(rideId, personId, communityId, wanted)) === "failed") words = t("somethingWentWrong");
    } catch (error) {
      words = failureWords(error);
    }
    if (!wanted()) return;
    out.current = false;
    setAsking(false);
    if (words) setFailure({ personId, words });
  };

  return { add, asking, failure };
}
