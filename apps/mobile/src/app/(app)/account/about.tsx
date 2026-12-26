import { deviceInfo } from "../../../auth/device";
import { Body, Screen, Title, WebLink } from "../../../components/ui";
import { apiBaseUrl } from "../../../config";
import { t } from "../../../strings";

export default function About() {
  return (
    <Screen testID="about-scroll">
      <Title>{t("appName")}</Title>
      <Body>{t("tagline")}</Body>
      <Body>{t("version").replace("{version}", () => deviceInfo().appVersion)}</Body>
      <WebLink label={t("privacyLink")} url={`${apiBaseUrl()}/privacy`} />
      <WebLink label={t("termsLink")} url={`${apiBaseUrl()}/terms`} />
      <Body>{t("builtBy")}</Body>
    </Screen>
  );
}
