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

test("text scales with Dynamic Type: the title fits on one line, the tagline wraps", async () => {
  await render(<Home />);
  const title = screen.getByText(strings.appName);
  expect(title.props.allowFontScaling).not.toBe(false);
  expect(title.props.numberOfLines).toBe(1);
  expect(title.props.adjustsFontSizeToFit).toBe(true);
  const tagline = screen.getByText(strings.tagline);
  expect(tagline.props.allowFontScaling).not.toBe(false);
  expect(tagline.props.numberOfLines).toBeUndefined();
});

test("the screen scrolls, so the largest text sizes never clip", async () => {
  await render(<Home />);
  const scroll = screen.getByTestId("home-scroll");
  expect(scroll.props.contentContainerStyle).toMatchObject({ flexGrow: 1 });
  expect(screen.getByText(strings.builtBy)).toBeTruthy();
});

test("the string catalog holds the exact launch copy", () => {
  expect(strings).toMatchObject({
    appName: "BandWagon",
    tagline: "Hop on the BandWagon.",
    comingSoon: "Sign-In Is Coming Soon",
    builtBy: "Built by Harrison Ward Technology",
  });
});
