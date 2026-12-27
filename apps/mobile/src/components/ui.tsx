// The pieces the screens share. Nothing has a fixed height and no text is
// capped, so everything grows with Dynamic Type and the screen scrolls.
import { useEffect, type ReactNode } from "react";
import {
  AccessibilityInfo,
  ActivityIndicator,
  Alert,
  Linking,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  useColorScheme,
  type ScrollViewProps,
  type TextInputProps,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { useFailureWords } from "../reporting/useFailureWords";
import { t } from "../strings";

// BandWagon brand: navy, gold and cream, the same as the website.
const palette = {
  light: { background: "#fffaf0", title: "#071a33", body: "#3b4a5f", accent: "#071a33", onAccent: "#ffffff", field: "#ffffff", error: "#a4161a" },
  dark: { background: "#071a33", title: "#ffffff", body: "#c9d3e0", accent: "#f5a800", onAccent: "#071a33", field: "#102a4c", error: "#ffb4ab" },
};

export const useColors = () => palette[useColorScheme() === "dark" ? "dark" : "light"];

type ScreenProps = {
  testID: string;
  children: ReactNode;
  refreshControl?: ScrollViewProps["refreshControl"];
  /** Starts at the top, for a list. Otherwise a short screen sits in the middle. */
  top?: boolean;
};

export function Screen({ testID, children, refreshControl, top = false }: ScreenProps) {
  const colors = useColors();
  return (
    <SafeAreaView style={[styles.screen, { backgroundColor: colors.background }]}>
      <ScrollView
        testID={testID}
        contentContainerStyle={[styles.content, top && styles.top]}
        keyboardShouldPersistTaps="handled"
        automaticallyAdjustKeyboardInsets
        refreshControl={refreshControl}
      >
        {children}
      </ScrollView>
    </SafeAreaView>
  );
}

export function Title({ children }: { children: string }) {
  return (
    <Text accessibilityRole="header" style={[styles.title, { color: useColors().title }]}>
      {children}
    </Text>
  );
}

export function Body({ children }: { children: string }) {
  return <Text style={[styles.body, { color: useColors().body }]}>{children}</Text>;
}

/** A failure, read out by VoiceOver when it appears. */
export function ErrorText({ message }: { message: string | null }) {
  const colors = useColors();
  useEffect(() => {
    if (message) AccessibilityInfo.announceForAccessibility(message);
  }, [message]);
  if (!message) return null;
  return (
    <Text accessibilityRole="alert" accessibilityLiveRegion="polite" style={[styles.body, { color: colors.error }]}>
      {message}
    </Text>
  );
}

/** Something to know that isn't a failure, read out by VoiceOver when it appears. */
export function Notice({ title, text }: { title: string; text: string }) {
  const colors = useColors();
  const words = `${title}. ${text}`;
  useEffect(() => {
    AccessibilityInfo.announceForAccessibility(words);
  }, [words]);
  return (
    <View accessible accessibilityRole="alert" accessibilityLabel={words} style={[styles.notice, { borderColor: colors.body }]}>
      <Text style={[styles.label, styles.centered, { color: colors.title }]}>{title}</Text>
      <Text style={[styles.body, { color: colors.body }]}>{text}</Text>
    </View>
  );
}

export function Field({ label, ...props }: TextInputProps & { label: string }) {
  const colors = useColors();
  return (
    <View style={styles.field}>
      <Text style={[styles.label, { color: colors.title }]}>{label}</Text>
      <TextInput
        accessibilityLabel={label}
        {...props}
        style={[styles.input, { color: colors.title, borderColor: colors.body, backgroundColor: colors.field }]}
      />
    </View>
  );
}

type ButtonProps = {
  label: string;
  onPress: () => void;
  disabled?: boolean;
  plain?: boolean;
  /** For the one main step, easy to hit in a parked car. */
  large?: boolean;
  /** For VoiceOver, when the words on the button don't say enough on their own. */
  accessibilityLabel?: string;
};

/** `plain` is the quieter text-only kind. */
export function Button({ label, onPress, disabled = false, plain = false, large = false, accessibilityLabel = label }: ButtonProps) {
  const colors = useColors();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={[styles.button, large && styles.large, !plain && { backgroundColor: colors.accent }, disabled && styles.disabled]}
    >
      <Text style={[styles.buttonText, { color: plain ? colors.title : colors.onAccent }, plain && styles.underlined, large && styles.largeText]}>
        {label}
      </Text>
    </Pressable>
  );
}

/** Opens a web page in the browser. */
export function WebLink({ label, url }: { label: string; url: string }) {
  const colors = useColors();
  const failureWords = useFailureWords();
  return (
    <Pressable
      accessibilityRole="link"
      accessibilityLabel={label}
      onPress={() => void Linking.openURL(url).catch((failure) => Alert.alert(failureWords(failure)))}
      style={styles.link}
    >
      <Text style={[styles.buttonText, styles.underlined, { color: colors.title }]}>{label}</Text>
    </Pressable>
  );
}

export function Busy({ busy }: { busy: boolean }) {
  const colors = useColors();
  return busy ? <ActivityIndicator color={colors.title} accessibilityLabel={t("loading")} accessible /> : null;
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  content: { flexGrow: 1, justifyContent: "center", padding: 24, gap: 16 },
  top: { justifyContent: "flex-start" },
  title: { fontSize: 28, fontWeight: "700", textAlign: "center" },
  body: { fontSize: 17, textAlign: "center" },
  field: { gap: 8 },
  notice: { gap: 8, borderWidth: 1, borderRadius: 12, padding: 16 },
  centered: { textAlign: "center" },
  label: { fontSize: 17, fontWeight: "600" },
  input: { minHeight: 44, borderWidth: 1, borderRadius: 12, paddingHorizontal: 12, paddingVertical: 10, fontSize: 17 },
  button: { minHeight: 44, minWidth: 44, borderRadius: 12, paddingHorizontal: 24, paddingVertical: 12, justifyContent: "center" },
  buttonText: { fontSize: 17, fontWeight: "600", textAlign: "center" },
  large: { minHeight: 72 },
  largeText: { fontSize: 24, fontWeight: "700" },
  underlined: { textDecorationLine: "underline" },
  disabled: { opacity: 0.5 },
  link: { minHeight: 44, minWidth: 44, justifyContent: "center" },
});
