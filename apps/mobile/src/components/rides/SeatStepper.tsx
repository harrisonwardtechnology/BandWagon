// How many seats a driver's car has for riders. The server takes the whole number,
// the taken seats included, but the overview only says how many are left. So this
// starts from what's left, says that it counts all of them, and sends nothing until
// the driver has set a number.
import { useState } from "react";
import { AccessibilityInfo, StyleSheet, Text, View } from "react-native";

import { t } from "../../strings";
import { Body, Button, useColors } from "../ui";
import { Heading } from "./Card";
import { seatsText } from "./RequestCard";

const FEWEST = 1;
const MOST = 8;

type Props = {
  remainingSeats: number;
  busy: boolean;
  /** Sends the whole number of rider seats. True means it worked. */
  onSave: (seats: number) => Promise<boolean>;
};

export function SeatStepper({ remainingSeats, busy, onSave }: Props) {
  const colors = useColors();
  /** Null until the driver sets one. */
  const [picked, setPicked] = useState<number | null>(null);
  const [saved, setSaved] = useState<number | null>(null);
  const seats = picked ?? Math.min(MOST, Math.max(FEWEST, remainingSeats));

  const change = (to: number) => {
    setPicked(to);
    AccessibilityInfo.announceForAccessibility(seatsText(to));
  };
  const save = async () => {
    if (await onSave(seats)) setSaved(seats);
  };

  return (
    <>
      <Heading>{t("totalSeats")}</Heading>
      <Body>{t("seatsStillOpen").replace("{count}", String(remainingSeats))}</Body>
      <Body>{t("totalSeatsText")}</Body>
      <View style={styles.row}>
        <Button
          label={t("minus")}
          accessibilityLabel={t("fewerSeats")}
          onPress={() => change(seats - 1)}
          disabled={busy || seats <= FEWEST}
        />
        <Text testID="seat-count" accessibilityLabel={seatsText(seats)} style={[styles.count, { color: colors.title }]}>
          {seats}
        </Text>
        <Button
          label={t("plus")}
          accessibilityLabel={t("moreSeats")}
          onPress={() => change(seats + 1)}
          disabled={busy || seats >= MOST}
        />
      </View>
      <Button label={t("saveSeats")} onPress={() => void save()} disabled={busy || picked === null || picked === saved} plain />
    </>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", flexWrap: "wrap", justifyContent: "center", alignItems: "center", gap: 24 },
  count: { fontSize: 28, fontWeight: "700", textAlign: "center" },
});
