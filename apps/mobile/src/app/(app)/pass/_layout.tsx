import { Stack } from "expo-router";

import { useColors } from "../../../components/ui";
import { t } from "../../../strings";

// The screens under Pass get the iPhone's own header, with its Back button.
export default function PassLayout() {
  const colors = useColors();
  return (
    <Stack screenOptions={{ headerStyle: { backgroundColor: colors.background }, headerTintColor: colors.title }}>
      <Stack.Screen name="index" options={{ headerShown: false, title: t("tabPass") }} />
      <Stack.Screen name="show/[rideId]" options={{ title: t("ridePass") }} />
      <Stack.Screen name="check/[rideId]" options={{ title: t("pickupCheck") }} />
      <Stack.Screen name="scan" options={{ title: t("scanRiders") }} />
    </Stack>
  );
}
