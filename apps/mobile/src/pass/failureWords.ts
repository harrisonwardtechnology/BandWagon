// What a screen of the driver's or a rider's pass says when a request fails. Nothing
// here reports: what was sent, or came back, may be a pass.
import { ApiError } from "../api/problem";
import { t } from "../strings";

/** The server's own words only where they were written for the person. */
export function failureWords(error: unknown): string {
  const problem = error instanceof ApiError ? error.problem : null;
  switch (problem?.code) {
    case "offline":
      return t("youAreOffline");
    case "unavailable":
      return t("notAvailable");
    case "too_many_requests":
    case "not_allowed":
    case "not_found":
      return problem.message;
    default:
      return t("somethingWentWrong");
  }
}
