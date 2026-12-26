import { Stack } from "expo-router";

import { useColors } from "../../../components/ui";
import { t } from "../../../strings";

// The screens under Account get the iPhone's own header, with its Back button.
const SCREENS = [
  { name: "phones", title: "yourPhones" },
  { name: "passkeys", title: "passkeys" },
  { name: "trusted-adults", title: "trustedAdults" },
  { name: "invite-trusted-adult", title: "inviteTrustedAdult" },
  { name: "privacy", title: "privacyAndData" },
  { name: "delete", title: "deleteAccount" },
  { name: "about", title: "about" },
] as const;

export default function AccountLayout() {
  const colors = useColors();
  return (
    <Stack screenOptions={{ headerStyle: { backgroundColor: colors.background }, headerTintColor: colors.title }}>
      <Stack.Screen name="index" options={{ headerShown: false, title: t("tabAccount") }} />
      {SCREENS.map(({ name, title }) => (
        <Stack.Screen key={name} name={name} options={{ title: t(title) }} />
      ))}
    </Stack>
  );
}
