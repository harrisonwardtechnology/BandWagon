// Which kind of client a session belongs to, and how the details an app sends
// about itself are cleaned. Pure functions only (no imports) so tests can load
// this file directly.

/** Website sessions are "web". Everything else is an app session with a device. */
export type ClientKind = "web" | "ios" | "android";

export type AppClient = { kind: "ios" | "android"; deviceLabel: string; appVersion: string | null };

const DEVICE_LABEL_MAX = 60;
const DEVICE_LABEL_FALLBACK = "iPhone";
const APP_VERSION_MAX = 32;
const APP_VERSION_PATTERN = /^\d+(\.\d+){0,3}( \(\d+\))?$/;

/** A device name safe to store and show back to the person. */
export function cleanDeviceLabel(value: unknown): string {
  if (typeof value !== "string") return DEVICE_LABEL_FALLBACK;
  // Invisible and direction-changing characters could disguise one phone as
  // another. The cut counts code points, so an emoji stays whole.
  const visible = value.replace(/[\p{Cc}\p{Cf}]/gu, "").trim();
  return Array.from(visible).slice(0, DEVICE_LABEL_MAX).join("").trimEnd() || DEVICE_LABEL_FALLBACK;
}

/** "1.0.0" or "1.0.0 (14)". Anything else is dropped. */
export function cleanAppVersion(value: unknown): string | null {
  if (typeof value !== "string" || value.length > APP_VERSION_MAX) return null;
  return APP_VERSION_PATTERN.test(value) ? value : null;
}
