// An optional time in the iPhone's own picker: a pickup time for asking and for
// offering, or when a trusted adult's access ends. A time that has passed is never sent.
import DateTimePicker from "@react-native-community/datetimepicker";
import { useState } from "react";

import { rideDayAndTime } from "../../rides/format";
import { pickupIso } from "../../rides/pickupTime";
import { useNow } from "../../rides/useNow";
import { t, type StringKey } from "../../strings";
import { Body, Button, useColors } from "../ui";

/**
 * `start` is where the picker sits until a time is picked, worked out from `now`:
 * the moment the time was added, so it stays put while the form is open and a second
 * try sends the same one. With `mustBeLater`, the minute that is now counts as passed.
 */
export function usePickupTime(start: (now: Date) => Date | null, { mustBeLater = false } = {}) {
  const [timed, setTimed] = useState(false);
  /** Null until one is picked. */
  const [picked, setPicked] = useState<Date | null>(null);
  const [passed, setPassed] = useState(false);
  const [since, setSince] = useState(() => new Date());
  const value = timed ? (picked ?? start(since)) : null;
  const clearPassed = () => setPassed(false);

  return {
    /** Give these to PickupTime. */
    field: {
      timed,
      value,
      onAdd: () => {
        setSince(new Date());
        setTimed(true);
      },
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
    /** For when what the start follows is chosen anew, such as another event. */
    restart: () => {
      clearPassed();
      setSince(new Date());
    },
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
  disabled?: boolean;
  words?: typeof PICKUP;
  /** How the picked time reads above the picker. */
  format?: (iso: string) => string;
};

export function PickupTime({
  timed,
  value,
  onAdd,
  onPick,
  onRemove,
  disabled,
  words = PICKUP,
  format = rideDayAndTime,
}: Props) {
  const colors = useColors();
  const now = useNow();
  if (!timed) return <Button label={t(words.add)} onPress={onAdd} disabled={disabled} plain />;
  if (!value) return null;
  return (
    <>
      <Body>{format(value.toISOString())}</Body>
      <DateTimePicker
        accessibilityLabel={t(words.label)}
        mode="datetime"
        display="inline"
        value={value}
        disabled={disabled}
        minimumDate={new Date(now)}
        accentColor={colors.accent}
        onValueChange={(_change, at) => onPick(at)}
      />
      <Button label={t(words.remove)} onPress={onRemove} disabled={disabled} plain />
    </>
  );
}
