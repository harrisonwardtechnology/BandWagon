// One button for each status the server says this person may set next, and no others.
import { useState } from "react";
import { Alert } from "react-native";

import type { RideOverview } from "../../api/types";
import { sessionPass } from "../../session/store";
import { t, type StringKey } from "../../strings";
import { Button, Field } from "../ui";

type Ride = RideOverview["rides"][number];
export type NextStatus = Exclude<Ride["status"], "confirmed">;

/** The ride's own steps. The next one is the large button. */
const STEPS: [NextStatus, StringKey][] = [
  ["driver_en_route", "stepOnMyWay"],
  ["arrived", "stepArrived"],
  ["picked_up", "stepPickedUp"],
  ["completed", "stepComplete"],
];

/** The server takes one line of this many characters. */
const MAX_REASON = 300;

type Props = {
  ride: Ride;
  busy: boolean;
  /** Sends it. True means it worked. */
  onStep: (toStatus: NextStatus, reason?: string) => Promise<boolean>;
};

export function RideDayButtons({ ride, busy, onStep }: Props) {
  /** Here only until it's sent. */
  const [reason, setReason] = useState("");
  const may = (status: NextStatus) => ride.nextStatuses.includes(status);

  const cancel = async () => {
    if (await onStep("cancelled", reason.trim() || undefined)) setReason("");
  };

  /** For the two that end the ride, with no taking them back in the app. */
  const askFirst = (title: StringKey, label: StringKey, send: () => Promise<unknown>) => {
    // An alert stays up through a lock, and then its button must do nothing.
    const stillOpen = sessionPass();
    Alert.alert(t(title), undefined, [
      { text: t("keepRide"), style: "cancel" },
      {
        text: t(label),
        style: "destructive",
        onPress: () => {
          if (stillOpen()) void send();
        },
      },
    ]);
  };

  return (
    <>
      {STEPS.filter(([status]) => may(status)).map(([status, label]) => (
        <Button key={status} label={t(label)} onPress={() => void onStep(status)} disabled={busy} large />
      ))}
      {may("no_show") ? (
        <Button
          label={t("markNoShow")}
          onPress={() => askFirst("noShowTitle", "markNoShow", () => onStep("no_show"))}
          disabled={busy}
          plain
        />
      ) : null}
      {may("cancelled") ? (
        <>
          <Field label={t("cancelReason")} value={reason} onChangeText={setReason} maxLength={MAX_REASON} />
          <Button
            label={t("cancelRide")}
            onPress={() => askFirst("cancelRideTitle", "cancelRide", cancel)}
            disabled={busy}
            plain
          />
        </>
      ) : null}
    </>
  );
}
