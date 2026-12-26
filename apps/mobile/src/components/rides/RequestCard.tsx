// A ride request. For a child the person helps, the server leaves most of it out.
import type { RideOverview } from "../../api/types";
import { directionLabel, rideWhen, statusLabel } from "../../rides/format";
import { t } from "../../strings";
import { Card } from "./Card";

type Request = RideOverview["requests"][number];

export const seatsText = (seats: number) =>
  t(seats === 1 ? "oneSeat" : "manySeats").replace("{count}", String(seats));

/** The numbers of seats to pick from, for asking and for offering. */
export const seatOptions = () => [1, 2, 3, 4, 5, 6, 7, 8].map((value) => ({ value, label: String(value), spoken: seatsText(value) }));

function requestWhen(request: Request): string | null {
  const { requestedPickupAt, eventStartsAt, eventTitle, publicRef } = request;
  if (requestedPickupAt) return t("pickupAt").replace("{when}", rideWhen(request));
  // For a helped child, or an event the person may not see, the time is unknown here and not unset.
  const unknown = eventStartsAt === null && (eventTitle !== null || publicRef === null);
  return unknown ? null : rideWhen(request);
}

type Props = { request: Request; onPress?: () => void };

/** With `onPress`, the short view for the list, which names who has offered. */
export function RequestCard({ request, onPress }: Props) {
  const { passengerName, status, direction, seatsNeeded, pickupArea, dropoffArea, offers } = request;
  return (
    <Card
      title={request.eventTitle ?? t("rideWithoutEvent")}
      lines={[
        passengerName,
        statusLabel(status),
        direction && directionLabel(direction),
        seatsNeeded === null ? null : seatsText(seatsNeeded),
        requestWhen(request),
        pickupArea && t("pickupAreaLine").replace("{area}", () => pickupArea),
        dropoffArea && t("dropoffAreaLine").replace("{area}", () => dropoffArea),
        ...(onPress ? offers.map((offer) => t("offerFrom").replace("{name}", () => offer.driverName)) : []),
      ]}
      onPress={onPress}
    />
  );
}
