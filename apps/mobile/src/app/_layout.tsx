import { Stack, useSegments } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { useEffect, type ReactNode } from "react";
import { AccessibilityInfo, ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View, useColorScheme } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { useIncomingAlerts } from "../alerts/incoming";
import { useAlertSync } from "../alerts/sync";
import { ErrorBoundary } from "../components/ErrorBoundary";
import { LockScreen, PrivacyCover } from "../components/LockScreen";
import { PasskeyOffer } from "../components/PasskeyOffer";
import { apiBaseUrl } from "../config";
import { SessionProvider, useSession } from "../session/SessionProvider";
import { t } from "../strings";

// A build pointed at plain http stops here, before any screen can send anything.
apiBaseUrl();

const palette = {
  light: { background: "#fffaf0", title: "#071a33", button: "#071a33", buttonText: "#ffffff" },
  dark: { background: "#071a33", title: "#ffffff", button: "#f5a800", buttonText: "#071a33" },
};

/** Covers the screens while the session loads, or says why it couldn't. */
function SessionCover() {
  const { status, problem, retry } = useSession();
  const colors = palette[useColorScheme() === "dark" ? "dark" : "light"];
  const words = problem && t(problem === "offline" ? "youAreOffline" : "notAvailable");
  // Trying again clears the problem first, so ending the same way is said again.
  useEffect(() => {
    if (words) AccessibilityInfo.announceForAccessibility(words);
  }, [words]);
  if (status !== "loading") return null;

  return (
    // Modal to VoiceOver, so it can't reach the screen underneath.
    <SafeAreaView accessibilityViewIsModal style={[StyleSheet.absoluteFill, { backgroundColor: colors.background }]}>
      <ScrollView contentContainerStyle={styles.content}>
        {words ? (
          <View style={styles.message}>
            <Text accessibilityRole="header" style={[styles.title, { color: colors.title }]}>
              {words}
            </Text>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t("tryAgain")}
              onPress={() => void retry()}
              style={[styles.button, { backgroundColor: colors.button }]}
            >
              <Text style={[styles.buttonText, { color: colors.buttonText }]}>{t("tryAgain")}</Text>
            </Pressable>
          </View>
        ) : (
          <ActivityIndicator size="large" color={colors.title} accessibilityLabel={t("loading")} accessible />
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

/** Signed in sees the app, and anyone else sees Sign In. A lock covers either. */
function Screens() {
  const { status, account } = useSession();
  const signedIn = status === "signedIn";
  // Locked while signed in keeps the screens where they were, under the lock.
  const inApp = signedIn || (status === "locked" && account !== null);
  return (
    <>
      <Stack screenOptions={{ headerShown: false }}>
        <Stack.Protected guard={inApp}>
          <Stack.Screen name="index" />
          <Stack.Screen name="(app)" />
        </Stack.Protected>
        <Stack.Protected guard={!inApp}>
          <Stack.Screen name="(auth)" />
        </Stack.Protected>
      </Stack>
      {signedIn ? <PasskeyOffer /> : null}
    </>
  );
}

/** Draws nothing. It's apart from the screens, so one that breaks doesn't stop it. */
function Alerts() {
  useAlertSync();
  useIncomingAlerts();
  return null;
}

function Lock() {
  return useSession().status === "locked" ? <LockScreen /> : null;
}

/** Names the route in a problem report. Segments are route names, never their values. */
function Boundary({ children }: { children: ReactNode }) {
  return <ErrorBoundary screen={useSegments().join("/")}>{children}</ErrorBoundary>;
}

export default function RootLayout() {
  return (
    <SessionProvider>
      <StatusBar style="auto" />
      <Alerts />
      <Boundary>
        <Screens />
      </Boundary>
      <SessionCover />
      <Lock />
      <PrivacyCover />
    </SessionProvider>
  );
}

const styles = StyleSheet.create({
  content: { flexGrow: 1, alignItems: "center", justifyContent: "center", padding: 24 },
  message: { alignItems: "center", gap: 24 },
  title: { fontSize: 28, fontWeight: "700", textAlign: "center" },
  button: { minHeight: 44, minWidth: 44, borderRadius: 12, paddingHorizontal: 24, paddingVertical: 12, justifyContent: "center" },
  buttonText: { fontSize: 17, fontWeight: "600", textAlign: "center" },
});
