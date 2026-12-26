import { StateScreen } from "../../components/StateScreen";
import { t } from "../../strings";

export default function Alerts() {
  return <StateScreen kind="comingSoon" testID="coming-alerts-scroll" title={t("alertsComing")} message={t("alertsComingText")} />;
}
