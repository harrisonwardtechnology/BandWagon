// What the Alerts tab reads and changes: what this iPhone says about alerts, and the
// person's settings on the server. Nothing is kept once the screen closes, and nothing
// here asks for permission.
import { useCallback, useMemo, useRef, useState } from "react";

import { useLoad } from "../account/useLoad";
import { ApiError } from "../api/problem";
import type { AlertSettingsBody, AlertSettingsResponse } from "../api/types";
import { useFailureWords } from "../reporting/useFailureWords";
import { useSession } from "../session/SessionProvider";
import { t } from "../strings";
import { getAlertSettings, sendTestAlert, setAlertSettings } from "./api";
import { alertPermission } from "./permission";
import { alertsSwitchedOn, serverForgotToken } from "./sync";
import { deviceToken, pushEnvironment } from "./token";

/** With no network Apple can take forever, and no control may stay busy that long. */
const APPLE_WAIT_MS = 10_000;

/** False when `work` isn't done in time. It goes on by itself. Rejects when `work` does. */
export async function within(work: Promise<unknown>): Promise<boolean> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const tooLong = new Promise<boolean>((resolve) => {
    timer = setTimeout(() => resolve(false), APPLE_WAIT_MS);
  });
  try {
    return await Promise.race([work.then(() => true), tooLong]);
  } finally {
    clearTimeout(timer);
  }
}

export type PhoneAlerts =
  | { permission: "notAsked" | "denied" }
  /** `on` is the person's switch. `canGet` is false where no token can be registered, such as a simulator. */
  | { permission: "allowed"; on: boolean; canGet: boolean };

/** Rejects when the switch can't be read. */
export async function readPhoneAlerts(): Promise<PhoneAlerts> {
  const permission = await alertPermission();
  if (permission !== "allowed") return { permission };
  const on = await alertsSwitchedOn();
  return { permission, on, canGet: (await pushEnvironment()) !== "unknown" };
}

/** Why the server still says alerts are off for a phone that wants them. */
type Trouble = "slow" | "noToken" | "notArriving" | null;

export type AlertSettingsData = AlertSettingsResponse & { trouble: Trouble };

/**
 * One load. If this iPhone wants alerts and the server says they're off, the server is
 * told again, once, and read once more. So it can never go round in a loop.
 */
async function read(communityId: string): Promise<AlertSettingsData> {
  const first = await getAlertSettings(communityId);
  const phone = await readPhoneAlerts().catch(() => null);
  const wanted = phone?.permission === "allowed" && phone.on && phone.canGet;
  if (!wanted || first.thisPhone.alertsOn) return { ...first, trouble: null };
  if (!(await within(serverForgotToken()))) return { ...first, trouble: "slow" };
  const again = await getAlertSettings(communityId);
  if (again.thisPhone.alertsOn) return { ...again, trouble: null };
  let token: string | null = null;
  const answered = await within(deviceToken().then((given) => (token = given)));
  return { ...again, trouble: answered && token === null ? "noToken" : "notArriving" };
}

/** A refusal in the server's own words, which is also how a test alert says why. */
const serverWords = (error: unknown) => (error instanceof ApiError ? error.problem.message : t("somethingWentWrong"));

/**
 * The settings for the community on screen, loaded each time the tab comes to the front.
 * Draw the screen that calls this afresh for another community and not at all while
 * locked, which is what drops the data. With no community nothing is asked.
 */
export function useAlertSettings() {
  const { communityId } = useSession();
  const source = useMemo(() => (communityId === null ? null : () => read(communityId)), [communityId]);
  const { data, problem, loading, load, put } = useLoad<AlertSettingsData>(source, { onFocus: true });
  const failureWords = useFailureWords();
  const sending = useRef(false);
  const [busy, setBusy] = useState(false);
  const [words, setWords] = useState<string | null>(null);
  const [testSent, setTestSent] = useState(false);

  /** One write at a time, so a double tap sends one. */
  const write = async (call: () => Promise<void>) => {
    if (sending.current) return;
    sending.current = true;
    setBusy(true);
    setWords(null);
    setTestSent(false);
    try {
      await call();
    } catch (error) {
      setWords(failureWords(error, serverWords));
      // What the server has may have changed, such as when an answer was lost.
      await load();
    } finally {
      sending.current = false;
      setBusy(false);
    }
  };

  /** Forgets what the last write said, for when something else has changed since. */
  const clear = () => {
    setWords(null);
    setTestSent(false);
  };

  const change = (patch: AlertSettingsBody) =>
    write(async () => {
      if (communityId === null) return;
      const answer = await setAlertSettings(patch, communityId);
      put({ ...answer, trouble: answer.thisPhone.alertsOn ? null : (data?.trouble ?? null) });
    });

  const test = () =>
    write(async () => {
      await sendTestAlert();
      setTestSent(true);
    });

  const state = problem ?? (loading ? "loading" : "ready");
  const refresh = useCallback(() => load(), [load]);
  return { data, state, refresh, change, test, testSent, busy, words, clear };
}
