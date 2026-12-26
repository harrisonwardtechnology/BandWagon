// Sign-in by emailed or texted code. The one thing kept on the phone is the
// pending challenge and when it was issued, so closing the app to read the code
// doesn't lose it. The address and the code are never stored.
import * as SecureStore from "expo-secure-store";

import type { CodeRequestResponse, CodeVerifyResponse } from "../api/types";
import { KEYS } from "../session/keys";
import { signInDevice } from "./device";
import { signedPost } from "./signed";

/** How long the server takes a code. */
export const CODE_LIFE_MS = 10 * 60_000;

export type PendingCode = { challengeId: string; issuedAt: number };

let pending: PendingCode | null = null;
/** Kept in memory only, to ask for a new code. It's gone once the app closes. */
let address: string | null = null;

const stillGood = ({ issuedAt }: PendingCode) => {
  const age = Date.now() - issuedAt;
  return age >= 0 && age < CODE_LIFE_MS;
};

function parsePending(text: string | null): PendingCode | null {
  try {
    const { challengeId, issuedAt } = JSON.parse(text ?? "") as Partial<PendingCode>;
    return typeof challengeId === "string" && typeof issuedAt === "number" ? { challengeId, issuedAt } : null;
  } catch {
    return null;
  }
}

/** Forgets the pending code: after signing in, after 10 minutes or to start over. */
export async function clearPending(): Promise<void> {
  pending = null;
  address = null;
  // A challenge left behind stops working by itself.
  await SecureStore.deleteItemAsync(KEYS.pendingCode).catch(() => {});
}

/** The code still waiting to be typed, or null. */
export async function readPending(): Promise<PendingCode | null> {
  const found = pending ?? parsePending(await SecureStore.getItemAsync(KEYS.pendingCode).catch(() => null));
  if (found && stillGood(found)) return (pending = found);
  await clearPending();
  return null;
}

export async function requestCode(identifier: string): Promise<{ challengeId: string }> {
  const { challengeId } = await signedPost<CodeRequestResponse>("/api/v1/auth/code/request", { identifier });
  pending = { challengeId, issuedAt: Date.now() };
  address = identifier;
  // The code is already on its way, so a Keychain that fails only loses the reopen.
  await SecureStore.setItemAsync(KEYS.pendingCode, JSON.stringify(pending), {
    keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
  }).catch(() => {});
  return { challengeId };
}

/** Asks again for the same address. Null when the app no longer has it. */
export async function requestNewCode(): Promise<{ challengeId: string } | null> {
  return address === null ? null : requestCode(address);
}

/** Trades the code for a session token. */
export async function verifyCode(challengeId: string, code: string): Promise<string> {
  const { token } = await signedPost<CodeVerifyResponse>("/api/v1/auth/code/verify", {
    challengeId,
    code,
    device: signInDevice(),
  });
  await clearPending();
  return token;
}
