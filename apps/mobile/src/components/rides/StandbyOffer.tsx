// A seat that opened for someone in line, to take or pass on before the offer ends.
import { View } from "react-native";

import type { RideOverview } from "../../api/types";
import { answerStandby } from "../../rides/api";
import { directionLabel, rideTimeFrom, rideWhen, spokenRide } from "../../rides/format";
import type { Line } from "../../rides/useWaitlistActions";
import { t } from "../../strings";
import { Busy, Button, ErrorText } from "../ui";
import { Card } from "./Card";
import { confirmFirst } from "./confirm";

type Entry = RideOverview["waitlists"][number];

/** `now` is the phone's clock as the screen draws. It's passed in so that nothing keeps an old answer. */
export function StandbyOffer({ entry, line, now }: { entry: Entry; line: Line; now: number }) {
  const { id, eventTitle, passengerName, direction, standbyOfferExpiresAt } = entry;
  const title = eventTitle ?? t("rideWithoutEvent");
  const over = standbyOfferExpiresAt !== null && Date.parse(standbyOfferExpiresAt) <= now;
  const spoken = (key: "takeSeatFor" | "noThanksFor") =>
    t(key).replace("{name}", () => passengerName).replace("{ride}", () => spokenRide(direction, eventTitle));

  const answer = (accept: boolean) =>
    line.send(`standby:${id}`, { accept }, (key, communityId) => answerStandby(id, accept, key, communityId));

  return (
    <View testID={`waitlist-${id}`}>
      <Card
        title={t(over ? "offerHasEnded" : "seatOpened")}
        lines={[
          title,
          passengerName,
          directionLabel(direction),
          rideWhen(entry),
          over || standbyOfferExpiresAt === null
            ? null
            : t("offerEndsAt").replace("{time}", rideTimeFrom(standbyOfferExpiresAt, now)),
        ]}
      >
        {over ? null : (
          <>
            <Button
              label={t("takeSeat")}
              accessibilityLabel={spoken("takeSeatFor")}
              onPress={() => answer(true)}
              disabled={line.busy}
              large
            />
            <Button
              label={t("noThanks")}
              accessibilityLabel={spoken("noThanksFor")}
              onPress={() => confirmFirst("passSeatTitle", "keepOffer", "noThanks", () => answer(false))}
              disabled={line.busy}
              plain
            />
          </>
        )}
        <Busy busy={line.sending} />
        <ErrorText message={line.words} />
      </Card>
    </View>
  );
}
