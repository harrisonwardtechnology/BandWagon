// One driver's offer on a request.
import type { RideOverview } from "../../api/types";
import { rideDayAndTime } from "../../rides/format";
import { t } from "../../strings";
import { Button } from "../ui";
import { Card } from "./Card";
import { seatsText } from "./RequestCard";

type Props = {
  offer: RideOverview["requests"][number]["offers"][number];
  /** Left out when there's nothing for this person to accept. */
  onAccept?: () => void;
  busy: boolean;
};

export function OfferRow({ offer, onAccept, busy }: Props) {
  const { driverName, status, seatsOffered, proposedPickupAt } = offer;
  return (
    <Card
      title={driverName}
      lines={[
        seatsOffered === null ? null : seatsText(seatsOffered),
        proposedPickupAt && t("pickupAt").replace("{when}", rideDayAndTime(proposedPickupAt)),
        status === "accepted" ? t("offerAccepted") : null,
      ]}
    >
      {onAccept ? (
        <Button
          label={t("acceptOffer")}
          accessibilityLabel={t("acceptOfferFrom").replace("{name}", () => driverName)}
          onPress={onAccept}
          disabled={busy}
        />
      ) : null}
    </Card>
  );
}
