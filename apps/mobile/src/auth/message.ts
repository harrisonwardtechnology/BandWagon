// What a sign-in screen says when something fails. Every refused code or passkey
// reads the same, so a screen never shows whether an address has an account.
import { ApiError } from "../api/problem";
import { t } from "../strings";

export function waitText(seconds: number | undefined): string {
  if (seconds === undefined) return t("waitAWhile");
  const count = (key: "waitSeconds" | "waitMinutes" | "waitHours", amount: number) => t(key).replace("{count}", String(amount));
  if (seconds < 60) return seconds === 1 ? t("waitOneSecond") : count("waitSeconds", seconds);
  if (seconds < 3600) return seconds <= 60 ? t("waitOneMinute") : count("waitMinutes", Math.ceil(seconds / 60));
  return seconds <= 3600 ? t("waitOneHour") : count("waitHours", Math.ceil(seconds / 3600));
}

export function isRefusal(error: unknown): boolean {
  return error instanceof ApiError && ["bad_request", "not_signed_in"].includes(error.problem.code);
}

export function signInMessage(error: unknown): string {
  if (!(error instanceof ApiError)) return t("somethingWentWrong");
  if (isRefusal(error)) return t("signInRefused");
  const { code, message, retryAfterSeconds } = error.problem;
  if (code === "too_many_requests") return t("tooManyTries").replace("{wait}", waitText(retryAfterSeconds));
  // The app itself was refused, after withAttestRetry's one retry. It says nothing about any account.
  if (code === "not_allowed") return t("appCheckFailed");
  if (code === "offline") return t("youAreOffline");
  // Apple's side being down has its own words, set where it's found.
  if (code === "unavailable") return message === t("integrityAppleUnavailable") ? message : t("notAvailableYet");
  return t("somethingWentWrong");
}

/** Why a passkey couldn't be added. The server only allows it soon after a sign-in. */
export function addPasskeyMessage(error: unknown): string {
  return error instanceof ApiError && error.problem.code === "not_allowed" ? t("signInAgainToAddPasskey") : signInMessage(error);
}
