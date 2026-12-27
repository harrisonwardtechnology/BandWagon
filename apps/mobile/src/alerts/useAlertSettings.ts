// What the Alerts tab reads and changes: what this iPhone says about alerts, and the
// person's settings on the server. Nothing is kept once the screen closes, and nothing
// here asks for permission.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { useLoad } from "../account/useLoad";
import { ApiError } from "../api/problem";
import type { AlertSettingsBody, AlertSettingsResponse } from "../api/types";
import { useFailureWords } from "../reporting/useFailureWords";
import { useSession } from "../session/SessionProvider";
import { t } from "../strings";
import { getAlertSettings, sendTestAlert, setAlertSettings } from "./api";
import { alertPermission } from "./permission";
import { alertsSwitchedOn, canRegisterToken, tellServerAgain } from "./sync";
import { pushEnvironment } from "./token";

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

/** Turned off in iOS Settings or switched off here. Never asked isn't off: nothing was ever sent. */
export const isOff = (phone: PhoneAlerts) => phone.permission === "denied" || (phone.permission === "allowed" && !phone.on);

/** Rejects when the switch can't be read. */
export async function readPhoneAlerts(): Promise<PhoneAlerts> {
  const permission = await alertPermission();
  if (permission !== "allowed") return { permission };
  const on = await alertsSwitchedOn();
  return { permission, on, canGet: (await pushEnvironment()) !== "unknown" };
}

type Read = AlertSettingsResponse & {
  /** The server was being told again and that wasn't done in time, such as with Apple slow. */
  slow: boolean;
  /** This iPhone wanted no alerts when the server was asked, so the answer speaks for that. */
  phoneOff: boolean;
};

/** `turn` says which time the phone's alerts were last turned on this was read after. */
export type AlertSettingsData = Read & { turn: number };

/**
 * One load. If this iPhone wants alerts and the server says they're off, or the other way
 * around, the server is told again, once, and read once more. So it can never go round in
 * a loop.
 */
async function read(communityId: string): Promise<Read> {
  const first = await getAlertSettings(communityId);
  const phone = await readPhoneAlerts().catch(() => null);
  const phoneOff = phone !== null && isOff(phone);
  const phoneOn = phone?.permission === "allowed" && phone.on;
  const outOfStep = first.thisPhone.alertsOn ? phoneOff : phoneOn && (await canRegisterToken());
  if (!outOfStep) return { ...first, slow: false, phoneOff };
  if (!(await within(tellServerAgain()))) return { ...first, slow: true, phoneOff };
  return { ...(await getAlertSettings(communityId)), slow: false, phoneOff };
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
  const [words, setWords] = useState<string | null>(null);
  const [testSent, setTestSent] = useState(false);
  const [turn, setTurn] = useState(0);
  const turns = useRef(0);
  /** Goes up with each write, so a read from before it doesn't take its words away. */
  const writes = useRef(0);

  /** Forgets what the last write said. */
  const clear = useCallback(() => {
    setWords(null);
    setTestSent(false);
  }, []);

  const source = useMemo(
    () =>
      communityId === null
        ? null
        : async (): Promise<AlertSettingsData> => {
            const asked = { turn: turns.current, writes: writes.current };
            const answer = await read(communityId);
            // Words from before an answer that worked are old news.
            if (asked.writes === writes.current) clear();
            return { ...answer, turn: asked.turn };
          },
    [communityId, clear],
  );
  const { data, problem, loading, load, put } = useLoad<AlertSettingsData>(source, { onFocus: true });
  const failureWords = useFailureWords();
  const sending = useRef(false);
  const [busy, setBusy] = useState(false);
  const drawn = useRef(true);
  useEffect(() => {
    drawn.current = true;
    return () => {
      drawn.current = false;
    };
  }, []);

  /** One write at a time, so a double tap sends one. */
  const write = async (call: () => Promise<void>) => {
    if (sending.current) return;
    sending.current = true;
    writes.current += 1;
    setBusy(true);
    clear();
    try {
      await call();
    } catch (error) {
      // What the server has may have changed, such as when an answer was lost. Not once
      // the screen is gone, when this would read for a community nobody is looking at.
      if (drawn.current) await load();
      // Said after that read, which would otherwise take the words away.
      setWords(failureWords(error, serverWords));
    } finally {
      sending.current = false;
      setBusy(false);
    }
  };

  const change = (patch: AlertSettingsBody) =>
    write(async () => {
      if (communityId === null || !data) return;
      put({ ...(await setAlertSettings(patch, communityId)), slow: data.slow, phoneOff: data.phoneOff, turn: data.turn });
    });

  const test = () =>
    write(async () => {
      await sendTestAlert();
      setTestSent(true);
    });

  /** Call when the phone's alerts have just been turned on, so no earlier answer speaks for them. */
  const forget = useCallback(() => {
    turns.current += 1;
    setTurn(turns.current);
  }, []);

  /** What the latest answer said of this phone. Null until one has, since it was last turned on. */
  const serverSaysOn = data && data.turn === turn ? data.thisPhone.alertsOn : null;
  const state = problem ?? (loading ? "loading" : "ready");
  const refresh = useCallback(() => load(), [load]);
  return { data, state, serverSaysOn, refresh, forget, change, test, testSent, busy, words, clear };
}
