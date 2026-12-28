// The iPhone's camera permission: reading it, and the one way to ask for it.
import { Camera } from "expo-camera";

import { withSystemSheet } from "../session/sheets";

/** What the person has said to the camera for BandWagon, as iOS has it now. Never asks. */
export async function cameraPermission(): Promise<"allowed" | "denied" | "notAsked"> {
  const { status } = await Camera.getCameraPermissionsAsync();
  if (status === "granted") return "allowed";
  return status === "denied" ? "denied" : "notAsked";
}

/**
 * Makes iOS ask the person, which it does only once. After that it gives the same
 * answer without asking. Call this from the Start Scanning button and nowhere else:
 * it's the only code that may ask, and __tests__/pass-driver.test.tsx checks. Drawing
 * the camera view before the person has said yes would ask too, so that waits for this.
 */
export async function askForCamera(): Promise<"allowed" | "denied"> {
  const { status } = await withSystemSheet(() => Camera.requestCameraPermissionsAsync());
  return status === "granted" ? "allowed" : "denied";
}
