// The header button naming the community on screen, and the sheet of the others.
import { useFocusEffect } from "expo-router";
import { SymbolView } from "expo-symbols";
import { useCallback, useEffect, useState } from "react";
import { Modal, Pressable, StyleSheet, Text } from "react-native";

import { useSession } from "../session/SessionProvider";
import { t } from "../strings";
import { Button, Screen, Title } from "./ui";

/** `color` is the header's text color. Draws nothing with fewer than two communities. */
export function CommunitySwitcher({ color }: { color: string }) {
  const { communities, communityId, pickCommunity } = useSession();
  const [open, setOpen] = useState(false);
  const close = useCallback(() => setOpen(false), []);
  // A tapped alert can change the community or open another tab, and the sheet would hide it.
  useFocusEffect(useCallback(() => close, [close]));
  useEffect(close, [communityId, close]);
  const current = communities.find((community) => community.id === communityId);
  if (!current || communities.length < 2) return null;

  return (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={current.displayName}
        accessibilityHint={t("switchCommunityHint")}
        onPress={() => setOpen(true)}
        style={styles.button}
      >
        <Text style={[styles.name, { color }]}>{current.displayName}</Text>
        <SymbolView name="chevron.down" size={17} tintColor={color} />
      </Pressable>
      <Modal visible={open} animationType="slide" presentationStyle="pageSheet" allowSwipeDismissal onRequestClose={close}>
        <Screen testID="community-sheet-scroll">
          <Title>{t("switchCommunity")}</Title>
          {communities
            .filter((community) => community.id !== current.id)
            .map((community) => (
              <Button
                key={community.id}
                label={community.displayName}
                onPress={() => {
                  close();
                  pickCommunity(community.id);
                }}
              />
            ))}
          <Button label={t("cancel")} onPress={close} plain />
        </Screen>
      </Modal>
    </>
  );
}

const styles = StyleSheet.create({
  button: { minHeight: 44, minWidth: 44, flexDirection: "row", alignItems: "center", gap: 8 },
  name: { flexShrink: 1, fontSize: 22, fontWeight: "700" },
});
