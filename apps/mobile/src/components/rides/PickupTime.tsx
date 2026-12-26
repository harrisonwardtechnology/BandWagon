// An optional pickup time, for asking and for offering, in the iPhone's own picker.
// A time that has passed is never sent.
import DateTimePicker from "@react-native-community/datetimepicker";
import { useState } from "react";

import { rideDayAndTime } from "../../rides/format";
import { pickupIso } from "../../rides/pickupTime";
import { t } from "../../strings";
import { Body, Button, useColors } from "../ui";

/** `start` is where the picker sits until a time is picked. */
export function usePickupTime(start: () => Date | null) {
  const [timed, setTimed] = useState(false);
  /** Null until one is picked. */
  const [picked, setPicked] = useState<Date | null>(null);
  const [passed, setPassed] = useState(false);
  const value = timed ? (picked ?? start()) : null;
  const clearPassed = () => setPassed(false);

  return {
    /** Give these to PickupTime. */
    field: {
      timed,
      value,
      onAdd: () => setTimed(true),
      onPick: (at: Date) => {
        clearPassed();
        setPicked(at);
      },
      onRemove: () => {
        clearPassed();
        setTimed(false);
        setPicked(null);
      },
    },
    passed,
    clearPassed,
    /** What to send, with no `at` when no time was added. Null when the time has passed, which also sets `passed`. */
    check(): { at: string | undefined } | null {
      const at = value ? pickupIso(value) : undefined;
      const late = at !== undefined && at < pickupIso(new Date());
      setPassed(late);
      return late ? null : { at };
    },
  };
}

export function PickupTime({ timed, value, onAdd, onPick, onRemove }: ReturnType<typeof usePickupTime>["field"]) {
  const colors = useColors();
  if (!timed) return <Button label={t("addPickupTime")} onPress={onAdd} plain />;
  if (!value) return null;
  return (
    <>
      <Body>{rideDayAndTime(value.toISOString())}</Body>
      <DateTimePicker
        accessibilityLabel={t("pickupTime")}
        mode="datetime"
        display="inline"
        value={value}
        minimumDate={new Date()}
        accentColor={colors.accent}
        onValueChange={(_change, at) => onPick(at)}
      />
      <Button label={t("removePickupTime")} onPress={onRemove} plain />
    </>
  );
}
