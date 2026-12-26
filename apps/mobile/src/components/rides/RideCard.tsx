// One ride: who, when and how it's going.
import { router } from "expo-router";

import type { RideOverview } from "../../api/types";
import { rideWhen, statusLabel } from "../../rides/format";
import { t, type StringKey } from "../../strings";
import { Card } from "./Card";

type Ride = RideOverview["rides"][number];

/** What each status means to the family waiting for the ride. One the app doesn't know has only its status line. */
const FOR_RIDERS: Record<Ride["status"], StringKey> = {
  confirmed: "riderConfirmed",
  driver_en_route: "riderOnTheWay",
  arrived: "riderArrived",
  picked_up: "riderPickedUp",
  completed: "riderCompleted",
  cancelled: "riderCancelled",
  no_show: "riderNoShow",
};

export const openRide = (id: string) => router.push({ pathname: "/rides/ride/[id]", params: { id } });

/** With `onPress`, the short view for a list. Without it, who is riding too, and the rider's side in a plain line. */
export function RideCard({ ride, onPress }: { ride: Ride; onPress?: () => void }) {
  const { status, role, driverName, passengerNames } = ride;
  return (
    <Card
      title={ride.eventTitle ?? t("rideWithoutEvent")}
      lines={[
        rideWhen(ride),
        statusLabel(status),
        t("rideDriver").replace("{name}", () => driverName),
        ...(onPress
          ? []
          : [
              passengerNames.length ? t("rideRiders").replace("{names}", () => passengerNames.join(", ")) : null,
              role === "rider" && FOR_RIDERS[status] ? t(FOR_RIDERS[status]) : null,
            ]),
      ]}
      onPress={onPress}
    />
  );
}
