// The iPhone's alert permission: reading it, and the one way to ask for it.
import * as Notifications from "expo-notifications";

import { withSystemSheet } from "../session/sheets";

/** What the person has said to alerts from BandWagon, as iOS has it now. Never asks. */
export async function alertPermission(): Promise<"allowed" | "denied" | "notAsked"> {
  const { status } = await Notifications.getPermissionsAsync();
  if (status === "granted") return "allowed";
  return status === "denied" ? "denied" : "notAsked";
}

/**
 * Makes iOS ask the person, which it does only once. After that it gives the same
 * answer without asking. Call this from the Turn On Alerts button and nowhere else:
 * it's the only code that may ask, and __tests__/alerts-sync.test.tsx checks.
 */
export async function askForAlerts(): Promise<"allowed" | "denied"> {
  // No badge: the server never sends a number for the icon.
  const { status } = await withSystemSheet(() =>
    Notifications.requestPermissionsAsync({ ios: { allowAlert: true, allowSound: true } }),
  );
  return status === "granted" ? "allowed" : "denied";
}
