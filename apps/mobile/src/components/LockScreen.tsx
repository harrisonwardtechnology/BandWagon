// What hides the account: the Face ID lock, and a cover with only the app's name
// while the app isn't active, for the app switcher to show. Both go in a full window
// overlay, which sits above sheets and modals as well as screens.
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Alert, AppState, StyleSheet, View } from "react-native";
import { FullWindowOverlay } from "react-native-screens";

import { useFailureWords } from "../reporting/useFailureWords";
import { useSession } from "../session/SessionProvider";
import { systemSheetOpen } from "../session/sheets";
import { t } from "../strings";
import { Busy, Button, Screen, Title, useColors } from "./ui";

function Overlay({ testID, children }: { testID: string; children: ReactNode }) {
  const colors = useColors();
  return (
    // Modal to VoiceOver, so it can't reach what is underneath.
    <FullWindowOverlay unstable_accessibilityContainerViewIsModal>
      <View testID={testID} accessibilityViewIsModal style={[StyleSheet.absoluteFill, { backgroundColor: colors.background }]}>
        {children}
      </View>
    </FullWindowOverlay>
  );
}

export function LockScreen() {
  const { unlock, signOut } = useSession();
  const failureWords = useFailureWords();
  const [busy, setBusy] = useState(false);
  const asking = useRef(false);

  const ask = async () => {
    if (asking.current) return;
    asking.current = true;
    await unlock();
    asking.current = false;
  };

  // Asks once by itself. After that it's the person's Try Again.
  useEffect(() => {
    void ask();
  }, []);

  const leave = () => {
    setBusy(true);
    // The app has signed out by the time this fails, so it takes an alert to be seen.
    signOut().catch((failure) => Alert.alert(failureWords(failure)));
  };

  return (
    <Overlay testID="lock-screen">
      <Screen testID="lock-scroll">
        <Title>{t("locked")}</Title>
        <Busy busy={busy} />
        <Button label={t("tryAgain")} onPress={() => void ask()} disabled={busy} />
        <Button label={t("signOut")} onPress={leave} disabled={busy} plain />
      </Screen>
    </Overlay>
  );
}

/**
 * Drawn whenever the app isn't active, lock on or off. The one exception is
 * "inactive" while the app's own system sheet is open, so it isn't hidden.
 */
export function PrivacyCover() {
  const [covered, setCovered] = useState(false);

  useEffect(() => {
    const subscription = AppState.addEventListener("change", (state) => {
      const sheet = systemSheetOpen();
      // Once up, it stays until the app is active again.
      setCovered((before) => state !== "active" && (before || state === "background" || !sheet));
    });
    return () => subscription.remove();
  }, []);

  if (!covered) return null;
  return (
    <Overlay testID="privacy-cover">
      <Screen testID="privacy-cover-scroll">
        <Title>{t("appName")}</Title>
      </Screen>
    </Overlay>
  );
}
