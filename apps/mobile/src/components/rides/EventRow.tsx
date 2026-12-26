// An event. Tapping it asks for a ride to it.
import type { RideOverview } from "../../api/types";
import { eventWhen } from "../../home/dashboard";
import { Card } from "./Card";

type Props = {
  event: RideOverview["events"][number];
  /** The phone's clock as the screen draws. */
  now: number;
  onPress: () => void;
};

export function EventRow({ event, now, onPress }: Props) {
  return <Card title={event.title} lines={[eventWhen(event, now), event.locationName]} onPress={onPress} />;
}
