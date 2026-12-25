import Constants from "expo-constants";
import { ScrollView, StyleSheet, Text, View, useColorScheme } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { strings } from "../strings/en";

// BandWagon brand: navy, gold and cream, the same as the website.
const palette = {
  light: { background: "#fffaf0", title: "#071a33", body: "#3b4a5f", accent: "#8a5d00" },
  dark: { background: "#071a33", title: "#ffffff", body: "#c9d3e0", accent: "#f5a800" },
};

export default function Home() {
  const colors = palette[useColorScheme() === "dark" ? "dark" : "light"];
  const version = Constants.expoConfig?.version;

  return (
    <SafeAreaView style={[styles.screen, { backgroundColor: colors.background }]}>
      {/* Scrolls so nothing clips at the Larger Accessibility Sizes. */}
      <ScrollView testID="home-scroll" contentContainerStyle={styles.content}>
        <View style={styles.center}>
          {/* The name stays on one line and shrinks to fit instead of breaking mid-word. */}
          <Text
            accessibilityRole="header"
            numberOfLines={1}
            adjustsFontSizeToFit
            style={[styles.title, { color: colors.title }]}
          >
            {strings.appName}
          </Text>
          <Text style={[styles.tagline, { color: colors.body }]}>{strings.tagline}</Text>
          <Text style={[styles.note, { color: colors.accent }]}>{strings.comingSoon}</Text>
        </View>
        <View style={styles.footer}>
          <Text style={[styles.credit, { color: colors.body }]}>{strings.builtBy}</Text>
          {version ? <Text style={[styles.credit, { color: colors.body }]}>{`v${version}`}</Text> : null}
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  content: { flexGrow: 1, paddingHorizontal: 24 },
  center: { flexGrow: 1, alignItems: "center", justifyContent: "center", gap: 12, paddingVertical: 24 },
  title: { fontSize: 40, fontWeight: "700", textAlign: "center" },
  tagline: { fontSize: 20, lineHeight: 28, textAlign: "center" },
  note: { fontSize: 17, lineHeight: 24, fontWeight: "600", textAlign: "center", marginTop: 12 },
  footer: { alignItems: "center", paddingBottom: 12, gap: 2 },
  credit: { fontSize: 13, lineHeight: 18, textAlign: "center" },
});
