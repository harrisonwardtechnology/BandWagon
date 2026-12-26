// One of the family's places in line: waiting for a seat, or over and why.
// StandbyOffer draws the one where a seat has opened.
import { View } from "react-native";

import type { RideOverview } from "../../api/types";
import { leaveWaitlist } from "../../rides/api";
import { directionLabel, rideWhen, spokenRide, waitlistEndLabel, waitlistStatusLabel } from "../../rides/format";
import type { Line } from "../../rides/useWaitlistActions";
import { t } from "../../strings";
import { Busy, Button, ErrorText } from "../ui";
import { Card } from "./Card";
import { confirmFirst } from "./confirm";

type Entry = RideOverview["waitlists"][number];

export function WaitlistCard({ entry, line }: { entry: Entry; line: Line }) {
  const { id, eventTitle, passengerName, direction, position, waitlistLength, status, awaitingApproval, endReason } = entry;
  const title = eventTitle ?? t("rideWithoutEvent");
  const waiting = status === "waiting";

  const leave = () =>
    line.send(`leave:${id}`, undefined, (key, communityId) => leaveWaitlist(id, key, communityId));

  return (
    <View testID={`waitlist-${id}`}>
      <Card
        title={title}
        lines={[
          passengerName,
          directionLabel(direction),
          rideWhen(entry),
          endReason ? waitlistEndLabel(endReason) : waitlistStatusLabel(status),
          waiting && position !== null
            ? t("placeInLine").replace("{position}", String(position)).replace("{length}", String(waitlistLength))
            : null,
          waiting && awaitingApproval ? t("awaitingGuardian") : null,
        ]}
      >
        {waiting ? (
          <Button
            label={t("leaveWaitlist")}
            accessibilityLabel={t("leaveWaitlistFor").replace("{name}", () => passengerName).replace("{ride}", () => spokenRide(direction, eventTitle))}
            onPress={() => confirmFirst("leaveWaitlistTitle", "keepPlace", "leaveWaitlist", leave)}
            disabled={line.busy}
            plain
          />
        ) : null}
        <Busy busy={line.sending} />
        <ErrorText message={line.words} />
      </Card>
    </View>
  );
}
