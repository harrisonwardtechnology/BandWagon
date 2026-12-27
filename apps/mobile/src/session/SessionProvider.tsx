// The one place a screen learns who is signed in.
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { AppState } from "react-native";

import { removeExport } from "../account/export";
import { turnOffAlertsForSignOut } from "../alerts/sync";
import { stopAlertsHere } from "../alerts/token";
import { request } from "../api/client";
import { ApiError } from "../api/problem";
import type { Account, Community, SessionResponse } from "../api/types";
import { clearIfFreshInstall } from "./freshInstall";
import { LOCK_AFTER_MS, lockEnabled, lockIsOn, unlock as askToUnlock } from "./lock";
import {
  authedRequest,
  clearToken,
  clearTokenIfCurrent,
  endSessionPass,
  onSignedOut,
  readLastCommunity,
  readToken,
  saveLastCommunity,
  saveToken,
  sessionRequest,
  setRequestCommunity,
  setSessionUsable,
  tellAccountChange,
} from "./store";

type State = {
  status: "loading" | "signedOut" | "signedIn" | "locked";
  account: Account | null;
  communities: Community[];
  communityId: string | null;
  /** Why loading stopped. The token is kept, and retry() tries again. */
  problem: "offline" | "unavailable" | null;
};

export type Session = State & {
  /**
   * The person signed out here and the server couldn't be told, so it still has this phone
   * signed in. In memory only, until the next sign-in or the next start.
   */
  signOutUnheard: boolean;
  /** Rejects only when the token can't be saved. */
  signIn(token: string): Promise<void>;
  /** Always signs out. Rejects only when the token can't be removed from the Keychain. */
  signOut(): Promise<void>;
  pickCommunity(id: string): void;
  unlock(): Promise<boolean>;
  retry(): Promise<void>;
  /**
   * Asks again who this is and which communities they're in, with the signed-in
   * screens left up. Rejects if the server can't answer, and nothing changes.
   */
  reload(): Promise<void>;
};

const SIGNED_OUT: State = { status: "signedOut", account: null, communities: [], communityId: null, problem: null };
const LOADING: State = { ...SIGNED_OUT, status: "loading" };

const SessionContext = createContext<Session | null>(null);

export function useSession(): Session {
  const session = useContext(SessionContext);
  if (!session) throw new Error("useSession() needs a SessionProvider above it");
  return session;
}

export function SessionProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<State>(LOADING);
  const [signOutUnheard, setSignOutUnheard] = useState(false);
  // Goes up whenever who is signed in changes, so a slow answer for before is dropped.
  const latest = useRef(0);
  const status = useRef(state.status);
  status.current = state.status;
  // When the app stopped being in front, and when it's known to have gone to the background.
  const inactiveAt = useRef<number | null>(null);
  const leftAt = useRef<number | null>(null);

  const showSignedOut = useCallback(() => {
    // Every way a sign-in ends on this phone comes through here, some with nothing said to the server.
    void stopAlertsHere();
    latest.current += 1;
    setSessionUsable(false);
    endSessionPass();
    tellAccountChange();
    setRequestCommunity(null);
    setState(SIGNED_OUT);
  }, []);

  const load = useCallback(async () => {
    const mine = ++latest.current;
    setSessionUsable(false);
    tellAccountChange();
    setState(LOADING);
    try {
      const session = await sessionRequest<SessionResponse>("/api/v1/session");
      const last = await readLastCommunity().catch(() => null);
      if (mine !== latest.current) return;
      const { person, communities } = session;
      const communityId = (communities.find((c) => c.id === last) ?? communities[0])?.id ?? null;
      setRequestCommunity(communityId);
      setSessionUsable(true);
      setSignOutUnheard(false);
      setState({ status: "signedIn", account: person, communities, communityId, problem: null });
    } catch (error) {
      if (mine !== latest.current) return;
      // Anything that isn't an ApiError came from the phone itself, such as the Keychain.
      if (!(error instanceof ApiError) || error.problem.code === "not_signed_in") return showSignedOut();
      setState({ ...LOADING, problem: error.problem.code === "offline" ? "offline" : "unavailable" });
    }
  }, [showSignedOut]);

  const reload = useCallback(async () => {
    const mine = latest.current;
    const { person, communities } = await authedRequest<SessionResponse>("/api/v1/session");
    if (mine !== latest.current) return;
    setState((before) => {
      // Stay on the community on screen unless the person has left it.
      const communityId = (communities.find((c) => c.id === before.communityId) ?? communities[0])?.id ?? null;
      setRequestCommunity(communityId);
      return { ...before, account: person, communities, communityId };
    });
  }, []);

  useEffect(() => {
    const stopListening = onSignedOut(showSignedOut);
    const start = async () => {
      const mine = ++latest.current;
      // A reinstall starts clean, before anything is read.
      await clearIfFreshInstall();
      try {
        removeExport();
      } catch {
        // Nothing to do here: the next download replaces the file and removes it.
      }
      // Read even when signed out, so a later sign-in locks too.
      // If it can't be read, stay locked rather than show the account.
      const locked = await lockEnabled().catch(() => true);
      const token = await readToken().catch(() => null);
      if (mine !== latest.current) return;
      if (!token) return showSignedOut();
      if (locked) setState({ ...SIGNED_OUT, status: "locked" });
      else await load();
    };
    void start();
    return stopListening;
  }, [load, showSignedOut]);

  // Locks when the person comes back after being away. A short "inactive" alone, such
  // as a system sheet or a glance at the app switcher, isn't being away. Its time still
  // counts: iOS can stop the app before "background" is heard, so that comes late or never.
  useEffect(() => {
    const subscription = AppState.addEventListener("change", (next) => {
      if (next === "inactive") inactiveAt.current ??= Date.now();
      if (next === "background") leftAt.current ??= inactiveAt.current ?? Date.now();
      if (next !== "active") return;
      const since = leftAt.current ?? inactiveAt.current;
      leftAt.current = inactiveAt.current = null;
      if (since === null) return;
      const away = Date.now() - since;
      // A clock set back while away counts as long enough.
      if (!lockIsOn() || (away >= 0 && away < LOCK_AFTER_MS)) return;
      setSessionUsable(false);
      endSessionPass();
      // A session still loading is dropped, and loaded again after unlocking.
      if (status.current === "loading") latest.current += 1;
      setState((before) => {
        if (before.status === "signedIn") return { ...before, status: "locked" };
        return before.status === "loading" ? { ...SIGNED_OUT, status: "locked" } : before;
      });
    });
    return () => subscription.remove();
  }, []);

  const signIn = async (token: string) => {
    try {
      await saveToken(token);
    } catch (error) {
      await clearToken().catch(() => {});
      showSignedOut();
      throw error;
    }
    await load();
  };

  const signOut = async () => {
    const mine = ++latest.current;
    const token = await readToken().catch(readToken).catch(() => null);
    // While the token still works. It takes 5 seconds at most and never fails.
    await turnOffAlertsForSignOut();
    // The phone signs out whether or not the server hears about it.
    // It names the token read above, because somebody else may have signed in by now.
    let unheard = false;
    if (token) {
      await request("/api/v1/session", { method: "DELETE", token }).catch((error: unknown) => {
        // A refused token means the server had ended the session already.
        unheard = !(error instanceof ApiError && error.problem.code === "not_signed_in");
      });
    }

    let cleared = true;
    let failure: unknown = null;
    try {
      if (token) cleared = await clearTokenIfCurrent(token);
      else await clearToken();
    } catch {
      await clearToken().catch((error: unknown) => {
        failure = error;
      });
    }
    // If the token had gone already, the server had refused it or somebody else has signed in.
    if (cleared && unheard) setSignOutUnheard(true);
    // With the token gone, anything loaded while the server was answering has to go too.
    if (cleared || mine === latest.current) showSignedOut();
    if (failure) throw failure;
  };

  const pickCommunity = (id: string) => {
    if (!state.communities.some((c) => c.id === id)) return;
    setRequestCommunity(id);
    setState((before) => ({ ...before, communityId: id }));
    // Only remembering it can fail, and then the next start picks the first one.
    saveLastCommunity(id).catch(() => {});
  };

  const unlock = async () => {
    if (state.status !== "locked") return true;
    const mine = latest.current;
    const unlocked = await askToUnlock().catch(() => false);
    if (unlocked && mine === latest.current) {
      // However long the Face ID prompt was up, it was just answered.
      leftAt.current = inactiveAt.current = null;
      // Locked while signed in: what was on screen is still there underneath.
      if (state.account) {
        setSessionUsable(true);
        setState((before) => (before.status === "locked" ? { ...before, status: "signedIn" } : before));
      } else await load();
    }
    return unlocked;
  };

  const retry = async () => {
    if (state.problem) await load();
  };

  return (
    <SessionContext.Provider value={{ ...state, signOutUnheard, signIn, signOut, pickCommunity, unlock, retry, reload }}>
      {children}
    </SessionContext.Provider>
  );
}
