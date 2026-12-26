// What a browser in Support Mode may not do. Pure functions only (no imports)
// so tests can load this file directly.

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);
const ALLOWED_WRITE_PATHS = new Set(["/api/admin/support-mode/end"]);

// The app's API reads neither the sign-in cookie nor the support cookie, so
// Support Mode can't act through it. The closing slash matters: nothing else is exempt.
const APP_API_PREFIX = "/api/v1/";

/** Whether a request that carries a support cookie is refused as a write. */
export function supportModeBlocks(input: { method: string; pathname: string }) {
  if (SAFE_METHODS.has(input.method)) return false;
  return !ALLOWED_WRITE_PATHS.has(input.pathname) && !input.pathname.startsWith(APP_API_PREFIX);
}
