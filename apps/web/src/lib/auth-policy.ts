export function boundedInteger(value: unknown, fallback: number, minimum: number, maximum: number) {
  const parsed = Number(value);
  const safeFallback = Number.isFinite(fallback) ? Math.trunc(fallback) : minimum;
  const result = Number.isFinite(parsed) ? Math.trunc(parsed) : safeFallback;
  return Math.max(minimum, Math.min(maximum, result));
}

export function sessionLifetimeDays(value: unknown) {
  return boundedInteger(value,30,1,90);
}

export function sessionIdleDays(value: unknown) {
  return boundedInteger(value,14,1,30);
}

/** Codes the app may send in a day, for the whole service (APP_SIGNIN_DAILY_CAP). Zero stops them. */
export function appSignInDailyCap(value: unknown) {
  return boundedInteger(String(value ?? "").trim() || NaN,2000,0,1_000_000);
}

/**
 * A refusal because a limit was reached. The website shows the message like
 * any other error. The app's routes read the code and answer 429.
 */
export class TooManyRequestsError extends Error {
  readonly code = "too_many_requests";
  readonly retryAfterSeconds: number;
  constructor(message: string, retryAfterSeconds: number) {
    super(message);
    this.retryAfterSeconds = Math.max(1, Math.ceil(retryAfterSeconds));
  }
}
