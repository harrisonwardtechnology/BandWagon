// An optional time in the iPhone's own picker: a pickup time for asking and for
// offering, or when a trusted adult's access ends. A time that has passed is never sent.
import DateTimePicker from "@react-native-community/datetimepicker";
import { useState } from "react";

import { rideDayAndTime } from "../../rides/format";
import { pickupIso } from "../../rides/pickupTime";
import { t, type StringKey } from "../../strings";
import { Body, Button, useColors } from "../ui";

/**
 * `start` is where the picker sits until a time is picked. With `mustBeLater`, the
 * minute that is now counts as passed.
 */
export function usePickupTime(start: () => Date | null, { mustBeLater = false } = {}) {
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
      const soonest = mustBeLater ? new Date().toISOString() : pickupIso(new Date());
      const late = at !== undefined && at < soonest;
      setPassed(late);
      return late ? null : { at };
    },
  };
}

const PICKUP: { add: StringKey; label: StringKey; remove: StringKey } = {
  add: "addPickupTime",
  label: "pickupTime",
  remove: "removePickupTime",
};

type Props = ReturnType<typeof usePickupTime>["field"] & {
  words?: typeof PICKUP;
  /** How the picked time reads above the picker. */
  format?: (iso: string) => string;
};

export function PickupTime({ timed, value, onAdd, onPick, onRemove, words = PICKUP, format = rideDayAndTime }: Props) {
  const colors = useColors();
  if (!timed) return <Button label={t(words.add)} onPress={onAdd} plain />;
  if (!value) return null;
  return (
    <>
      <Body>{format(value.toISOString())}</Body>
      <DateTimePicker
        accessibilityLabel={t(words.label)}
        mode="datetime"
        display="inline"
        value={value}
        minimumDate={new Date()}
        accentColor={colors.accent}
        onValueChange={(_change, at) => onPick(at)}
      />
      <Button label={t(words.remove)} onPress={onRemove} plain />
    </>
  );
}
