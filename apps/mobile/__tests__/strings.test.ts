import { readFileSync, readdirSync, existsSync } from "node:fs";
import { join, relative } from "node:path";
import ts from "typescript";

import { t } from "../src/strings";
import { strings } from "../src/strings/en";

const root = join(__dirname, "..");

// Props and keys whose values are read by the code and never by a person.
const NOT_SHOWN = new Set(["testID", "accessibilityRole", "role", "style", "contentContainerStyle", "name", "href"]);

function isSentence(text: string) {
  return text.split(/\s+/).filter((word) => /\p{L}/u.test(word)).length >= 2;
}

function nameOf(node: ts.Node): string | undefined {
  if (ts.isJsxAttribute(node)) return node.name.getText();
  if (ts.isPropertyAssignment(node)) return node.name.getText();
  return undefined;
}

/** Every quoted or JSX sentence a person could be shown. */
function sentences(source: string): string[] {
  const file = ts.createSourceFile("screen.tsx", source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const found: string[] = [];
  const visit = (node: ts.Node) => {
    const name = nameOf(node);
    if (name !== undefined && NOT_SHOWN.has(name)) return;
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) return;
    if (ts.isCallExpression(node) && node.expression.getText() === "StyleSheet.create") return;
    let text: string | undefined;
    if (ts.isJsxText(node) || ts.isStringLiteralLike(node)) text = node.text;
    if (ts.isTemplateExpression(node)) text = [node.head.text, ...node.templateSpans.map((span) => span.literal.text)].join(" ");
    if (text !== undefined && isSentence(text)) found.push(text.trim());
    ts.forEachChild(node, visit);
  };
  visit(file);
  return found;
}

function screenFiles(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return screenFiles(path);
    return /\.[jt]sx?$/.test(entry.name) ? [path] : [];
  });
}

test("the string catalog holds the exact launch copy", () => {
  expect(strings).toMatchObject({
    appName: "BandWagon",
    tagline: "Hop on the BandWagon.",
    builtBy: "Built by Harrison Ward Technology",
  });
});

test("t returns the string, and an unknown key fails loudly in tests", () => {
  expect(t("appName")).toBe("BandWagon");
  expect(() => t("nope" as never)).toThrow("nope");
  expect(() => t("toString" as never)).toThrow();
});

test("the guard catches sentences and lets code values through", () => {
  expect(sentences('const a = <Text>Sign In</Text>;')).toEqual(["Sign In"]);
  expect(sentences('const a = <Button title="Try Again" />;')).toEqual(["Try Again"]);
  expect(sentences('const a = <Text>{ok ? "All Done" : t("x")}</Text>;')).toEqual(["All Done"]);
  expect(sentences('Alert.alert("Are you sure?");')).toEqual(["Are you sure?"]);
  expect(sentences('const o = { title: "My Account" };')).toEqual(["My Account"]);
  expect(sentences("const a = <Text>{`Signed in as ${who}`}</Text>;")).toEqual(["Signed in as"]);
  expect(
    sentences(`
      import { a } from "some module";
      const b = <View testID="two words" accessibilityRole="header" style={{ fontFamily: "Times New Roman" }}>
        <Stack.Screen name="(tabs)/account" />
        <Text>{t("appName")}</Text>
        <Text>{\`v\${version}\`}</Text>
      </View>;
      const s = StyleSheet.create({ x: { fontFamily: "Times New Roman" } });
    `),
  ).toEqual([]);
});

test("no screen file holds its own sentence", () => {
  const files = [...screenFiles(join(root, "src/app")), ...screenFiles(join(root, "src/components"))];
  expect(files.length).toBeGreaterThan(0);
  const offenders = files.flatMap((path) =>
    sentences(readFileSync(path, "utf8")).map((text) => `${relative(root, path)}: ${text}`),
  );
  expect(offenders).toEqual([]);
});
