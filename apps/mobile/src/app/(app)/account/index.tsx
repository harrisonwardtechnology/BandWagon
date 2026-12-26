import { useRouter } from "expo-router";
import { useState } from "react";
import { Alert, Pressable, StyleSheet, Switch, Text, View } from "react-native";

import { Body, Busy, Button, ErrorText, Screen, Title, useColors } from "../../../components/ui";
import { useFailureWords } from "../../../reporting/useFailureWords";
import { lockIsOn, setLockEnabled } from "../../../session/lock";
import { useSession } from "../../../session/SessionProvider";
import { t } from "../../../strings";

/** The whole row is the switch, so it's easy to hit and grows with the text. */
function LockSwitch() {
  const colors = useColors();
  const failureWords = useFailureWords();
  const [on, setOn] = useState(lockIsOn);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const flip = async () => {
    setBusy(true);
    setError(null);
    try {
      const result = await setLockEnabled(!on);
      if (result === "done") setOn(!on);
      if (result === "noFaceId") setError(t("faceIdNotSetUp"));
      if (result === "refused") setError(t(on ? "lockStillOn" : "lockStillOff"));
    } catch (failure) {
      setError(failureWords(failure));
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <Pressable
        accessible
        accessibilityRole="switch"
        accessibilityLabel={t("faceIdLock")}
        accessibilityState={{ checked: on, disabled: busy }}
        disabled={busy}
        onPress={() => void flip()}
        style={styles.row}
      >
        <Text style={[styles.label, { color: colors.title }]}>{t("faceIdLock")}</Text>
        {/* Only a picture of the setting: the row takes the touch and speaks for it. */}
        <View pointerEvents="none" accessibilityElementsHidden>
          <Switch value={on} />
        </View>
      </Pressable>
      <ErrorText message={error} />
    </>
  );
}

export default function Account() {
  const router = useRouter();
  const { account, signOut } = useSession();
  const failureWords = useFailureWords();
  const [busy, setBusy] = useState(false);

  const leave = () => {
    setBusy(true);
    // The app has signed out by the time this fails, so it takes an alert to be seen.
    signOut()
      .catch((failure) => Alert.alert(failureWords(failure)))
      .finally(() => setBusy(false));
  };

  return (
    <Screen testID="account-scroll">
      <Title>{t("tabAccount")}</Title>
      {account ? <Body>{account.displayName}</Body> : null}
      <Button label={t("yourPhones")} onPress={() => router.push("/account/phones")} />
      <Button label={t("passkeys")} onPress={() => router.push("/account/passkeys")} />
      <LockSwitch />
      <Button label={t("privacyAndData")} onPress={() => router.push("/account/privacy")} />
      <Button label={t("about")} onPress={() => router.push("/account/about")} />
      <Busy busy={busy} />
      <Button label={t("signOut")} onPress={leave} disabled={busy} plain />
    </Screen>
  );
}

const styles = StyleSheet.create({
  row: { minHeight: 44, minWidth: 44, flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 16 },
  label: { flexShrink: 1, fontSize: 17, fontWeight: "600" },
});
