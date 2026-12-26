import { Stack } from "expo-router";

import { useColors } from "../../../components/ui";
import { t } from "../../../strings";

// The screens under Rides get the iPhone's own header, with its Back button.
export default function RidesLayout() {
  const colors = useColors();
  return (
    <Stack screenOptions={{ headerStyle: { backgroundColor: colors.background }, headerTintColor: colors.title }}>
      <Stack.Screen name="index" options={{ headerShown: false, title: t("tabRides") }} />
      <Stack.Screen name="ask" options={{ title: t("askForRide") }} />
      <Stack.Screen name="offer/[id]" options={{ title: t("offerRide") }} />
      <Stack.Screen name="request/[id]" options={{ title: t("rideRequest") }} />
      <Stack.Screen name="ride/[id]" options={{ title: t("rideWithoutEvent") }} />
    </Stack>
  );
}
