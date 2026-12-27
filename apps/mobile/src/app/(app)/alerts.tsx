// The Alerts tab. What iOS and this iPhone say decides what it shows, then the server.
// It's the only place that asks for permission, and only from Turn On Alerts.
import { useFocusEffect } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { AccessibilityInfo, Alert, AppState, Linking } from "react-native";

import { askForAlerts } from "../../alerts/permission";
import { switchAlerts, syncAlerts } from "../../alerts/sync";
import { readPhoneAlerts, useAlertSettings, within, type PhoneAlerts } from "../../alerts/useAlertSettings";
import { AlertsIntro } from "../../components/alerts/AlertsIntro";
import { AlertSwitches } from "../../components/alerts/AlertSwitches";
import { RecentAlerts } from "../../components/alerts/RecentAlerts";
import { StateMessage } from "../../components/StateScreen";
import { SwitchRow } from "../../components/SwitchRow";
import { Body, Busy, Button, ErrorText, Screen, Title } from "../../components/ui";
import { useFailureWords } from "../../reporting/useFailureWords";
import { useSession } from "../../session/SessionProvider";
import { t } from "../../strings";

/** What this iPhone says, and the two things the person can do about it here. */
function usePhone(refresh: () => Promise<void>, onAct: () => void) {
  const failureWords = useFailureWords();
  // Held in a ref, so a new function on each draw doesn't start the reading again.
  const explain = useRef(failureWords);
  explain.current = failureWords;
  const [phone, setPhone] = useState<PhoneAlerts | null>(null);
  const [unread, setUnread] = useState<string | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [working, setWorking] = useState(false);
  const acting = useRef(false);
  const reads = useRef(0);

  const look = useCallback(async () => {
    const mine = ++reads.current;
    try {
      const next = await readPhoneAlerts();
      if (mine !== reads.current) return;
      setPhone(next);
      setUnread(null);
    } catch (error) {
      if (mine !== reads.current) return;
      setPhone(null);
      setUnread(explain.current(error));
    }
  }, []);

  // The person may have been to iOS Settings.
  useFocusEffect(
    useCallback(() => {
      void look();
      const front = AppState.addEventListener("change", (state) => {
        if (state !== "active") return;
        setFailed(null);
        void look();
        void refresh();
      });
      return () => front.remove();
    }, [look, refresh]),
  );

  const run = async (work: () => Promise<void>) => {
    if (acting.current) return;
    acting.current = true;
    setWorking(true);
    setFailed(null);
    onAct();
    try {
      await work();
    } catch (error) {
      setFailed(explain.current(error));
    }
    await look();
    // Not waited for, so the controls are free again. It's loading from here on.
    void refresh();
    acting.current = false;
    setWorking(false);
  };

  const turnOn = () =>
    run(async () => {
      const answer = await askForAlerts();
      // What the person said shows at once, while Apple is still asked for a token.
      await look();
      if (answer !== "allowed") return;
      if (!(await within(syncAlerts()))) setFailed(t("alertsNotTurnedOn"));
    });

  const flip = (on: boolean) =>
    run(async () => {
      if (!(await within(switchAlerts(on))) && on) setFailed(t("alertsNotTurnedOn"));
    });

  const tryAgain = () => {
    setFailed(null);
    void look();
    void refresh();
  };

  return { phone, unread, failed, working, turnOn, flip, tryAgain };
}

function AlertsTab() {
  const { communityId } = useSession();
  const { data, state, refresh, change, test, testSent, busy, words, clear } = useAlertSettings();
  const { phone, unread, failed, working, turnOn, flip, tryAgain } = usePhone(refresh, clear);
  const failureWords = useFailureWords();

  useEffect(() => {
    if (testSent) AccessibilityInfo.announceForAccessibility(t("testAlertSent"));
  }, [testSent]);

  const openSettings = () => void Linking.openSettings().catch((error) => Alert.alert(failureWords(error)));

  const allowed = phone?.permission === "allowed" ? phone : null;
  const noDevice = Boolean(allowed?.on) && (!allowed?.canGet || data?.trouble === "noToken");
  // Only once it has settled, or what was read before a change would show for a moment.
  const notArriving = Boolean(allowed?.on) && !noDevice && !working && state === "ready" && data?.thisPhone.alertsOn === false;
  const title = !allowed?.on ? "alertsOffTitle" : notArriving ? "alertsNotArriving" : "alertsOnTitle";

  return (
    <Screen testID="alerts-scroll" top>
      {unread ? (
        <>
          <ErrorText message={unread} />
          <Button label={t("tryAgain")} onPress={tryAgain} />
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
      <ErrorText message={failed ?? (notArriving && data?.trouble === "slow" ? t("alertsNotTurnedOn") : null)} />
      {allowed ? (
        <>
          {noDevice ? (
            <Title>{t("alertsNoDevice")}</Title>
          ) : (
            <>
              <Title>{t(title)}</Title>
              <SwitchRow
                label={t("alertsThisPhone")}
                on={allowed.on}
                onPress={() => void flip(!allowed.on)}
                disabled={working}
              />
              {notArriving ? <Button label={t("tryAgain")} onPress={tryAgain} disabled={working} /> : null}
              {allowed.on && data?.serverReady ? (
                <Button label={t("sendTestAlert")} onPress={() => void test()} disabled={busy || working} />
              ) : null}
              {testSent ? <Body>{t("testAlertSent")}</Body> : null}
            </>
          )}
          <ErrorText message={words} />
          {communityId === null ? <StateMessage kind="empty" /> : null}
          {state === "offline" || state === "unavailable" ? (
            <StateMessage kind={state} onRetry={() => void refresh()} />
          ) : (
            <Busy busy={communityId !== null && state === "loading"} />
          )}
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
