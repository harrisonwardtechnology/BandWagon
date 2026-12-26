import Constants from "expo-constants";

// A host and nothing else: no path, no user name and no plain http.
const HTTPS_HOST = /^https:\/\/[^/\\?#@\s]+\/?$/;

/** The server this build talks to, set by its profile in eas.json. No trailing slash. */
export function apiBaseUrl(): string {
  const address: unknown = Constants.expoConfig?.extra?.apiBaseUrl;
  if (typeof address !== "string" || !HTTPS_HOST.test(address)) {
    throw new Error("The API address must be a host that starts with https://");
  }
  return address.replace(/\/$/, "");
}
