import { StateScreen } from "../../components/StateScreen";
import { t } from "../../strings";

export default function Rides() {
  return <StateScreen kind="comingSoon" testID="coming-rides-scroll" title={t("ridesComing")} message={t("ridesComingText")} />;
}
