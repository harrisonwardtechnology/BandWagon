// One write at a time from a screen: busy while it runs, words if it fails, and a
// key that makes trying it again safe. docs/API-V1.md, "Sending a Write Again".
import { useRef, useState } from "react";

import { actionMessage } from "../account/message";
import { sha256 } from "../integrity/payload";
import { useFailureWords } from "../reporting/useFailureWords";
import { useSession } from "../session/SessionProvider";
import { authedRequest, sessionPass } from "../session/store";

const KEY_CHARACTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_-";

/**
 * Tells one tap from another. It isn't a credential: the server only looks at it
 * after the sign-in token and only for that account, so Math.random is enough.
 */
const newKey = () =>
  Array.from({ length: 32 }, () => KEY_CHARACTERS[Math.floor(Math.random() * KEY_CHARACTERS.length)]).join("");

/** Enough to see that a body changed, without keeping an address or a note somebody typed. */
const fingerprint = (body: unknown) => sha256(new TextEncoder().encode(JSON.stringify(body) ?? "")).join();

/** A write waits longer than a read, because giving up doesn't stop the server from making it. */
const WRITE_TIMEOUT_MS = 30_000;

/** Sends one write with the key that run() gave. */
export function safeWrite<T>(method: "POST" | "PUT" | "DELETE", path: string, key: string, body?: unknown): Promise<T> {
  return authedRequest<T>(path, { method, body, headers: { "Idempotency-Key": key }, timeoutMs: WRITE_TIMEOUT_MS });
}

/** "dropped" is for an end nobody may see: the app locked, signed out or changed community first. */
export type Outcome = "done" | "failed" | "dropped" | "busy";

export function useKeyedAction() {
  const { communityId } = useSession();
  const onScreen = useRef(communityId);
  onScreen.current = communityId;
  const failureWords = useFailureWords();
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<{ communityId: string | null; words: string } | null>(null);
  const running = useRef(false);
  /** The key of each action that hasn't worked yet. */
  const unfinished = useRef(new Map<string, { body: string; key: string }>());

  /**
   * `action` names what is done and to what, such as "offer:" and the request's ID.
   * `body` is what `call` sends. `done` gets the answer, unless it's dropped.
   */
  const run = async <T,>(
    action: string,
    body: unknown,
    call: (key: string) => Promise<T>,
    done: (answer: T) => void,
  ): Promise<Outcome> => {
    if (running.current) return "busy";
    running.current = true;
    const stillOpen = sessionPass();
    const mayShow = () => stillOpen() && onScreen.current === communityId;

    const name = JSON.stringify([communityId, action]);
    const sending = fingerprint(body);
    const before = unfinished.current.get(name);
    const key = before?.body === sending ? before.key : newKey();
    unfinished.current.set(name, { body: sending, key });

    setBusy(true);
    // Cleared first, so the same words are announced again.
    setFailure(null);
    try {
      const answer = await call(key);
      unfinished.current.delete(name);
      if (!mayShow()) return "dropped";
      done(answer);
      return "done";
    } catch (error) {
      if (!mayShow()) return "dropped";
      setFailure({ communityId, words: failureWords(error, actionMessage) });
      return "failed";
    } finally {
      running.current = false;
      setBusy(false);
    }
  };

  return { run, busy, words: failure?.communityId === communityId ? failure.words : null };
}
