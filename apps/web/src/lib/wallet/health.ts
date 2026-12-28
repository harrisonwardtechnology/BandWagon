import { redisConfigured, walletMode, walletProblems, type WalletEnv } from "./config.ts";

/**
 * Wallet passes as one line of Platform Health: which settings are wrong, by name
 * and never by value. Null while WALLET_MODE isn't set. Only /api/admin/health may
 * show it. Don't add it to getPlatformHealth, which /api/health/deep shows to anyone.
 */
export function walletHealth(env: WalletEnv = process.env, now = Date.now()) {
  const mode = env.WALLET_MODE?.trim();
  if (!mode) return null;
  const base = { key: "wallet_passes", label: "Wallet Passes", type: "service", troubleshoot: "/admin/health" };
  if (mode.toLowerCase() === "off") return { ...base, configured: false, status: "healthy", detail: "Wallet passes are intentionally off" };

  const redis = redisConfigured(env);
  const on = redis && walletMode(env, now) === "on";
  const problems = walletProblems(env, now);
  if (!redis) problems.push("REDIS_URL is not set. A Wallet pass link needs it.");
  return {
    ...base,
    configured: on,
    status: !on ? "failed" : problems.length ? "degraded" : "healthy",
    detail: [on ? "Settings are in place." : "No Wallet pass can be made.", ...problems].join(" "),
  };
}
