// The Alerts tab. What iOS and this iPhone say decides what it shows, then the server.
// It's the only place that asks for permission, and only from Turn On Alerts.
import { useFocusEffect } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { AccessibilityInfo, Alert, AppState, Linking } from "react-native";

import { askForAlerts } from "../../alerts/permission";
import { switchAlerts, syncAlerts } from "../../alerts/sync";
import { isOff, readPhoneAlerts, useAlertSettings, within, type PhoneAlerts } from "../../alerts/useAlertSettings";
import { AlertsIntro } from "../../components/alerts/AlertsIntro";
import { AlertSwitches } from "../../components/alerts/AlertSwitches";
import { RecentAlerts } from "../../components/alerts/RecentAlerts";
import { StateMessage } from "../../components/StateScreen";
import { SwitchRow } from "../../components/SwitchRow";
import { Body, Busy, Button, ErrorText, Screen, Title } from "../../components/ui";
import { useFailureWords } from "../../reporting/useFailureWords";
import { useSession } from "../../session/SessionProvider";
import { useCommunityCheck } from "../../session/useCommunityCheck";
import { t } from "../../strings";

const wantsAlerts = (phone: PhoneAlerts | null) => phone?.permission === "allowed" && phone.on;

type Server = Pick<ReturnType<typeof useAlertSettings>, "refresh" | "forget" | "clear">;

/** What this iPhone says, and the two things the person can do about it here. */
function usePhone({ refresh, forget, clear }: Server) {
  const failureWords = useFailureWords();
  // Held in a ref, so a new function on each draw doesn't start the reading again.
  const explain = useRef(failureWords);
  explain.current = failureWords;
  const [phone, setPhone] = useState<PhoneAlerts | null>(null);
  const [unread, setUnread] = useState<string | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [working, setWorking] = useState(false);
  /** True while alerts are being turned on or off. */
  const [switching, setSwitching] = useState(false);
  /** What the last reading said, to notice alerts becoming wanted. */
  const last = useRef<PhoneAlerts | null>(null);
  const acting = useRef(false);
  const reads = useRef(0);

  /** True when this reading is the first to find alerts wanted again. */
  const look = useCallback(async () => {
    const mine = ++reads.current;
    try {
      const next = await readPhoneAlerts();
      if (mine !== reads.current) return false;
      const became = last.current !== null && !wantsAlerts(last.current) && wantsAlerts(next);
      last.current = next;
      setPhone(next);
      setUnread(null);
      return became;
    } catch (error) {
      if (mine !== reads.current) return false;
      setPhone(null);
      setUnread(explain.current(error));
      return false;
    }
  }, []);

  // The person may have been to iOS Settings. What was said before they left goes.
  useFocusEffect(
    useCallback(() => {
      const forgetWords = () => {
        setFailed(null);
        clear();
      };
      const readAgain = async () => {
        if (await look()) forget();
        await refresh();
      };
      // The settings are loaded on focus already, unless the phone has changed since.
      void look().then((became) => {
        if (!became) return;
        forget();
        void refresh();
      });
      const front = AppState.addEventListener("change", (state) => {
        if (state !== "active") return;
        forgetWords();
        void readAgain();
      });
      return () => {
        front.remove();
        forgetWords();
      };
    }, [look, refresh, forget, clear]),
  );

  const run = async (work: () => Promise<void>) => {
    if (acting.current) return;
    acting.current = true;
    const wanted = wantsAlerts(last.current);
    setWorking(true);
    setFailed(null);
    clear();
    try {
      await work();
    } catch (error) {
      setFailed(explain.current(error));
    }
    await look();
    // What was read before alerts were turned on says nothing about them now.
    if (!wanted && wantsAlerts(last.current)) forget();
    // Not waited for, so the controls are free again. It's loading from here on.
    void refresh();
    acting.current = false;
    setSwitching(false);
    setWorking(false);
  };

  const turnOn = () =>
    run(async () => {
      setSwitching(true);
      const answer = await askForAlerts();
      // What the person said shows at once, while Apple is still asked for a token.
      await look();
      if (answer !== "allowed") return;
      if (!(await within(syncAlerts()))) setFailed(t("alertsNotTurnedOn"));
    });

  const flip = (on: boolean) =>
    run(async () => {
      setSwitching(true);
      const done = within(switchAlerts(on));
      // Handled below. This only keeps it from counting as unhandled meanwhile.
      done.catch(() => {});
      // The switch has moved already, and Apple may take a while yet.
      await look();
      if (!(await done) && on) setFailed(t("alertsNotTurnedOn"));
    });

  const tryAgain = async () => {
    setFailed(null);
    clear();
    if (await look()) forget();
    await refresh();
  };

  /** For once the server says alerts are on, when saying they couldn't be is wrong. */
  const turnedOn = useCallback(() => setFailed((said) => (said === t("alertsNotTurnedOn") ? null : said)), []);

  return { phone, unread, failed, working, switching, turnOn, flip, tryAgain, turnedOn };
}

function AlertsTab() {
  const { communityId } = useSession();
  const settings = useAlertSettings();
  const { data, state, serverSaysOn, refresh, change, test, testSent, busy, words } = settings;
  const { phone, unread, failed, working, switching, turnOn, flip, tryAgain, turnedOn } = usePhone(settings);
  const failureWords = useFailureWords();
  const joined = useCommunityCheck();

  useEffect(() => {
    if (testSent) AccessibilityInfo.announceForAccessibility(t("testAlertSent"));
  }, [testSent]);

  const openSettings = () => void Linking.openSettings().catch((error) => Alert.alert(failureWords(error)));

  const allowed = phone?.permission === "allowed" ? phone : null;
  const noDevice = Boolean(allowed?.on) && !allowed?.canGet;
  const off = phone !== null && isOff(phone);
  // Only the server can say alerts are on, or that it has heard they're off. While they're being
  // turned on or off, nothing it said counts, and neither does what it said before they went off.
  const verdict = switching || (off && !data?.phoneOff) ? null : serverSaysOn;
  const notArriving = Boolean(allowed?.on) && !noDevice && verdict === false;
  const mayStillCome = off && verdict === true;
  const checking = switching || (communityId !== null && state === "loading");
  // With no answer and none on the way, such as offline, there's nothing to claim.
  const title =
    verdict === null
      ? checking
        ? "alertsChecking"
        : null
      : allowed?.on
        ? verdict
          ? "alertsOnTitle"
          : "alertsNotArriving"
        : verdict
          ? null
          : "alertsOffTitle";
  useEffect(() => {
    if (verdict === true) turnedOn();
  }, [verdict, failed, turnedOn]);
  const outOfDate = failed === t("alertsNotTurnedOn") && verdict === true;
  const slow = notArriving && data?.slow && state === "ready";
  const askAgain = (
    <Button label={t("tryAgain")} onPress={() => void tryAgain()} disabled={working || state === "loading"} />
  );

  return (
    <Screen testID="alerts-scroll" top>
      {unread ? (
        <>
          <ErrorText message={unread} />
          <Button label={t("tryAgain")} onPress={() => void tryAgain()} />
        </>
      ) : null}
      {/* No spinner for reading the phone: a tab nobody has opened would spin for ever. */}
      <Busy busy={working} />
      {data && !data.serverReady ? <Body>{t("alertsNotReady")}</Body> : null}
      {phone && phone.permission !== "allowed" ? (
        <AlertsIntro
          denied={phone.permission === "denied"}
          busy={working}
          onTurnOn={() => void turnOn()}
          onOpenSettings={openSettings}
        />
      ) : null}
      {mayStillCome ? (
        <>
          <ErrorText message={t("alertsMayStillCome")} />
          {askAgain}
        </>
      ) : null}
      <ErrorText message={(outOfDate ? null : failed) ?? (slow ? t("alertsNotTurnedOn") : null)} />
      {allowed ? (
        <>
          {noDevice ? (
            <Title>{t("alertsNoDevice")}</Title>
          ) : (
            <>
              {title ? <Title>{t(title)}</Title> : null}
              <SwitchRow
                label={t("alertsThisPhone")}
                on={allowed.on}
                onPress={() => void flip(!allowed.on)}
                disabled={working}
              />
              {notArriving ? askAgain : null}
              {allowed.on && data?.serverReady ? (
                <Button label={t("sendTestAlert")} onPress={() => void test()} disabled={busy || working} />
              ) : null}
              {testSent ? <Body>{t("testAlertSent")}</Body> : null}
            </>
          )}
        </>
      ) : null}
      {/* The rest is the person's own settings, which have nothing to do with what iOS allows. */}
      <ErrorText message={words} />
      {/* Not before the phone has been read, which is when the tab is first opened. */}
      {phone ? (
        <>
          {communityId === null ? (
            <StateMessage kind={joined.problem ?? "empty"} onRetry={joined.check} busy={joined.checking} />
          ) : null}
          {state === "offline" || state === "unavailable" ? (
            <StateMessage kind={state} onRetry={() => void tryAgain()} />
          ) : (
            <Busy busy={communityId !== null && state === "loading"} />
          )}
        </>
      ) : null}
      {data ? (
        <>
          <AlertSwitches
            settings={data.settings}
            disabled={busy || state === "loading"}
            onChange={(patch) => void change(patch)}
          />
          <RecentAlerts recent={data.recent} />
        </>
      ) : null}
    </Screen>
  );
}

export default function Alerts() {
  const { status, communityId } = useSession();
  // Drawn afresh for another community, and not at all under a lock, so nothing stays.
  return status === "signedIn" ? <AlertsTab key={communityId} /> : null;
}
