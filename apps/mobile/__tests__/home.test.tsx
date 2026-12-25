import { render, screen } from "@testing-library/react-native";
import Home from "../src/app/index";
import { strings } from "../src/strings/en";

test("Home shows the name, tagline and credit from the string catalog", async () => {
  await render(<Home />);
  expect(screen.getByRole("header", { name: strings.appName })).toBeTruthy();
  expect(screen.getByText(strings.tagline)).toBeTruthy();
  expect(screen.getByText(strings.comingSoon)).toBeTruthy();
  expect(screen.getByText(strings.builtBy)).toBeTruthy();
});

test("text scales with Dynamic Type and wraps", async () => {
  await render(<Home />);
  for (const text of [strings.appName, strings.tagline]) {
    const node = screen.getByText(text);
    expect(node.props.allowFontScaling).not.toBe(false);
    expect(node.props.numberOfLines).toBeUndefined();
  }
});

test("the string catalog holds the exact launch copy", () => {
  expect(strings).toEqual({
    appName: "BandWagon",
    tagline: "Community-Powered Rides",
    comingSoon: "Sign-In Is Coming Soon",
    builtBy: "Built by Harrison Ward Technology",
  });
});
