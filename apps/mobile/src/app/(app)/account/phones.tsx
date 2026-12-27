import { useState } from "react";
import { Alert, StyleSheet, View } from "react-native";

import { actionMessage } from "../../../account/message";
import { useLoad } from "../../../account/useLoad";
import { ApiError } from "../../../api/problem";
import type { DevicesResponse } from "../../../api/types";
import { StateMessage } from "../../../components/StateScreen";
import { Body, Busy, Button, ErrorText, Screen, Title, useColors } from "../../../components/ui";
import { useFailureWords } from "../../../reporting/useFailureWords";
import { useSession } from "../../../session/SessionProvider";
import { authedRequest, sessionPass } from "../../../session/store";
import { t } from "../../../strings";

type Phone = DevicesResponse["devices"][number];

/** In the phone's own language and time zone. */
const day = (iso: string) =>
  new Date(iso).toLocaleDateString(undefined, { year: "numeric", month: "long", day: "numeric" });

export default function Phones() {
  const colors = useColors();
  const { signOut } = useSession();
  const failureWords = useFailureWords();
  const { data, problem, loading, load } = useLoad<DevicesResponse>("/api/v1/devices");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const remove = async (phone: Phone) => {
    setBusy(true);
    setError(null);
    try {
      await authedRequest(`/api/v1/devices/${encodeURIComponent(phone.id)}`, { method: "DELETE" });
    } catch (failure) {
      // Already gone is as good as removed, and the list below shows it.
      if (!(failure instanceof ApiError && failure.problem.code === "not_found")) {
        setError(failureWords(failure, actionMessage));
        setBusy(false);
        return;
      }
    }
    // Removing this iPhone signs it out here too.
    if (phone.current) return signOut().catch((failure) => Alert.alert(failureWords(failure)));
    await load();
    setBusy(false);
  };

  const ask = (phone: Phone) => {
    // An alert stays up through a lock, and then its button must do nothing.
    const stillOpen = sessionPass();
    const title = t("removePhoneTitle").replace("{name}", () => phone.label);
    Alert.alert(title, t(phone.current ? "removeThisPhoneText" : "removePhoneText"), [
      { text: t("cancel"), style: "cancel" },
      {
        text: t("removePhone"),
        style: "destructive",
        onPress: () => {
          if (stillOpen()) void remove(phone);
        },
      },
    ]);
  };

  return (
    <Screen testID="phones-scroll">
      {problem ? <StateMessage kind={problem} onRetry={() => void load()} busy={loading} /> : <Busy busy={loading || busy} />}
      <ErrorText message={error} />
      {data?.devices.map((phone) => (
        <View key={phone.id} style={[styles.card, { backgroundColor: colors.field }]}>
          <Title>{phone.label}</Title>
          <Body>{t("lastUsed").replace("{date}", day(phone.lastSeenAt))}</Body>
          {phone.current ? <Body>{t("thisIphone")}</Body> : null}
          {phone.signedIn ? null : <Body>{t("signedOutPhone")}</Body>}
          <Body>{t(phone.alertsOn ? "alertsOnPhone" : "alertsOffPhone")}</Body>
          <Button
            label={t("removePhone")}
            accessibilityLabel={t("removeNamedPhone").replace("{name}", () => phone.label)}
            onPress={() => ask(phone)}
            disabled={busy}
            plain
          />
        </View>
      ))}
    </Screen>
  );
}

const styles = StyleSheet.create({
  card: { borderRadius: 12, padding: 16, gap: 8 },
});
