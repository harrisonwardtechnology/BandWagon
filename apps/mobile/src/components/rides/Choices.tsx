// A row of buttons with one of them picked: the segmented control, and each
// choice on the ask form. They wrap onto more lines at large text sizes.
import { Pressable, StyleSheet, Text, View } from "react-native";

import { useColors } from "../ui";

type Props<T> = {
  /** Names the group in tests. */
  name: string;
  /** The words above the buttons. */
  label?: string;
  /**
   * `detail` is a second line, which VoiceOver says too. `spoken` is for VoiceOver
   * instead of both, when the words on the button don't say enough on their own.
   */
  options: { value: T; label: string; detail?: string; spoken?: string }[];
  /** Undefined when nothing is picked. */
  value: T | undefined;
  onChange: (value: T) => void;
  disabled?: boolean;
};

export function Choices<T extends string | number | null>({ name, label, options, value, onChange, disabled = false }: Props<T>) {
  const colors = useColors();
  return (
    <View testID={`choices-${name}`} style={styles.group}>
      {label ? <Text style={[styles.label, { color: colors.title }]}>{label}</Text> : null}
      <View style={styles.row}>
        {options.map((option) => {
          const picked = option.value === value;
          return (
            <Pressable
              key={String(option.value)}
              accessibilityRole="button"
              accessibilityLabel={option.spoken ?? [option.label, option.detail].filter(Boolean).join(", ")}
              accessibilityState={{ selected: picked, disabled }}
              disabled={disabled}
              onPress={() => onChange(option.value)}
              style={[
                styles.choice,
                { borderColor: colors.accent },
                picked && { backgroundColor: colors.accent },
                disabled && styles.disabled,
              ]}
            >
              <Text style={[styles.text, { color: picked ? colors.onAccent : colors.title }]}>{option.label}</Text>
              {option.detail ? (
                <Text style={[styles.detail, { color: picked ? colors.onAccent : colors.title }]}>{option.detail}</Text>
              ) : null}
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  group: { gap: 8 },
  label: { fontSize: 17, fontWeight: "600" },
  row: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  choice: { minHeight: 44, minWidth: 44, borderWidth: 1, borderRadius: 12, paddingHorizontal: 16, paddingVertical: 10, justifyContent: "center" },
  text: { fontSize: 17, fontWeight: "600", textAlign: "center" },
  detail: { fontSize: 15, textAlign: "center" },
  disabled: { opacity: 0.5 },
});
