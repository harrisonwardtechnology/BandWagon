// A ride request. For a child the person helps, the server leaves most of it out.
import type { RideOverview } from "../../api/types";
import { directionLabel, rideDayAndTime, statusLabel } from "../../rides/format";
import { t } from "../../strings";
import { Card } from "./Card";

type Request = RideOverview["requests"][number];

export const seatsText = (seats: number) =>
  t(seats === 1 ? "oneSeat" : "manySeats").replace("{count}", String(seats));

/** With `onPress`, the short view for the list, which names who has offered. */
export function RequestCard({ request, onPress }: { request: Request; onPress?: () => void }) {
  const { passengerName, status, direction, seatsNeeded, requestedPickupAt, pickupArea, dropoffArea, offers } = request;
  return (
    <Card
      title={request.eventTitle ?? t("rideWithoutEvent")}
      lines={[
        passengerName,
        statusLabel(status),
        direction && directionLabel(direction),
        seatsNeeded === null ? null : seatsText(seatsNeeded),
        requestedPickupAt && t("pickupAt").replace("{when}", rideDayAndTime(requestedPickupAt)),
        pickupArea && t("pickupAreaLine").replace("{area}", () => pickupArea),
        dropoffArea && t("dropoffAreaLine").replace("{area}", () => dropoffArea),
        ...(onPress ? offers.map((offer) => t("offerFrom").replace("{name}", () => offer.driverName)) : []),
      ]}
      onPress={onPress}
    />
  );
}
