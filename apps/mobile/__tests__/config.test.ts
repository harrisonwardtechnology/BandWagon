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
