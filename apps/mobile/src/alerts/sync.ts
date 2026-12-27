// Keeps the server in step with this iPhone: it has the phone's current token while
// alerts are allowed and switched on, and none otherwise. The token and what was last
// sent are in memory only, and dropped on sign-out. The person's own switch is kept by
// session/store.ts until then. Nothing here asks for permission.
import { useEffect } from "react";
import { AppState } from "react-native";

import type { PushTokenBody } from "../api/types";
import { onAccountChange, onSessionOpened, readAlertsOff, saveAlertsOff, sessionRequest, sessionUsable } from "../session/store";
import { clearServerToken, PUSH_TOKEN_PATH, setServerToken } from "./api";
import { alertPermission } from "./permission";
import { deviceToken, onDeviceToken, pushEnvironment, stopAlertsHere } from "./token";

const SIGN_OUT_WAIT_MS = 5_000;

/** What the server should have for this phone: a token, or none. */
type Wanted = PushTokenBody | "none";

const fresh = {
  /** What the server last took from this phone in this session. Null until it has. */
  taken: null as Wanted | null,
  /** The newest token Apple gave. */
  token: null as string | null,
  /** The person's own switch. Null until it has been read. */
  switchedOn: null as boolean | null,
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

/** Rejects when the Keychain can't say, and then nothing may be sent. */
async function readSwitch(about = session): Promise<boolean> {
  if (about.switchedOn === null) {
    const off = await readAlertsOff();
    // The person may have tapped it meanwhile.
    about.switchedOn ??= !off;
  }
  return about.switchedOn;
}

/** Null when there's nothing to tell the server. */
async function wanted(given?: string): Promise<Wanted | null> {
  const about = session;
  const permission = await alertPermission();
  if (permission === "notAsked") return null;
  if (permission === "denied" || !(await readSwitch(about))) return "none";
  const environment = await pushEnvironment();
  // Asking for the token makes iOS take alerts again, so never once this sign-in is ending.
  if (environment === "unknown" || about !== session || about.signingOut) return null;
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

/**
 * Whether this phone could register a token right now, under the same guards as a check:
 * signed in and not locked, the sign-in not ending, and a build Apple can reach. It asks
 * Apple for nothing, so it never makes iOS take alerts again.
 */
export async function canRegisterToken(): Promise<boolean> {
  const about = session;
  if (!sessionUsable() || about.signingOut) return false;
  const environment = await pushEnvironment();
  return environment !== "unknown" && about === session && !about.signingOut;
}

/**
 * Call when what the server says of this phone isn't what the phone wants: off, for
 * example because Apple called the token dead, or still on, because it never heard of an
 * off. Forgets what was last sent and checks again. Once for each answer from the server,
 * never in a loop.
 */
export function tellServerAgain(): Promise<void> {
  session.taken = null;
  return check();
}

/** Whether the person wants alerts on this iPhone, apart from what iOS allows. Rejects if it can't be read. */
export const alertsSwitchedOn = () => readSwitch();

/**
 * The person's own switch for this iPhone, kept until they sign out. Off takes the token
 * off the server. It works at once, and rejects if it can't be saved for the next start.
 */
export async function switchAlerts(on: boolean): Promise<void> {
  if (!sessionUsable()) return;
  session.switchedOn = on;
  const checked = check();
  await saveAlertsOff(!on);
  await checked;
}

/**
 * Stops this phone's alerts before the session ends: iOS takes no more for the app, and
 * the server is asked to forget the token. Sign-out waits 5 seconds at most and goes on
 * whatever happens. Works from the lock screen too.
 */
export async function turnOffAlertsForSignOut(): Promise<void> {
  // No new PUT starts from here on. One already on its way can still land after the
  // DELETE, and it's the session ending that makes that safe: the server forgets the
  // token then, and iOS has stopped taking alerts here either way.
  session.signingOut = true;
  // Not waited for: iOS runs it before any later request for a token.
  void stopAlertsHere();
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
      // Signed out or locked, the next check asks Apple itself.
      if (!sessionUsable() || token === session.token) return;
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
