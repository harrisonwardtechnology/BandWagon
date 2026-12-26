import { useState } from "react";
import { Alert } from "react-native";

import { Body, Busy, Button, Screen, Title } from "../../../components/ui";
import { useSession } from "../../../session/SessionProvider";
import { t } from "../../../strings";

export default function Account() {
  const { account, signOut } = useSession();
  const [busy, setBusy] = useState(false);

  const leave = () => {
    setBusy(true);
    // The app has signed out by the time this fails, so it takes an alert to be seen.
    signOut()
      .catch(() => Alert.alert(t("somethingWentWrong")))
      .finally(() => setBusy(false));
  };

  return (
    <Screen testID="account-scroll">
      <Title>{t("tabAccount")}</Title>
      {account ? <Body>{account.displayName}</Body> : null}
      <Busy busy={busy} />
      <Button label={t("signOut")} onPress={leave} disabled={busy} />
    </Screen>
  );
}
