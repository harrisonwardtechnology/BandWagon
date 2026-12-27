// The token Apple gives this iPhone for alerts, and which of Apple's two services gave
// it out. The token goes to our server and nowhere else: never log, report, save or
// show it. Expo's own push service is never used.
import * as Application from "expo-application";
import * as Notifications from "expo-notifications";

import type { PushEnvironment } from "../api/types";

/** What the server takes. */
const HEX_TOKEN = /^[0-9a-f]{64,200}$/;

function readToken({ data }: Notifications.DevicePushToken): string | null {
  const token = typeof data === "string" ? data.toLowerCase() : "";
  return HEX_TOKEN.test(token) ? token : null;
}

/**
 * This iPhone's token as lowercase hex, or null when Apple won't give one. It never
 * asks for permission. With no network, iOS answers only once there is one.
 */
export async function deviceToken(): Promise<string | null> {
  try {
    return readToken(await Notifications.getDevicePushTokenAsync());
  } catch {
    // The error is Apple's and may say anything, so it goes no further.
    return null;
  }
}

async function quietly(work: () => Promise<void>): Promise<void> {
  try {
    await work();
  } catch {
    // Nothing more the phone can do, and signing out goes on.
  }
}

/**
 * For when a sign-in ends. Tells iOS to take no more alerts from Apple for this app,
 * whatever the server still has, and takes this app's alerts off the iPhone, so the next
 * person can't see or tap them. Neither waits for the other. It needs no network, asks
 * the person nothing and never rejects. The next deviceToken() starts alerts again.
 */
export async function stopAlertsHere(): Promise<void> {
  await Promise.all([
    quietly(() => Notifications.unregisterForNotificationsAsync()),
    quietly(() => Notifications.dismissAllNotificationsAsync()),
  ]);
}

/**
 * Calls `listener` with each token Apple hands over, which includes the answer to every
 * deviceToken(). So never call deviceToken() in it. Returns how to stop.
 */
export function onDeviceToken(listener: (token: string) => void): () => void {
  const subscription = Notifications.addPushTokenListener((given) => {
    const token = readToken(given);
    if (token) listener(token);
  });
  return () => subscription.remove();
}

/**
 * Which of Apple's services the running build is signed for. The server sends there,
 * and Apple calls a token from the other one bad, so this never guesses.
 *
 * The answer is in the build's provisioning profile. Apple takes the profile out of
 * TestFlight and App Store builds, which only ever use the production service, and
 * expo-application knows such a build by its profile being gone on a real iPhone.
 * (Its getAppleStoreEnvironmentAsync() is about purchases, and calls TestFlight "sandbox".)
 */
export async function pushEnvironment(): Promise<PushEnvironment | "unknown"> {
  try {
    const environment = await Application.getIosPushNotificationServiceEnvironmentAsync();
    if (environment === "production") return "production";
    if (environment === "development") return "sandbox";
    if (environment) return "unknown";
    const release = await Application.getIosApplicationReleaseTypeAsync();
    return release === Application.ApplicationReleaseType.APP_STORE ? "production" : "unknown";
  } catch {
    return "unknown";
  }
}
