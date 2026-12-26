import type { ExpoConfig } from "expo/config";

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
    associatedDomains: ["webcredentials:bandwagon.club"],
    entitlements: { "com.apple.developer.devicecheck.appattest-environment": "production" },
    infoPlist: { NSFaceIDUsageDescription: "Use Face ID to Unlock BandWagon" },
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
  ],
  experiments: { typedRoutes: true, reactCompiler: true },
  // Each build profile in eas.json names its server. Anything else gets production.
  extra: { apiBaseUrl: process.env.EXPO_PUBLIC_API_BASE_URL || "https://bandwagon.club" },
};

export default config;
