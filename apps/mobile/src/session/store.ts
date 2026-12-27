// What the phone keeps about a sign-in (the token, the last community picked and
// whether alerts are switched off here),
// and the one way to make a signed-in request.
import * as SecureStore from "expo-secure-store";

import { request, type RequestOptions } from "../api/client";
import { ApiError } from "../api/problem";
import { t } from "../strings";
import { KEYS, type KeychainKey } from "./keys";

let lastAccess: Promise<unknown> = Promise.resolve();

/** Keychain work runs one piece at a time, so a slow delete can't remove a newer token. */
function inTurn<T>(work: () => Promise<T>): Promise<T> {
  const result = lastAccess.then(work, work);
  lastAccess = result.catch(() => {});
  return result;
}

const save = (name: KeychainKey, value: string) =>
  inTurn(() =>
    SecureStore.setItemAsync(name, value, { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY }),
  );

/**
 * The switch goes with the sign-in it was set in, so the next person starts with alerts
 * on. If the Keychain keeps it, the next sign-in tries again. Call inside inTurn().
 */
async function forgetAlertsOff() {
  try {
    if ((await SecureStore.getItemAsync(KEYS.alertsOff)) !== null) await SecureStore.deleteItemAsync(KEYS.alertsOff);
  } catch {
    // Never in the way of signing in or out.
  }
}

/**
 * Removes the token, trying the delete twice and then blanking it, which reads as
 * no token. Throws only if the Keychain refuses all three. Call inside inTurn().
 */
async function removeToken() {
  try {
    await removeTokenItself();
  } finally {
    await forgetAlertsOff();
  }
}

async function removeTokenItself() {
  const remove = () => SecureStore.deleteItemAsync(KEYS.sessionToken);
  await remove()
    .catch(remove)
    .catch(() =>
      SecureStore.setItemAsync(KEYS.sessionToken, "", { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY }),
    );
}

export const saveToken = (token: string) => {
  void inTurn(forgetAlertsOff);
  return save(KEYS.sessionToken, token);
};
export const readToken = () => inTurn(() => SecureStore.getItemAsync(KEYS.sessionToken));
export const clearToken = () => inTurn(removeToken);

/** Clears the token unless a newer one has taken its place. True means this call cleared it. */
export function clearTokenIfCurrent(token: string): Promise<boolean> {
  return inTurn(async () => {
    if ((await SecureStore.getItemAsync(KEYS.sessionToken)) !== token) return false;
    await removeToken();
    return true;
  });
}

export const saveLastCommunity = (id: string) => save(KEYS.lastCommunity, id);
export const readLastCommunity = () => inTurn(() => SecureStore.getItemAsync(KEYS.lastCommunity));

/** Whether the person switched alerts off on this iPhone. Kept until the sign-in ends. */
export const readAlertsOff = () => inTurn(async () => (await SecureStore.getItemAsync(KEYS.alertsOff)) !== null);
export const saveAlertsOff = (off: boolean) =>
  off ? save(KEYS.alertsOff, "yes") : inTurn(() => SecureStore.deleteItemAsync(KEYS.alertsOff));

let passesEnded = 0;

/** Call when the app locks or signs out, so work already under way can stop. */
export function endSessionPass() {
  passesEnded += 1;
}

/**
 * Taken before something slow or left waiting, such as a download or an alert.
 * The answer stays true only while the app hasn't locked or signed out since.
 */
export function sessionPass(): () => boolean {
  const taken = passesEnded;
  return () => taken === passesEnded;
}

let usable = false;

/** Whether the app is signed in and not locked, as SessionProvider last said. */
export const sessionUsable = () => usable;

const closedListeners = new Set<() => void>();

/** Calls `listener` when the app locks, signs out or starts a session, to forget what the last one showed. */
export function onSessionClosed(listener: () => void) {
  closedListeners.add(listener);
}

const openedListeners = new Set<() => void>();

/** Calls `listener` after a sign-in or an unlock, once signed-in requests can be made. Returns how to stop. */
export function onSessionOpened(listener: () => void): () => void {
  openedListeners.add(listener);
  return () => void openedListeners.delete(listener);
}

export function setSessionUsable(now: boolean) {
  usable = now;
  (now ? openedListeners : closedListeners).forEach((listener) => listener());
}

const accountListeners = new Set<() => void>();

/** Calls `listener` on a sign-out and before a session loads, but not on a lock, which keeps the account. */
export function onAccountChange(listener: () => void) {
  accountListeners.add(listener);
}

/** Call when what was kept for the last account must go. */
export const tellAccountChange = () => accountListeners.forEach((listener) => listener());

let requestCommunity: string | null = null;

/** The community that signed-in requests are about. */
export function setRequestCommunity(id: string | null) {
  requestCommunity = id;
}

const signedOutListeners = new Set<() => void>();

/** Calls `listener` when the token is refused or missing. Returns how to stop. */
export function onSignedOut(listener: () => void): () => void {
  signedOutListeners.add(listener);
  return () => void signedOutListeners.delete(listener);
}

const tellSignedOut = () => signedOutListeners.forEach((listener) => listener());

type AuthedOptions = Omit<RequestOptions, "token">;

/**
 * request() with the token and the community header. If the server answers
 * not_signed_in, the token is cleared and the app signs out. Nothing is retried.
 * While the app is locked or signed out, nothing is sent.
 */
export async function authedRequest<T>(path: string, options: AuthedOptions = {}): Promise<T> {
  if (!usable) throw new ApiError({ code: "not_signed_in", message: t("lockedMeanwhile") });
  return sessionRequest<T>(path, options);
}

/** authedRequest() without the check, for SessionProvider's own load, and for the push
 * token's DELETE in turnOffAlertsForSignOut(), which works from the lock screen too.
 * Nothing else may use it. */
export async function sessionRequest<T>(path: string, options: AuthedOptions = {}): Promise<T> {
  // Read before waiting for the Keychain, in case another community is picked meanwhile.
  const organizationId = requestCommunity ?? undefined;
  const token = await readToken();
  if (!token) {
    tellSignedOut();
    throw new ApiError({ code: "not_signed_in", message: t("signInToContinue") });
  }
  try {
    return await request<T>(path, { organizationId, ...options, token });
  } catch (error) {
    if (error instanceof ApiError && error.problem.code === "not_signed_in") {
      // A Keychain that fails here still signs the app out: the server has refused the token.
      if (await clearTokenIfCurrent(token).catch(() => true)) tellSignedOut();
    }
    throw error;
  }
}
