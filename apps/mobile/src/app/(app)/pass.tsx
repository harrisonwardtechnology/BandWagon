import { StateScreen } from "../../components/StateScreen";
import { t } from "../../strings";

export default function Pass() {
  return <StateScreen kind="comingSoon" testID="coming-pass-scroll" title={t("passComing")} message={t("passComingText")} />;
}
