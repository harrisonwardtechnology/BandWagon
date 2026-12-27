// What the Alerts tab shows until iOS allows alerts: what they're for and one button,
// or where to turn them back on.
import { t } from "../../strings";
import { Body, Button, Title } from "../ui";

type Props = {
  /** The person said no, so only Settings can change it. */
  denied: boolean;
  busy: boolean;
  onTurnOn: () => void;
  onOpenSettings: () => void;
};

export function AlertsIntro({ denied, busy, onTurnOn, onOpenSettings }: Props) {
  return (
    <>
      <Title>{t(denied ? "alertsDeniedTitle" : "alertsIntroTitle")}</Title>
      <Body>{t(denied ? "alertsDeniedText" : "alertsIntroText")}</Body>
      {denied ? (
        <Button label={t("openSettings")} onPress={onOpenSettings} />
      ) : (
        <Button label={t("turnOnAlerts")} onPress={onTurnOn} disabled={busy} large />
      )}
    </>
  );
}
