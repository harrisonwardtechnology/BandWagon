// Shown to someone who can't offer rides yet. Driver setup is finished on the website.
import { Alert, Linking } from "react-native";

import { apiBaseUrl } from "../../config";
import { useFailureWords } from "../../reporting/useFailureWords";
import { t } from "../../strings";
import { Button } from "../ui";
import { Card } from "./Card";

export function DriverSetupCard({ setupUrl }: { setupUrl: string | undefined }) {
  const failureWords = useFailureWords();
  // Only an https page on the server this app talks to is opened. The slash ends the host.
  const url = setupUrl?.startsWith(`${apiBaseUrl()}/`) ? setupUrl : null;
  return (
    <Card title={t("driverSetupTitle")} lines={[t("driverSetupText")]}>
      {url ? (
        <Button
          label={t("openDriverSetup")}
          onPress={() => void Linking.openURL(url).catch((failure) => Alert.alert(failureWords(failure)))}
        />
      ) : null}
    </Card>
  );
}
