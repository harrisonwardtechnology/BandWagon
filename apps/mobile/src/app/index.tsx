import { useRouter } from "expo-router";
import { useEffect } from "react";

// The app opens at "/", and a signed-in person belongs in the tabs. Not <Redirect />:
// it waits for a focus this screen doesn't get when the sign-in guard reveals it.
export default function Start() {
  const router = useRouter();
  useEffect(() => router.replace("/home"), [router]);
  return null;
}
