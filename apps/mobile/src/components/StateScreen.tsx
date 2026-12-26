// What a screen shows instead of its content.
import { Alert, Linking, Pressable, StyleSheet, Text, View } from "react-native";

import { apiBaseUrl } from "../config";
import { t, type StringKey } from "../strings";
import { Body, Button, Screen, Title, useColors } from "./ui";

export type StateKind = "offline" | "unavailable" | "empty" | "comingSoon";

type Props = {
  kind: StateKind;
  onRetry?: () => void;
  /** What is coming, for `comingSoon`. */
  title?: string;
  message?: string;
};

const TITLES: Partial<Record<StateKind, StringKey>> = {
  offline: "youAreOffline",
  unavailable: "notAvailable",
  empty: "noCommunities",
};

function WebsiteLink() {
  const colors = useColors();
  return (
    <Pressable
      accessibilityRole="link"
      accessibilityLabel={t("openWebsite")}
      onPress={() => void Linking.openURL(apiBaseUrl()).catch(() => Alert.alert(t("somethingWentWrong")))}
      style={styles.link}
    >
      <Text style={[styles.linkText, { color: colors.title }]}>{t("openWebsite")}</Text>
    </Pressable>
  );
}

/** The words and the button, for a screen that already scrolls. `empty` means no communities. */
export function StateMessage({ kind, onRetry, title, message }: Props) {
  const key = TITLES[kind];
  const heading = title ?? (key ? t(key) : null);
  const text = message ?? (kind === "empty" ? t("noCommunitiesText") : null);
  return (
    <View style={styles.message}>
      {heading ? <Title>{heading}</Title> : null}
      {text ? <Body>{text}</Body> : null}
      {kind === "empty" ? <WebsiteLink /> : null}
      {onRetry ? <Button label={t("tryAgain")} onPress={onRetry} /> : null}
    </View>
  );
}

/** A whole screen of it. */
export function StateScreen({ testID, ...props }: Props & { testID?: string }) {
  return (
    <Screen testID={testID ?? `state-${props.kind}-scroll`}>
      <StateMessage {...props} />
    </Screen>
  );
}

const styles = StyleSheet.create({
  message: { gap: 16 },
  link: { minHeight: 44, minWidth: 44, justifyContent: "center" },
  linkText: { fontSize: 17, fontWeight: "600", textAlign: "center", textDecorationLine: "underline" },
});
