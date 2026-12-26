// The box each event, request, offer and ride is drawn in.
import type { ReactNode, Ref } from "react";
import { Pressable, StyleSheet, Text, View, type HostInstance } from "react-native";

import { useColors } from "../ui";

type Props = {
  title: string;
  /** The empty ones are left out. */
  lines: (string | null)[];
  /** Makes the whole card one button. */
  onPress?: () => void;
  children?: ReactNode;
  /** To move VoiceOver to the title. */
  titleRef?: Ref<HostInstance>;
};

export function Card({ title, lines, onPress, children, titleRef }: Props) {
  const colors = useColors();
  const shown = lines.filter((line): line is string => Boolean(line));
  const inside = (
    <>
      <Text ref={titleRef} accessibilityRole="header" style={[styles.title, { color: colors.title }]}>
        {title}
      </Text>
      {shown.map((line, index) => (
        <Text key={index} style={[styles.line, { color: colors.body }]}>
          {line}
        </Text>
      ))}
      {children}
    </>
  );
  const style = [styles.card, { backgroundColor: colors.field }];
  return onPress ? (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={[title, ...shown].join(", ")}
      onPress={onPress}
      style={style}
    >
      {inside}
    </Pressable>
  ) : (
    <View style={style}>{inside}</View>
  );
}

/** A heading over a list of cards. */
export function Heading({ children }: { children: string }) {
  return (
    <Text accessibilityRole="header" style={[styles.heading, { color: useColors().title }]}>
      {children}
    </Text>
  );
}

const styles = StyleSheet.create({
  card: { minHeight: 44, minWidth: 44, borderRadius: 12, padding: 16, gap: 4 },
  title: { fontSize: 19, fontWeight: "700" },
  line: { fontSize: 17 },
  heading: { fontSize: 22, fontWeight: "700", marginTop: 8 },
});
