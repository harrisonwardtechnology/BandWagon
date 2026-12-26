import { useRouter } from "expo-router";
import { useState } from "react";

import { shareMyData } from "../../../account/export";
import { actionMessage } from "../../../account/message";
import { Body, Busy, Button, ErrorText, Screen } from "../../../components/ui";
import { useFailureWords } from "../../../reporting/useFailureWords";
import { t } from "../../../strings";

export default function Privacy() {
  const router = useRouter();
  const failureWords = useFailureWords();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const download = async () => {
    setBusy(true);
    setError(null);
    try {
      await shareMyData();
    } catch (failure) {
      setError(failureWords(failure, actionMessage));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Screen testID="privacy-scroll">
      <Body>{t("downloadDataText")}</Body>
      <Button label={t("downloadData")} onPress={() => void download()} disabled={busy} />
      <ErrorText message={error} />
      <Busy busy={busy} />
      <Button label={t("deleteAccount")} onPress={() => router.push("/account/delete")} plain />
    </Screen>
  );
}
