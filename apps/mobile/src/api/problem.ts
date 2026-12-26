// Every way a request can fail, in the one shape the screens handle.
import { t } from "../strings";

const SERVER_CODES = [
  "bad_request",
  "not_signed_in",
  "not_allowed",
  "not_found",
  "too_many_requests",
  "unavailable",
  "server_problem",
] as const;

export type Problem = {
  /**
   * The server's codes, plus "offline" when the network failed. "unavailable" is also
   * the app's own, for a server that takes too long or sends the app elsewhere.
   */
  code: (typeof SERVER_CODES)[number] | "offline";
  message: string;
  retryAfterSeconds?: number;
  /** What Apple's side called a failed App Attest step, for a problem report. */
  appleCode?: string;
};

export class ApiError extends Error {
  readonly problem: Problem;

  constructor(problem: Problem) {
    super(problem.message);
    this.name = "ApiError";
    this.problem = problem;
  }
}

export function offline(): ApiError {
  return new ApiError({ code: "offline", message: t("youAreOffline") });
}

export function notAnswering(): ApiError {
  return new ApiError({ code: "unavailable", message: t("notAvailable") });
}

export function serverProblem(): ApiError {
  return new ApiError({ code: "server_problem", message: t("somethingWentWrong") });
}

/** Reads a failed answer. Anything that isn't the v1 problem shape is a server problem. */
export function problemFrom(body: unknown, retryAfter: string | null): ApiError {
  const error = (body as { error?: { code?: unknown; message?: unknown } } | null | undefined)?.error;
  const code = SERVER_CODES.find((known) => known === error?.code);
  if (!code || typeof error?.message !== "string") return serverProblem();
  const problem: Problem = { code, message: error.message };
  if (code === "too_many_requests" && retryAfter && /^\d+$/.test(retryAfter)) {
    problem.retryAfterSeconds = Number(retryAfter);
  }
  return new ApiError(problem);
}
