// A seat that opened for someone in line, to take or pass on before the offer ends.
import { View } from "react-native";

import type { RideOverview } from "../../api/types";
import { answerStandby } from "../../rides/api";
import { directionLabel, rideTime, rideWhen } from "../../rides/format";
import type { Line } from "../../rides/useWaitlistActions";
import { t } from "../../strings";
import { Busy, Button, ErrorText } from "../ui";
import { Card } from "./Card";
import { confirmFirst } from "./confirm";

type Entry = RideOverview["waitlists"][number];

// By the phone's clock. It takes the whole entry, which is new after every read, so
// the React Compiler can't keep an answer from before the last one.
const isOver = ({ standbyOfferExpiresAt }: Entry) =>
  standbyOfferExpiresAt !== null && Date.parse(standbyOfferExpiresAt) <= Date.now();

export function StandbyOffer({ entry, line }: { entry: Entry; line: Line }) {
  const { id, eventTitle, passengerName, direction, standbyOfferExpiresAt } = entry;
  const title = eventTitle ?? t("rideWithoutEvent");
  const over = isOver(entry);
  const spoken = (key: "takeSeatFor" | "noThanksFor") =>
    t(key).replace("{name}", () => passengerName).replace("{event}", () => title);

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
            : t("offerEndsAt").replace("{time}", rideTime(standbyOfferExpiresAt)),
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
