// A ride request. For a child the person helps, the server leaves most of it out.
import type { RideOverview } from "../../api/types";
import { directionLabel, rideDayAndTime, rideWhen, statusLabel } from "../../rides/format";
import { t } from "../../strings";
import { Card } from "./Card";

type Request = RideOverview["requests"][number];

export const seatsText = (seats: number) =>
  t(seats === 1 ? "oneSeat" : "manySeats").replace("{count}", String(seats));

/** The numbers of seats to pick from, for asking and for offering. */
export const seatOptions = () => [1, 2, 3, 4, 5, 6, 7, 8].map((value) => ({ value, label: String(value), spoken: seatsText(value) }));

/** A request carries no event time of its own, so it comes from the overview's events. */
function requestWhen(request: Request, events: RideOverview["events"]): string | null {
  const { requestedPickupAt, eventId, eventTitle, publicRef } = request;
  if (requestedPickupAt) return t("pickupAt").replace("{when}", rideDayAndTime(requestedPickupAt));
  const event = events.find((one) => one.id === eventId);
  if (event) return rideWhen({ eventStartsAt: event.startsAt, eventAllDay: event.allDay });
  // For a helped child, or an event that isn't listed, the time is unknown here and not unset.
  return eventTitle === null && publicRef !== null ? rideWhen({}) : null;
}

type Props = { request: Request; events: RideOverview["events"]; onPress?: () => void };

/** With `onPress`, the short view for the list, which names who has offered. */
export function RequestCard({ request, events, onPress }: Props) {
  const { passengerName, status, direction, seatsNeeded, pickupArea, dropoffArea, offers } = request;
  return (
    <Card
      title={request.eventTitle ?? t("rideWithoutEvent")}
      lines={[
        passengerName,
        statusLabel(status),
        direction && directionLabel(direction),
        seatsNeeded === null ? null : seatsText(seatsNeeded),
        requestWhen(request, events),
        pickupArea && t("pickupAreaLine").replace("{area}", () => pickupArea),
        dropoffArea && t("dropoffAreaLine").replace("{area}", () => dropoffArea),
        ...(onPress ? offers.map((offer) => t("offerFrom").replace("{name}", () => offer.driverName)) : []),
      ]}
      onPress={onPress}
    />
  );
}
