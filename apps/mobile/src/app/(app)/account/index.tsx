import { useRouter } from "expo-router";
import { useState } from "react";
import { Alert } from "react-native";

import { SwitchRow } from "../../../components/SwitchRow";
import { Body, Busy, Button, ErrorText, Screen, Title } from "../../../components/ui";
import { useFailureWords } from "../../../reporting/useFailureWords";
import { lockIsOn, setLockEnabled } from "../../../session/lock";
import { useSession } from "../../../session/SessionProvider";
import { t } from "../../../strings";

function LockSwitch() {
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
      <SwitchRow label={t("faceIdLock")} on={on} onPress={() => void flip()} disabled={busy} />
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
      <Button label={t("trustedAdults")} onPress={() => router.push("/account/trusted-adults")} />
      <LockSwitch />
      <Button label={t("privacyAndData")} onPress={() => router.push("/account/privacy")} />
      <Button label={t("about")} onPress={() => router.push("/account/about")} />
      <Busy busy={busy} />
      <Button label={t("signOut")} onPress={leave} disabled={busy} plain />
    </Screen>
  );
}
