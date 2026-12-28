// How a check-in went, in a color that fills the screen: green for in, red for stop,
// and neither when nobody knows. The words say it too, for anyone who can't tell the
// colors apart.
import { useEffect } from "react";
import { AccessibilityInfo, StyleSheet, Text, View } from "react-native";

import type { CheckIn, CheckInPhase } from "../../pass/useScan";
import { t, type StringKey } from "../../strings";
import { useColors } from "../ui";

export type Ended = Extract<CheckInPhase, "checkedIn" | "already" | "refused" | "failed">;

/** The same in light and dark. A failure has no color of its own, so it can't be read as either answer. */
const LOOKS: Record<Ended, { title: StringKey; background?: string }> = {
  checkedIn: { title: "scanCheckedIn", background: "#1b6e3c" },
  already: { title: "scanAlready", background: "#1d4e89" },
  refused: { title: "scanStop", background: "#a4161a" },
  failed: { title: "checkInUnsure" },
};

/** Whether there's a result to show, and not a check-in still going on. */
export const hasEnded = (checkIn: CheckIn): checkIn is CheckIn & { phase: Ended } => checkIn.phase in LOOKS;

function leftLine(ridersLeft: number | null): string | null {
  if (ridersLeft === null) return null;
  if (ridersLeft === 0) return t("everyoneIn");
  return ridersLeft === 1 ? t("oneRiderLeft") : t("manyRidersLeft").replace("{count}", String(ridersLeft));
}

function linesFor({ phase, message, riderName, ridersLeft }: CheckIn): string[] {
  const lines =
    phase === "refused" ? [message] : phase === "failed" ? [message, t("checkInUnsureText")] : [riderName ?? message, leftLine(ridersLeft)];
  return lines.filter((line): line is string => Boolean(line));
}

export function ScanResult({ checkIn }: { checkIn: CheckIn & { phase: Ended } }) {
  const colors = useColors();
  const { title, background } = LOOKS[checkIn.phase];
  const color = background ? "#ffffff" : colors.title;
  const lines = linesFor(checkIn);
  const words = [t(title), ...lines].join(". ");
  // The driver may be looking at the rider and not the phone.
  useEffect(() => {
    AccessibilityInfo.announceForAccessibility(words);
  }, [words]);
  return (
    <View testID="scan-result" style={[styles.result, { backgroundColor: background ?? colors.field }]}>
      <Text accessibilityRole="header" style={[styles.title, { color }]}>
        {t(title)}
      </Text>
      {lines.map((line) => (
        <Text key={line} style={[styles.line, { color }]}>
          {line}
        </Text>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  result: { flexGrow: 1, borderRadius: 12, padding: 24, gap: 16, justifyContent: "center" },
  // The size of the app's other titles. Like them it has no cap, so it grows with Dynamic Type.
  title: { fontSize: 28, fontWeight: "700", textAlign: "center" },
  line: { fontSize: 24, fontWeight: "600", textAlign: "center" },
});
