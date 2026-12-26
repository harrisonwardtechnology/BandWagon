// One write at a time for a community: busy while it runs, words if it fails, and a
// key that makes trying it again safe. docs/API-V1.md, "Sending a Write Again".
import { useRef, useState, useSyncExternalStore } from "react";

import { actionMessage } from "../account/message";
import { sha256 } from "../integrity/payload";
import { useFailureWords } from "../reporting/useFailureWords";
import { useSession } from "../session/SessionProvider";
import { authedRequest, onAccountChange, sessionPass } from "../session/store";

const KEY_CHARACTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_-";

/**
 * Tells one tap from another. It isn't a credential: the server only looks at it
 * after the sign-in token and only for that account, so Math.random is enough.
 */
export const newKey = () =>
  Array.from({ length: 32 }, () => KEY_CHARACTERS[Math.floor(Math.random() * KEY_CHARACTERS.length)]).join("");

/** Enough to see that a body changed, without keeping an address or a note somebody typed. */
const fingerprint = (body: unknown) => sha256(new TextEncoder().encode(JSON.stringify(body) ?? "")).join();

/** A write waits longer than a read, because giving up doesn't stop the server from making it. */
const WRITE_TIMEOUT_MS = 30_000;

/** Sends one write with the key and the community that run() gave. */
export function safeWrite<T>(
  method: "POST" | "PUT" | "DELETE",
  path: string,
  key: string,
  communityId: string | null,
  body?: unknown,
): Promise<T> {
  return authedRequest<T>(path, {
    method,
    body,
    organizationId: communityId ?? undefined,
    headers: { "Idempotency-Key": key },
    timeoutMs: WRITE_TIMEOUT_MS,
  });
}

/** What every screen shares about one community's writes, so closing a form or opening a second one can't send a write twice. */
type Writes = {
  running: boolean;
  /** The key of each action that hasn't worked yet, and the fingerprint of what it sent. Nothing personal. */
  unfinished: Map<string, { body: string; key: string }>;
};

let communities = new Map<string | null, Writes>();
const readers = new Set<() => void>();
const tellReaders = () => readers.forEach((reader) => reader());

function subscribe(reader: () => void) {
  readers.add(reader);
  return () => void readers.delete(reader);
}

function writesFor(communityId: string | null): Writes {
  const found = communities.get(communityId) ?? { running: false, unfinished: new Map() };
  communities.set(communityId, found);
  return found;
}

// A lock keeps them, so a write it cut off can be tried again safely. One still
// out for the last account goes on holding its own Writes, which nobody reads now.
onAccountChange(() => {
  communities = new Map();
  tellReaders();
});

/** "dropped" is for an end nobody may see: the app locked, signed out or changed community first. */
export type Outcome = "done" | "failed" | "dropped" | "busy";

type Failure = { communityId: string | null; words: string; stillOpen: () => boolean };

export function useKeyedAction() {
  const { communityId } = useSession();
  const onScreen = useRef(communityId);
  onScreen.current = communityId;
  const failureWords = useFailureWords();
  /** True on every screen while any of them has a write out for this community. */
  const busy = useSyncExternalStore(subscribe, () => communities.get(communityId)?.running ?? false);
  const [failure, setFailure] = useState<Failure | null>(null);

  /**
   * `action` names what is done and to what, such as "offer:" and the request's ID.
   * `body` is what `call` sends. `done` gets the answer, unless it's dropped.
   */
  const run = async <T,>(
    action: string,
    body: unknown,
    call: (key: string, communityId: string | null) => Promise<T>,
    done: (answer: T) => void,
  ): Promise<Outcome> => {
    const writes = writesFor(communityId);
    if (writes.running) return "busy";
    writes.running = true;
    tellReaders();
    const stillOpen = sessionPass();
    const mayShow = () => stillOpen() && onScreen.current === communityId;
    // Cleared first, so the same words are announced again.
    setFailure(null);
    try {
      const sending = fingerprint(body);
      const before = writes.unfinished.get(action);
      const key = before?.body === sending ? before.key : newKey();
      writes.unfinished.set(action, { body: sending, key });

      const answer = await call(key, communityId);
      // This answer shows what is true now, so a later tap on anything is a new one.
      // With an old key the server would do nothing and still say it worked.
      writes.unfinished.clear();
      if (!mayShow()) return "dropped";
      done(answer);
      return "done";
    } catch (error) {
      if (!mayShow()) return "dropped";
      setFailure({ communityId, words: failureWords(error, actionMessage), stillOpen });
      return "failed";
    } finally {
      writes.running = false;
      tellReaders();
    }
  };

  // Words from before a lock are about a screen that has been read again since.
  const words = failure?.communityId === communityId && failure.stillOpen() ? failure.words : null;
  return { run, busy, words };
}
