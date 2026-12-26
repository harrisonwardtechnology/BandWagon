import { deviceInfo } from "../../../auth/device";
import { Body, Screen, Title, WebLink } from "../../../components/ui";
import { apiBaseUrl } from "../../../config";
import { t } from "../../../strings";

const PRODUCT_HOST = "bandwagon.club";

export default function About() {
  const host = apiBaseUrl().replace("https://", "");
  return (
    <Screen testID="about-scroll">
      <Title>{t("appName")}</Title>
      <Body>{t("tagline")}</Body>
      <Body>{t("version").replace("{version}", () => deviceInfo().appVersion)}</Body>
      {host === PRODUCT_HOST ? null : <Body>{t("server").replace("{host}", () => host)}</Body>}
      <WebLink label={t("privacyLink")} url={`${apiBaseUrl()}/privacy`} />
      <WebLink label={t("termsLink")} url={`${apiBaseUrl()}/terms`} />
      <Body>{t("builtBy")}</Body>
    </Screen>
  );
}
