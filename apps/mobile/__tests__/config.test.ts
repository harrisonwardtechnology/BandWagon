import config from "../app.config";
import eas from "../eas.json";
import pkg from "../package.json";

const expo = config;

test("identity and platform settings match the design", () => {
  expect(expo.name).toBe("BandWagon");
  expect(expo.slug).toBe("bandwagon");
  expect(expo.scheme).toBe("bandwagon");
  expect(expo.userInterfaceStyle).toBe("automatic");
  expect(expo.platforms).toEqual(["ios"]);
  expect(expo.ios?.bundleIdentifier).toBe("club.bandwagon.app");
  expect(expo.ios?.supportsTablet).toBe(false);
  expect(expo.ios?.associatedDomains).toEqual(["webcredentials:bandwagon.club"]);
  expect(expo.ios?.config?.usesNonExemptEncryption).toBe(false);
});

test("no over-the-air updates and no tracking packages", () => {
  const deps = Object.keys({ ...pkg.dependencies, ...pkg.devDependencies });
  expect(deps).not.toContain("expo-updates");
  expect(deps.filter((d) => /analytics|firebase|amplitude|segment|facebook|adjust|appsflyer/i.test(d))).toEqual([]);
});

test("build profiles: store build auto-increments, nothing secret in the file", () => {
  expect(eas.cli.appVersionSource).toBe("remote");
  expect(eas.build.production.autoIncrement).toBe(true);
  expect(eas.build.preview.distribution).toBe("internal");
  expect(JSON.stringify(eas)).not.toMatch(/p8|PRIVATE KEY|ascApiKey|password/i);
});

test("App Attest and Face ID are set up for the store", () => {
  expect(expo.ios?.entitlements?.["com.apple.developer.devicecheck.appattest-environment"]).toBe("production");
  expect(expo.ios?.infoPlist?.NSFaceIDUsageDescription).toBe("Use Face ID to Unlock BandWagon");
});

test("the only other app it may look for is Google Maps", () => {
  expect(expo.ios?.infoPlist?.LSApplicationQueriesSchemes).toEqual(["comgooglemaps"]);
});

test("alerts are set up for Apple's own service, with nothing running in the background", () => {
  const plugin = expo.plugins?.find((one) => [one].flat()[0] === "expo-notifications");
  // "production" is what store, TestFlight and Expo link builds are signed for. Naming the
  // option that adds a background mode, even as false, would be a second place to get it wrong.
  expect(plugin).toEqual(["expo-notifications", { mode: "production" }]);
  expect(expo.ios?.infoPlist).not.toHaveProperty("UIBackgroundModes");
});

test("the camera has its own words, and the microphone is never asked for", () => {
  const plugin = expo.plugins?.find((one) => [one].flat()[0] === "expo-camera");
  // Left out, the plugin adds words for a microphone. Only false keeps them out.
  expect(plugin).toEqual([
    "expo-camera",
    { cameraPermission: "BandWagon Uses the Camera to Scan a Rider's Pass at Pickup.", microphonePermission: false, recordAudioAndroid: false },
  ]);
  expect(expo.ios?.infoPlist).not.toHaveProperty("NSMicrophoneUsageDescription");
});

test("each build profile names its own server", () => {
  expect(eas.build.preview.env.EXPO_PUBLIC_API_BASE_URL).toBe("https://staging.bandwagon.club");
  expect(eas.build.production.env.EXPO_PUBLIC_API_BASE_URL).toBe("https://bandwagon.club");
});

test.each([
  ["https://staging.bandwagon.club", "https://staging.bandwagon.club"],
  [undefined, "https://bandwagon.club"],
  ["", "https://bandwagon.club"],
])("the app config takes the server from the build (%s)", (set, expected) => {
  const before = process.env.EXPO_PUBLIC_API_BASE_URL;
  if (set === undefined) delete process.env.EXPO_PUBLIC_API_BASE_URL;
  else process.env.EXPO_PUBLIC_API_BASE_URL = set;
  try {
    jest.isolateModules(() => {
      const fresh = jest.requireActual<{ default: typeof config }>("../app.config").default;
      expect(fresh.extra?.apiBaseUrl).toBe(expected);
    });
  } finally {
    if (before === undefined) delete process.env.EXPO_PUBLIC_API_BASE_URL;
    else process.env.EXPO_PUBLIC_API_BASE_URL = before;
  }
});

/** What the Phase 0 template brought in, with Expo's own ranges. Never add to this list. */
const FROM_THE_TEMPLATE = [
  "expo",
  "expo-constants",
  "expo-font",
  "expo-linking",
  "expo-router",
  "expo-splash-screen",
  "expo-status-bar",
  "expo-symbols",
  "react-native-gesture-handler",
  "react-native-safe-area-context",
  "react-native-screens",
  "@testing-library/react-native",
  "@types/jest",
  "@types/react",
  "jest",
  "jest-expo",
  "typescript",
];

test("every package added since the template is pinned exactly", () => {
  const all: Record<string, string> = { ...pkg.dependencies, ...pkg.devDependencies };
  const added = Object.entries(all).filter(([name]) => !FROM_THE_TEMPLATE.includes(name));
  expect(added.map(([name]) => name)).toEqual(
    expect.arrayContaining([
      "@expo/app-integrity",
      "@react-native-community/datetimepicker",
      "@types/node",
      "expo-application",
      "expo-camera",
      "expo-device",
      "expo-file-system",
      "expo-local-authentication",
      "expo-notifications",
      "expo-secure-store",
      "expo-sharing",
      "react-native-passkeys",
    ]),
  );
  expect(added.filter(([, version]) => !/^\d+\.\d+\.\d+$/.test(version))).toEqual([]);
});

test("the staging profile is a store build, for TestFlight, that talks to staging", () => {
  const { staging, production } = eas.build;
  // The same as production apart from the server: no "distribution", so it can go to TestFlight.
  expect(staging).toEqual({ ...production, env: { EXPO_PUBLIC_API_BASE_URL: "https://staging.bandwagon.club" } });
  expect(staging).not.toHaveProperty("distribution");
  // --auto-submit looks for a submit profile with the build profile's name.
  expect(eas.submit.staging).toEqual({ extends: "production" });

  const before = process.env.EXPO_PUBLIC_API_BASE_URL;
  process.env.EXPO_PUBLIC_API_BASE_URL = staging.env.EXPO_PUBLIC_API_BASE_URL;
  try {
    jest.isolateModules(() => {
      const fresh = jest.requireActual<{ default: typeof config }>("../app.config").default;
      expect(fresh.ios?.associatedDomains).toContain("webcredentials:staging.bandwagon.club");
    });
  } finally {
    if (before === undefined) delete process.env.EXPO_PUBLIC_API_BASE_URL;
    else process.env.EXPO_PUBLIC_API_BASE_URL = before;
  }
});

const PRODUCT = "webcredentials:bandwagon.club";

test.each([
  ["unset", undefined, [PRODUCT]],
  ["staging", "https://staging.bandwagon.club", [PRODUCT, "webcredentials:staging.bandwagon.club"]],
  ["production", "https://bandwagon.club", [PRODUCT]],
  ["a foreign host", "https://example.test", [PRODUCT]],
  ["a look-alike host", "https://notbandwagon.club", [PRODUCT]],
  ["a suffix trick", "https://bandwagon.club.example.test", [PRODUCT]],
  ["plain http", "http://staging.bandwagon.club", [PRODUCT]],
  ["not an address", "staging", [PRODUCT]],
])("passkeys are associated with the build's server (%s)", (_name, set, expected) => {
  const before = process.env.EXPO_PUBLIC_API_BASE_URL;
  if (set === undefined) delete process.env.EXPO_PUBLIC_API_BASE_URL;
  else process.env.EXPO_PUBLIC_API_BASE_URL = set;
  try {
    jest.isolateModules(() => {
      const fresh = jest.requireActual<{ default: typeof config }>("../app.config").default;
      expect(fresh.ios?.associatedDomains).toEqual(expected);
    });
  } finally {
    if (before === undefined) delete process.env.EXPO_PUBLIC_API_BASE_URL;
    else process.env.EXPO_PUBLIC_API_BASE_URL = before;
  }
});
