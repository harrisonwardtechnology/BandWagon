import { communityColors, contrastRatio, relativeLuminance } from "../src/theme";

const DEFAULT = { background: "#071a33", text: "#f5a800" };
const branding = (accentColor: string) => ({ accentColor });

test("luminance and contrast follow WCAG", () => {
  expect(relativeLuminance("#000000")).toBe(0);
  expect(relativeLuminance("#ffffff")).toBeCloseTo(1, 5);
  expect(contrastRatio("#000000", "#ffffff")).toBeCloseTo(21, 5);
  expect(contrastRatio("#ffffff", "#000000")).toBeCloseTo(21, 5);
  expect(contrastRatio("#777777", "#ffffff")).toBeCloseTo(4.48, 2);
});

test.each([
  ["a light color gets navy text", "#f5a800", "#071a33"],
  ["a dark color gets white text", "#5b1a8a", "#ffffff"],
  ["capitals are fine", "#F5A800", "#071a33"],
])("%s", (_name, color, text) => {
  expect(communityColors(branding(color))).toEqual({ background: color.toLowerCase(), text });
});

test.each([
  ["a low-contrast color", "#777777"],
  ["a short color", "#fff"],
  ["a color name", "gold"],
  ["nothing", ""],
])("%s falls back to navy and gold", (_name, color) => {
  expect(communityColors(branding(color))).toEqual(DEFAULT);
});

test("no branding at all falls back to navy and gold", () => {
  expect(communityColors(undefined)).toEqual(DEFAULT);
});

test("the default pair passes the check itself", () => {
  expect(contrastRatio(DEFAULT.background, DEFAULT.text)).toBeGreaterThanOrEqual(4.5);
});
