// Offered once after a code sign-in, over the signed-in screens.
import { useState } from "react";
import { AccessibilityInfo, StyleSheet, View } from "react-native";

import { ApiError } from "../api/problem";
import { signInMessage } from "../auth/message";
import { endOffer, passkeyOffered } from "../auth/offer";
import { addPasskey } from "../auth/passkey";
import { useAttempt } from "../auth/useAttempt";
import { t } from "../strings";
import { Body, Busy, Button, ErrorText, Screen, Title } from "./ui";

const explain = (error: unknown) =>
  error instanceof ApiError && error.problem.code === "not_allowed" ? t("signInAgainToAddPasskey") : signInMessage(error);

export function PasskeyOffer() {
  const [open, setOpen] = useState(passkeyOffered);
  const { busy, error, run } = useAttempt();
  if (!open) return null;

  const close = () => {
    endOffer();
    setOpen(false);
  };
  const add = () =>
    run(async () => {
      await addPasskey();
      AccessibilityInfo.announceForAccessibility(t("passkeyAdded"));
      close();
    }, explain);

  return (
    // Modal to VoiceOver, so it can't reach the screen underneath.
    <View accessibilityViewIsModal style={StyleSheet.absoluteFill}>
      <Screen testID="passkey-offer-scroll">
        <Title>{t("passkeyOfferTitle")}</Title>
        <Body>{t("passkeyOfferText")}</Body>
        <ErrorText message={error} />
        <Busy busy={busy} />
        <Button label={t("addPasskey")} onPress={() => void add()} disabled={busy} />
        <Button label={t("notNow")} onPress={close} disabled={busy} plain />
      </Screen>
    </View>
  );
}
