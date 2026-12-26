// What the phone keeps about a sign-in (the token and the last community picked),
// and the one way to make a signed-in request.
import * as SecureStore from "expo-secure-store";

import { request, type RequestOptions } from "../api/client";
import { ApiError } from "../api/problem";
import { t } from "../strings";

const TOKEN = "bandwagon.sessionToken";
const LAST_COMMUNITY = "bandwagon.lastCommunityId";

let lastAccess: Promise<unknown> = Promise.resolve();

/** Keychain work runs one piece at a time, so a slow delete can't remove a newer token. */
function inTurn<T>(work: () => Promise<T>): Promise<T> {
  const result = lastAccess.then(work, work);
  lastAccess = result.catch(() => {});
  return result;
}

const save = (name: string, value: string) =>
  inTurn(() =>
    SecureStore.setItemAsync(name, value, { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY }),
  );

export const saveToken = (token: string) => save(TOKEN, token);
export const readToken = () => inTurn(() => SecureStore.getItemAsync(TOKEN));
export const clearToken = () => inTurn(() => SecureStore.deleteItemAsync(TOKEN));

/** Clears the token unless a newer one has taken its place. True means this call cleared it. */
export function clearTokenIfCurrent(token: string): Promise<boolean> {
  return inTurn(async () => {
    if ((await SecureStore.getItemAsync(TOKEN)) !== token) return false;
    await SecureStore.deleteItemAsync(TOKEN);
    return true;
  });
}

export const saveLastCommunity = (id: string) => save(LAST_COMMUNITY, id);
export const readLastCommunity = () => inTurn(() => SecureStore.getItemAsync(LAST_COMMUNITY));

let requestCommunity: string | null = null;

/** The community that signed-in requests are about. */
export function setRequestCommunity(id: string | null) {
  requestCommunity = id;
}

const signedOutListeners = new Set<() => void>();

/** Calls `listener` when the server stops accepting the token. Returns how to stop. */
export function onSignedOut(listener: () => void): () => void {
  signedOutListeners.add(listener);
  return () => void signedOutListeners.delete(listener);
}

/**
 * request() with the token and the community header. If the server answers
 * not_signed_in, the token is cleared and the app signs out. Nothing is retried.
 */
export async function authedRequest<T>(path: string, options: Omit<RequestOptions, "token"> = {}): Promise<T> {
  const token = await readToken();
  if (!token) throw new ApiError({ code: "not_signed_in", message: t("signInToContinue") });
  try {
    return await request<T>(path, { organizationId: requestCommunity ?? undefined, ...options, token });
  } catch (error) {
    if (error instanceof ApiError && error.problem.code === "not_signed_in") {
      // A Keychain that fails here still signs the app out: the server has refused the token.
      if (await clearTokenIfCurrent(token).catch(() => true)) signedOutListeners.forEach((listener) => listener());
    }
    throw error;
  }
}
