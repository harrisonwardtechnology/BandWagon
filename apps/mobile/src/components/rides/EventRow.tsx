// An upcoming event. Tapping it asks for a ride to it.
import type { RideOverview } from "../../api/types";
import { eventWhen } from "../../home/dashboard";
import { Card } from "./Card";

export function EventRow({ event, onPress }: { event: RideOverview["events"][number]; onPress: () => void }) {
  return <Card title={event.title} lines={[eventWhen(event), event.locationName]} onPress={onPress} />;
}
