// A switch with its words. The whole row is the switch, so it's easy to hit and
// grows with the text.
import { Pressable, StyleSheet, Switch, Text, View } from "react-native";

import { useColors } from "./ui";

type Props = { label: string; on: boolean; onPress: () => void; disabled?: boolean };

export function SwitchRow({ label, on, onPress, disabled = false }: Props) {
  const colors = useColors();
  return (
    <Pressable
      accessible
      accessibilityRole="switch"
      accessibilityLabel={label}
      accessibilityState={{ checked: on, disabled }}
      disabled={disabled}
      onPress={onPress}
      style={[styles.row, disabled && styles.disabled]}
    >
      <Text style={[styles.label, { color: colors.title }]}>{label}</Text>
      {/* Only a picture of the setting: the row takes the touch and speaks for it. */}
      <View pointerEvents="none" accessibilityElementsHidden>
        <Switch value={on} />
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: { minHeight: 44, minWidth: 44, flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 16 },
  disabled: { opacity: 0.5 },
  label: { flexShrink: 1, fontSize: 17, fontWeight: "600" },
});
