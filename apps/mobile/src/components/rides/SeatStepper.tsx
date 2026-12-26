// How many seats a driver's car has for riders, the taken ones included.
import { useState } from "react";
import { AccessibilityInfo, StyleSheet, Text, View } from "react-native";

import { t } from "../../strings";
import { Body, Button, useColors } from "../ui";
import { Heading } from "./Card";
import { seatsText } from "./RequestCard";

/** What the server takes. */
const FEWEST = 1;
const MOST = 12;

type Props = {
  seatsTotal: number;
  remainingSeats: number | null;
  busy: boolean;
  /** Sends the new total. True means it worked. */
  onSave: (seats: number) => Promise<boolean>;
};

export function SeatStepper({ seatsTotal, remainingSeats, busy, onSave }: Props) {
  const colors = useColors();
  /** Null while it's the total the ride has. */
  const [picked, setPicked] = useState<number | null>(null);
  const seats = picked ?? seatsTotal;

  const change = (to: number) => {
    setPicked(to === seatsTotal ? null : to);
    AccessibilityInfo.announceForAccessibility(seatsText(to));
  };
  const save = async () => {
    if (await onSave(seats)) setPicked(null);
  };

  return (
    <>
      <Heading>{t("totalSeats")}</Heading>
      {remainingSeats === null ? null : <Body>{t("seatsStillOpen").replace("{count}", String(remainingSeats))}</Body>}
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
      <Button label={t("saveSeats")} onPress={() => void save()} disabled={busy || seats === seatsTotal} plain />
    </>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", flexWrap: "wrap", justifyContent: "center", alignItems: "center", gap: 24 },
  count: { fontSize: 28, fontWeight: "700", textAlign: "center" },
});
