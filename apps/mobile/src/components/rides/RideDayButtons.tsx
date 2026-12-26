// One button for each status the server says this person may set next, and no others.
import { useEffect, useState } from "react";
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

/** For the two that end the ride, with no taking them back in the app. */
function askFirst(title: StringKey, label: StringKey, send: () => Promise<unknown>) {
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
}

/** How long the buttons wait after a step: the next one is drawn where the last one was tapped. */
const HOLD_MS = 1000;

/**
 * True from the first draw of a new status until the hold is over, so a second tap
 * can't press a step nobody has read. A step that failed leaves the status, and so
 * holds nothing. It's a timer and not the clock: see src/rides/useNow.ts.
 */
function useHold(status: Ride["status"]): boolean {
  /** The status whose buttons may be pressed. */
  const [settled, setSettled] = useState(status);
  const holding = settled !== status;
  useEffect(() => {
    if (!holding) return;
    const timer = setTimeout(() => setSettled(status), HOLD_MS);
    return () => clearTimeout(timer);
  }, [holding, status]);
  return holding;
}

type OnStep = (toStatus: NextStatus, reason?: string) => Promise<boolean>;

/** On its own, so what was typed goes when the field does. */
function CancelRide({ busy, onStep }: { busy: boolean; onStep: OnStep }) {
  /** Here only until it's sent. */
  const [reason, setReason] = useState("");
  const cancel = async () => {
    if (await onStep("cancelled", reason.trim() || undefined)) setReason("");
  };
  return (
    <>
      <Field label={t("cancelReason")} value={reason} onChangeText={setReason} maxLength={MAX_REASON} />
      <Button
        label={t("cancelRide")}
        onPress={() => askFirst("cancelRideTitle", "cancelRide", cancel)}
        disabled={busy}
        plain
      />
    </>
  );
}

type Props = {
  ride: Ride;
  busy: boolean;
  /** Sends it. True means it worked. */
  onStep: OnStep;
};

export function RideDayButtons({ ride, busy, onStep }: Props) {
  const wait = useHold(ride.status) || busy;
  const may = (status: NextStatus) => ride.nextStatuses.includes(status);
  return (
    <>
      {STEPS.filter(([status]) => may(status)).map(([status, label]) => (
        <Button key={status} label={t(label)} onPress={() => void onStep(status)} disabled={wait} large />
      ))}
      {may("no_show") ? (
        <Button
          label={t("markNoShow")}
          onPress={() => askFirst("noShowTitle", "markNoShow", () => onStep("no_show"))}
          disabled={wait}
          plain
        />
      ) : null}
      {may("cancelled") ? <CancelRide busy={wait} onStep={onStep} /> : null}
    </>
  );
}
