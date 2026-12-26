// The Drive side of the Rides tab. Offering and driving rides go here.
import { t } from "../../strings";
import { Body, Title } from "../ui";

export function Drive() {
  return (
    <>
      <Title>{t("driveComing")}</Title>
      <Body>{t("driveComingText")}</Body>
    </>
  );
}
