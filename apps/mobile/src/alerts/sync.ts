// Keeps the server in step with this iPhone: it has the phone's current token while
// alerts are allowed and switched on, and none otherwise. Everything here is in memory
// only, and it's dropped on sign-out. Nothing here asks for permission.
import { useEffect } from "react";
import { AppState } from "react-native";

import type { PushTokenBody } from "../api/types";
import { onAccountChange, onSessionOpened, sessionRequest, sessionUsable } from "../session/store";
import { clearServerToken, PUSH_TOKEN_PATH, setServerToken } from "./api";
import { alertPermission } from "./permission";
import { deviceToken, onDeviceToken, pushEnvironment } from "./token";

const SIGN_OUT_WAIT_MS = 5_000;

/** What the server should have for this phone: a token, or none. */
type Wanted = PushTokenBody | "none";

const fresh = {
  /** What the server last took from this phone in this session. Null until it has. */
  taken: null as Wanted | null,
  /** The newest token Apple gave. */
  token: null as string | null,
  switchedOn: true,
  signingOut: false,
};
let session = { ...fresh };
/** Goes up with every check, so a slower one from before is dropped. */
let latest = 0;
let sending: Promise<void> = Promise.resolve();

onAccountChange(() => {
  latest += 1;
  session = { ...fresh };
});

function same(a: Wanted | null, b: Wanted): boolean {
  if (a === null || a === "none" || b === "none") return a === b;
  return a.token === b.token && a.environment === b.environment;
}

/** Null when there's nothing to tell the server. */
async function wanted(given?: string): Promise<Wanted | null> {
  const about = session;
  const permission = await alertPermission();
  if (permission === "notAsked") return null;
  if (permission === "denied" || !about.switchedOn) return "none";
  const environment = await pushEnvironment();
  if (environment === "unknown") return null;
  const token = given ?? (await deviceToken());
  if (!token) return null;
  about.token = token;
  return { token, environment };
}

/** One at a time, so the server hears a change of mind in the right order. */
function send(what: Wanted, mine: number): Promise<void> {
  sending = sending.then(async () => {
    const about = session;
    if (mine !== latest || about.signingOut || same(about.taken, what)) return;
    try {
      await (what === "none" ? clearServerToken() : setServerToken(what));
      about.taken = what;
    } catch {
      // The server may have taken it before the answer was lost, so what it has isn't
      // known any more. The next check sends again.
      about.taken = null;
    }
  });
  return sending;
}

async function check(given?: string): Promise<void> {
  if (!sessionUsable() || session.signingOut) return;
  const mine = ++latest;
  const what = await wanted(given).catch(() => null);
  if (what && mine === latest) await send(what, mine);
}

/**
 * Checks the permission and the token, and tells the server if anything changed. Does
 * nothing while signed out or locked. Never rejects. With no network it can wait a long
 * time for Apple's token, so don't hold a screen for it.
 */
export const syncAlerts = () => check();

/** Whether the person wants alerts on this iPhone, apart from what iOS allows. */
export const alertsSwitchedOn = () => session.switchedOn;

/** The person's own switch for this iPhone. Off takes the token off the server. Forgotten on sign-out. */
export function switchAlerts(on: boolean): Promise<void> {
  session.switchedOn = on;
  return syncAlerts();
}

/**
 * Takes this phone's token off the server before the session ends. Sign-out waits for
 * it, 5 seconds at most, and goes on whatever happens: the server also forgets the
 * token when the session ends. Works from the lock screen too.
 */
export async function turnOffAlertsForSignOut(): Promise<void> {
  // From here on nothing may put the token back.
  session.signingOut = true;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const enough = new Promise<void>((resolve) => {
    timer = setTimeout(resolve, SIGN_OUT_WAIT_MS);
  });
  const cleared = sessionRequest(PUSH_TOKEN_PATH, { method: "DELETE", timeoutMs: SIGN_OUT_WAIT_MS }).then(
    () => {},
    () => {},
  );
  await Promise.race([cleared, enough]);
  clearTimeout(timer);
}

/**
 * Mount once, under the session. Checks on sign-in, after an unlock, each time the app
 * comes to the front and when Apple hands over a token.
 */
export function useAlertSync() {
  useEffect(() => {
    const again = () => void check();
    const stopOpened = onSessionOpened(again);
    const stopTokens = onDeviceToken((token) => {
      // The answer to deviceToken() comes here too, and the check that asked is using it.
      if (token === session.token) return;
      session.token = token;
      void check(token);
    });
    const front = AppState.addEventListener("change", (state) => {
      if (state === "active") again();
    });
    return () => {
      stopOpened();
      stopTokens();
      front.remove();
    };
  }, []);
}
