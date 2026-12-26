import { Stack } from "expo-router";

// Without this, the first screen by file name would be the code screen.
export const unstable_settings = { anchor: "sign-in" };

export default function AuthLayout() {
  return (
    <Stack screenOptions={{ headerShown: false }}>
      <Stack.Screen name="sign-in" />
      {/* Leaving the code screen goes through its button, which forgets the code. */}
      <Stack.Screen name="code" options={{ gestureEnabled: false }} />
    </Stack>
  );
}
