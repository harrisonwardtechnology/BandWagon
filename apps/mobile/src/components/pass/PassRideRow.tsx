// One ride on the Pass tab. A tap opens its passes, and only the ride's ID goes along.
import { router } from "expo-router";

import type { RideOverview } from "../../api/types";
import { rideWhen, statusLabel } from "../../rides/format";
import { t } from "../../strings";
import { Card } from "../rides/Card";

export function PassRideRow({ ride }: { ride: RideOverview["rides"][number] }) {
  const { id, eventTitle, status, passengerNames } = ride;
  return (
    <Card
      title={eventTitle ?? t("rideWithoutEvent")}
      lines={[
        rideWhen(ride),
        statusLabel(status),
        passengerNames.length ? t("rideRiders").replace("{names}", () => passengerNames.join(", ")) : null,
      ]}
      onPress={() => router.push({ pathname: "/pass/show/[rideId]", params: { rideId: id } })}
    />
  );
}
