// What a screen shows instead of its content.
import { useEffect } from "react";
import { AccessibilityInfo, StyleSheet, View, type ScrollViewProps } from "react-native";

import { apiBaseUrl } from "../config";
import { t, type StringKey } from "../strings";
import { Body, Busy, Button, Screen, Title, WebLink } from "./ui";

export type StateKind = "offline" | "unavailable" | "empty";

type Props = {
  kind: StateKind;
  onRetry?: () => void;
  /** Asking again now. Shows a spinner and holds the button. */
  busy?: boolean;
};

const TITLES: Record<StateKind, StringKey> = {
  offline: "youAreOffline",
  unavailable: "notAvailable",
  empty: "noCommunities",
};

/**
 * The words and the button, for a screen that already scrolls. `empty` means no
 * communities. A problem is read out by VoiceOver when it appears, and again when
 * asking again ends the same way.
 */
export function StateMessage({ kind, onRetry, busy = false }: Props) {
  const heading = t(TITLES[kind]);
  const problem = (kind === "offline" || kind === "unavailable") && !busy ? heading : null;
  useEffect(() => {
    if (problem) AccessibilityInfo.announceForAccessibility(problem);
  }, [problem]);
  return (
    <View style={styles.message}>
      <Title>{heading}</Title>
      {kind === "empty" ? <Body>{t("noCommunitiesText")}</Body> : null}
      {kind === "empty" ? <WebLink label={t("openWebsite")} url={apiBaseUrl()} /> : null}
      <Busy busy={busy} />
      {onRetry ? (
        <Button label={t(kind === "empty" ? "checkAgain" : "tryAgain")} onPress={onRetry} disabled={busy} />
      ) : null}
    </View>
  );
}

/** A whole screen of it. */
export function StateScreen({
  testID,
  refreshControl,
  ...props
}: Props & { testID?: string; refreshControl?: ScrollViewProps["refreshControl"] }) {
  return (
    <Screen testID={testID ?? `state-${props.kind}-scroll`} refreshControl={refreshControl}>
      <StateMessage {...props} />
    </Screen>
  );
}

const styles = StyleSheet.create({
  message: { gap: 16 },
});
