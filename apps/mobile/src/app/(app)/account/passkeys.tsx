import { useState } from "react";
import { AccessibilityInfo } from "react-native";

import { addPasskeyMessage } from "../../../auth/message";
import { addPasskey } from "../../../auth/passkey";
import { useAttempt } from "../../../auth/useAttempt";
import { Body, Busy, Button, ErrorText, Screen } from "../../../components/ui";
import { t } from "../../../strings";

export default function Passkeys() {
  const { busy, error, run } = useAttempt();
  const [added, setAdded] = useState(false);

  const add = () => {
    setAdded(false);
    return run(async () => {
      await addPasskey();
      setAdded(true);
      AccessibilityInfo.announceForAccessibility(t("passkeyAdded"));
    }, addPasskeyMessage);
  };

  return (
    <Screen testID="passkeys-scroll">
      <Body>{t("passkeysText")}</Body>
      <ErrorText message={error} />
      {added ? <Body>{t("passkeyAdded")}</Body> : null}
      <Busy busy={busy} />
      <Button label={t("addPasskey")} onPress={() => void add()} disabled={busy} />
    </Screen>
  );
}
