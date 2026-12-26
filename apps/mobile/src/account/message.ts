// What an Account screen says when something fails.
import { ApiError } from "../api/problem";
import { waitText } from "../auth/message";
import { t } from "../strings";

export function actionMessage(error: unknown): string {
  if (!(error instanceof ApiError)) return t("somethingWentWrong");
  const { code, message, retryAfterSeconds } = error.problem;
  if (code === "too_many_requests") return t("tooManyTries").replace("{wait}", waitText(retryAfterSeconds));
  if (code === "offline") return t("youAreOffline");
  if (code === "unavailable") return t("notAvailable");
  if (code === "server_problem") return t("somethingWentWrong");
  // The server's own words, such as why a deletion was refused.
  return message;
}
