// The Face ID lock: whether it's on, turning it on or off, and asking to unlock.
import * as LocalAuthentication from "expo-local-authentication";
import * as SecureStore from "expo-secure-store";

import { t } from "../strings";
import { withSystemSheet } from "./sheets";

/** One of the two plain settings kept on the phone. */
const SETTING = "bandwagon.faceIdLock";

/** With the lock on, the app locks when the person comes back after this long. */
export const LOCK_AFTER_MS = 60_000;

let on = false;

/** The setting as last read or saved, for the moment the app comes back. */
export const lockIsOn = () => on;

export async function lockEnabled(): Promise<boolean> {
  try {
    on = (await SecureStore.getItemAsync(SETTING)) === "on";
  } catch (error) {
    // Unknown counts as on, so the account is never shown by mistake.
    on = true;
    throw error;
  }
  return on;
}

/** Asks the person to unlock. True means they did. iOS offers the passcode if Face ID keeps failing. */
export async function unlock(): Promise<boolean> {
  const result = await withSystemSheet(() => LocalAuthentication.authenticateAsync({ promptMessage: t("unlockPrompt") }));
  return result.success;
}

export type LockChange = "done" | "noFaceId" | "refused";

/** Turning the lock on takes a successful Face ID first. Rejects if the setting can't be saved. */
export async function setLockEnabled(enable: boolean): Promise<LockChange> {
  if (enable) {
    const ready = (await LocalAuthentication.hasHardwareAsync()) && (await LocalAuthentication.isEnrolledAsync());
    if (!ready) return "noFaceId";
    if (!(await unlock())) return "refused";
    await SecureStore.setItemAsync(SETTING, "on", { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY });
  } else {
    await SecureStore.deleteItemAsync(SETTING);
  }
  on = enable;
  return "done";
}
