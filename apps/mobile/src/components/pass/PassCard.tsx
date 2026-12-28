// One rider's pass: the picture the driver scans, a button that shows it, or that
// they're checked in.
import { useEffect } from "react";
import { AccessibilityInfo, Image, StyleSheet, Text, View } from "react-native";

import type { RidePassesResponse } from "../../api/types";
import { t } from "../../strings";
import { Button } from "../ui";

/** The same in light and dark: a scanner needs the picture on white. */
const PASS = { background: "#ffffff", text: "#071a33" };
const USED = { background: "#1b6e3c", text: "#ffffff" };

/** Fits the narrowest iPhone, inside the screen's and the card's own space. */
const PICTURE = 240;

/** Read out by VoiceOver when it appears, since nothing was tapped. */
function CheckedIn({ name }: { name: string }) {
  useEffect(() => {
    AccessibilityInfo.announceForAccessibility(`${name}. ${t("passCheckedIn")}`);
  }, [name]);
  return <Text style={[styles.checkedIn, { color: USED.text }]}>{t("passCheckedIn")}</Text>;
}

type Props = {
  pass: RidePassesResponse["passes"][number];
  /** Whether this is the one pass whose picture is drawn. */
  open: boolean;
  onOpen: () => void;
};

export function PassCard({ pass, open, onOpen }: Props) {
  const { name, qr, checkedInAt } = pass;
  const colors = checkedInAt ? USED : PASS;
  return (
    <View testID="pass-card" style={[styles.card, { backgroundColor: colors.background }]}>
      <Text accessibilityRole="header" style={[styles.name, { color: colors.text }]}>
        {name}
      </Text>
      {checkedInAt ? <CheckedIn name={name} /> : null}
      {qr && !checkedInAt && open ? (
        <Image
          accessible
          accessibilityRole="image"
          accessibilityLabel={t("passFor").replace("{name}", () => name)}
          // React Native keeps a drawn picture for later unless it's told to reload.
          source={{ uri: qr, cache: "reload" }}
          style={styles.picture}
        />
      ) : null}
      {qr && !checkedInAt && !open ? <Button label={t("showPassNamed").replace("{name}", () => name)} onPress={onOpen} /> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  card: { borderRadius: 12, padding: 16, gap: 12, alignItems: "center" },
  name: { fontSize: 22, fontWeight: "700", textAlign: "center" },
  checkedIn: { fontSize: 28, fontWeight: "700", textAlign: "center" },
  picture: { width: PICTURE, height: PICTURE },
});
