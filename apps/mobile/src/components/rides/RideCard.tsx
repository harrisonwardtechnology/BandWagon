// One ride in the list.
import type { RideOverview } from "../../api/types";
import { rideAt } from "../../home/dashboard";
import { rideDayAndTime, statusLabel } from "../../rides/format";
import { t } from "../../strings";
import { Card } from "./Card";

/** Tapping does nothing until there's a ride screen to open: pass `onPress` then. */
export function RideCard({ ride, onPress }: { ride: RideOverview["rides"][number]; onPress?: () => void }) {
  const when = rideAt(ride);
  return (
    <Card
      title={ride.eventTitle ?? t("rideWithoutEvent")}
      lines={[
        when && rideDayAndTime(when),
        statusLabel(ride.status),
        t("rideDriver").replace("{name}", () => ride.driverName),
      ]}
      onPress={onPress}
    />
  );
}
