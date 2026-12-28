// What both people compare in a pickup check, large enough to hold up, and the card
// that takes its place once the server says the pickup is verified.
import { useEffect } from "react";
import { AccessibilityInfo, StyleSheet, Text, View } from "react-native";

import { t } from "../../strings";

/** The website's colors for the same words, the same in light and dark, so any two screens match. */
const BACKGROUNDS = new Map([
  ["blue", "#dbeafe"],
  ["pink", "#fce7f3"],
  ["green", "#dcfce7"],
  ["orange", "#ffedd5"],
  ["purple", "#f3e8ff"],
  ["yellow", "#fef3c7"],
]);
/** For a color this app doesn't know. None of the others, so it can't be read as one of them. */
const UNKNOWN = "#e5e7eb";
const INK = "#071a33";
const VERIFIED = { background: "#1b6e3c", text: "#ffffff" };

/** Read out by VoiceOver when it appears, since it can come from the other phone. */
function useSaid(words: string) {
  useEffect(() => {
    AccessibilityInfo.announceForAccessibility(words);
  }, [words]);
}

export function PickupPhrase({ color, word, icon }: { color: string; word: string; icon: string }) {
  const phrase = `${color} ${word}`;
  useSaid(phrase);
  return (
    <View
      accessible
      accessibilityLabel={phrase}
      style={[styles.card, { backgroundColor: BACKGROUNDS.get(color.toLowerCase()) ?? UNKNOWN }]}
    >
      <Text style={[styles.icon, { color: INK }]}>{icon}</Text>
      <Text style={[styles.phrase, { color: INK }]}>{phrase}</Text>
    </View>
  );
}

export function PickupVerified() {
  useSaid(t("pickupVerified"));
  return (
    <View style={[styles.card, { backgroundColor: VERIFIED.background }]}>
      <Text accessibilityRole="header" style={[styles.verified, { color: VERIFIED.text }]}>
        {t("pickupVerified")}
      </Text>
      <Text style={[styles.line, { color: VERIFIED.text }]}>{t("pickupVerifiedText")}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  card: { borderRadius: 12, paddingHorizontal: 16, paddingVertical: 32, gap: 12, alignItems: "center" },
  icon: { fontSize: 72, textAlign: "center" },
  phrase: { fontSize: 40, fontWeight: "800", textAlign: "center" },
  verified: { fontSize: 28, fontWeight: "700", textAlign: "center" },
  line: { fontSize: 17, textAlign: "center" },
});
