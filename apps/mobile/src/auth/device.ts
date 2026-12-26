// What the phone says about itself when it signs in.
import * as Application from "expo-application";
import * as Device from "expo-device";

export function deviceInfo(): { platform: "ios"; label: string; appVersion: string } {
  const { nativeApplicationVersion: version, nativeBuildVersion: build } = Application;
  return {
    platform: "ios",
    // The model, never deviceName: that's often the person's own name.
    label: Device.modelName ?? "iPhone",
    appVersion: build ? `${version} (${build})` : (version ?? ""),
  };
}

/** The part of deviceInfo() the sign-in routes take. They refuse any other field. */
export function signInDevice() {
  const { label, appVersion } = deviceInfo();
  return { label, appVersion };
}
