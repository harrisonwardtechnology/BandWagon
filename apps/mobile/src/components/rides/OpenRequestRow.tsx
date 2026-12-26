// Another family's request that needs a driver. The server sends a general area and
// no address, and nothing here names the rider.
import type { RideOverview } from "../../api/types";
import { directionLabel, rideWhen } from "../../rides/format";
import { t } from "../../strings";
import { Button } from "../ui";
import { Card } from "./Card";
import { seatsText } from "./RequestCard";

type Props = {
  request: RideOverview["openRequests"][number];
  /** Left out where no offer can be started. A request already offered on has no button. */
  onOffer?: () => void;
};

export function OpenRequestRow({ request, onOffer }: Props) {
  const { direction, seatsNeeded, requestedPickupAt, pickupArea, myOffer } = request;
  const title = request.eventTitle ?? t("rideWithoutEvent");
  return (
    <Card
      title={title}
      lines={[
        requestedPickupAt ? t("pickupAt").replace("{when}", rideWhen(request)) : rideWhen(request),
        direction && directionLabel(direction),
        seatsNeeded === null ? null : seatsText(seatsNeeded),
        pickupArea && t("pickupAreaLine").replace("{area}", () => pickupArea),
        myOffer &&
          (myOffer.seatsOffered === null
            ? t("youOffered")
            : t("youOfferedSeats").replace("{seats}", seatsText(myOffer.seatsOffered))),
      ]}
    >
      {onOffer && !myOffer ? (
        <Button
          label={t("offerRide")}
          accessibilityLabel={t("offerRideFor").replace("{event}", () => title)}
          onPress={onOffer}
        />
      ) : null}
    </Card>
  );
}
