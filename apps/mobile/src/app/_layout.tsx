import { Stack } from "expo-router";
import { StatusBar } from "expo-status-bar";

import { apiBaseUrl } from "../config";

// A build pointed at plain http stops here, before any screen can send anything.
apiBaseUrl();

export default function RootLayout() {
  return (
    <>
      <StatusBar style="auto" />
      <Stack screenOptions={{ headerShown: false }} />
    </>
  );
}
