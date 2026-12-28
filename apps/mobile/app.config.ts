import type { ExpoConfig } from "expo/config";

// Each build profile in eas.json names its server. Anything else gets production.
const apiBaseUrl = process.env.EXPO_PUBLIC_API_BASE_URL || "https://bandwagon.club";

/**
 * The sites whose passkeys the app may use: the product site, and the build's own
 * server when that's another of ours, such as staging. No other host is ever added.
 */
function passkeyDomains(address: string): string[] {
  const hosts = new Set(["bandwagon.club"]);
  const url = URL.canParse(address) ? new URL(address) : null;
  if (url?.protocol === "https:" && url.hostname.endsWith(".bandwagon.club")) hosts.add(url.hostname);
  return [...hosts].map((host) => `webcredentials:${host}`);
}

// BandWagon for iPhone. Design: docs/superpowers/specs/2026-12-25-bandwagon-ios-design.md
// The Expo project ID is added under extra.eas.projectId after `eas init`
// (docs/mobile/SETUP-GUIDE.md, Bag 4). It is not a secret.
const config: ExpoConfig = {
  name: "BandWagon",
  slug: "bandwagon",
  owner: "harrisonwardtechnology",
  version: "1.0.0",
  scheme: "bandwagon",
  orientation: "portrait",
  platforms: ["ios"],
  userInterfaceStyle: "automatic",
  icon: "./assets/icon.png",
  ios: {
    bundleIdentifier: "club.bandwagon.app",
    supportsTablet: false,
    associatedDomains: passkeyDomains(apiBaseUrl),
    entitlements: { "com.apple.developer.devicecheck.appattest-environment": "production" },
    infoPlist: {
      NSFaceIDUsageDescription: "Use Face ID to Unlock BandWagon",
      // Lets the app ask iOS whether Google Maps is there, to offer it for an address.
      LSApplicationQueriesSchemes: ["comgooglemaps"],
    },
    config: { usesNonExemptEncryption: false },
  },
  plugins: [
    "expo-router",
    [
      "expo-splash-screen",
      {
        backgroundColor: "#071a33",
        image: "./assets/splash-icon.png",
        imageWidth: 120,
      },
    ],
    // Alerts come straight from Apple. Every build profile is signed for Apple's
    // production push service, and the plugin's own default is "development".
    ["expo-notifications", { mode: "production" }],
    // For a rider's QR pass and nothing else. Without the two falses, the plugin would
    // add words and a permission for a microphone the app never uses.
    [
      "expo-camera",
      {
        cameraPermission: "BandWagon Uses the Camera to Scan a Rider's Pass at Pickup.",
        microphonePermission: false,
        recordAudioAndroid: false,
      },
    ],
  ],
  experiments: { typedRoutes: true, reactCompiler: true },
  extra: { apiBaseUrl },
};

export default config;
