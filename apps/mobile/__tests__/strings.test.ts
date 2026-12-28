import { readFileSync, readdirSync, existsSync } from "node:fs";
import { dirname, join, relative } from "node:path";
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

test("no string holds an em dash", () => {
  expect(Object.entries(strings).filter(([, text]) => text.includes("\u2014"))).toEqual([]);
});

// ---- Where Ride Data May Go ----
// Names, addresses and notes are in these files. None of it is saved on the phone,
// logged or put in a problem report.

const RIDE_FILES = [
  ...["src/rides", "src/components/rides", "src/components/trusted", "src/app/(app)/rides"].flatMap((dir) =>
    screenFiles(join(root, dir)),
  ),
  // An alert's Apple token, and what an alert says, are only ever in memory.
  ...["src/alerts", "src/components/alerts"].flatMap((dir) => screenFiles(join(root, dir))),
  join(root, "src/app/(app)/alerts.tsx"),
  // A pass's code gets a rider checked in, so it's only ever in memory.
  ...["src/pass", "src/components/pass", "src/app/(app)/pass"].flatMap((dir) => screenFiles(join(root, dir))),
  // Home shows a part of the same overview.
  join(root, "src/home/dashboard.ts"),
  join(root, "src/app/(app)/home.tsx"),
  join(root, "src/app/(app)/account/trusted-adults.tsx"),
  join(root, "src/app/(app)/account/invite-trusted-adult.tsx"),
];

/** Places something can be saved or sent from. A path under src/ is one of the app's own. */
const BARRED = [
  /^expo-secure-store/,
  /^expo-file-system/,
  /async-storage/,
  /clipboard/i,
  /^expo-sharing/,
  /^react-native-share/,
  /^src\/reporting\//,
  /^src\/session\/(keys|lock|freshInstall)$/,
  /^src\/auth\/code$/,
  /^src\/account\/export$/,
  /^src\/integrity\/attest$/,
];

/**
 * The one shared helper that may report. It sends a failure only when all the screen
 * can say is "Something went wrong", with the screen's route and never its values, and
 * a server problem goes by its code alone. No ride code hands it an address: see
 * openMap() in AddressReveal.tsx.
 */
const ALLOWED = ["src/reporting/useFailureWords"];

/** React Native's own ways out: the share sheet and its old clipboard. */
const BARRED_NAMES = ["Share", "Clipboard"];

/** What a file imports or logs that could keep or send ride data. */
function leaks(path: string, source: string): string[] {
  const file = ts.createSourceFile(path, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const found: string[] = [];
  const check = (name: string) => {
    const from = name.startsWith(".") ? relative(root, join(dirname(path), name)) : name;
    if (!ALLOWED.includes(from) && BARRED.some((barred) => barred.test(from))) found.push(from);
  };
  const visit = (node: ts.Node) => {
    if ((ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) && node.moduleSpecifier) {
      check((node.moduleSpecifier as ts.StringLiteral).text);
      const named = ts.isImportDeclaration(node) ? node.importClause?.namedBindings : undefined;
      if ((node.moduleSpecifier as ts.StringLiteral).text === "react-native" && named && ts.isNamedImports(named)) {
        const names = named.elements.map(({ name, propertyName }) => (propertyName ?? name).text);
        found.push(...names.filter((name) => BARRED_NAMES.includes(name)).map((name) => `react-native ${name}`));
      }
    }
    if (ts.isCallExpression(node) && ["require", "import"].includes(node.expression.getText())) {
      const [name] = node.arguments;
      if (name && ts.isStringLiteralLike(name)) check(name.text);
    }
    if (ts.isIdentifier(node) && node.text === "console") found.push("console");
    ts.forEachChild(node, visit);
  };
  visit(file);
  return found;
}

test("the guard catches each way ride data could be kept or sent", () => {
  const path = join(root, "src/rides/made-up.ts");
  expect(
    leaks(
      path,
      `
        import * as SecureStore from "expo-secure-store";
        import { File } from "expo-file-system/legacy";
        import Storage from "@react-native-async-storage/async-storage";
        import * as Clipboard from "expo-clipboard";
        import * as Sharing from "expo-sharing";
        import { Share as Sheet, View } from "react-native";
        import { report } from "../reporting/report";
        export { KEYS } from "../session/keys";
        const later = () => import("../account/export");
        const attest = require("../integrity/attest");
        console.log("a ride");
      `,
    ),
  ).toEqual([
    "expo-secure-store",
    "expo-file-system/legacy",
    "@react-native-async-storage/async-storage",
    "expo-clipboard",
    "expo-sharing",
    "react-native Share",
    "src/reporting/report",
    "src/session/keys",
    "src/account/export",
    "src/integrity/attest",
    "console",
  ]);
  expect(leaks(path, 'import { useFailureWords } from "../reporting/useFailureWords";')).toEqual([]);
});

test("no ride file can save, log or report ride data", () => {
  const names = RIDE_FILES.map((path) => relative(root, path));
  // So a folder that moves can't leave this passing on nothing.
  for (const name of [
    "src/rides/store.ts",
    "src/rides/useHold.ts",
    "src/components/rides/AddressReveal.tsx",
    "src/alerts/sync.ts",
    "src/components/alerts/RecentAlerts.tsx",
    "src/pass/api.ts",
    "src/pass/camera.ts",
    "src/pass/failureWords.ts",
    "src/pass/rides.ts",
    "src/pass/usePasses.ts",
    "src/pass/usePickupCheck.ts",
    "src/pass/useRiders.ts",
    "src/pass/useScan.ts",
    "src/pass/useWhileInFront.ts",
    "src/pass/wallet.ts",
    "src/components/pass/PassCard.tsx",
    "src/components/pass/PassRideRow.tsx",
    "src/components/pass/PickupPhrase.tsx",
    "src/components/pass/RidersCard.tsx",
    "src/components/pass/ScanResult.tsx",
    "src/components/pass/VerifyPickup.tsx",
    "src/app/(app)/pass/index.tsx",
    "src/app/(app)/pass/scan.tsx",
    "src/app/(app)/pass/check/[rideId].tsx",
    "src/app/(app)/pass/show/[rideId].tsx",
    "src/app/(app)/rides/ask.tsx",
  ]) {
    expect(names).toContain(name);
  }
  expect(RIDE_FILES.flatMap((path) => leaks(path, readFileSync(path, "utf8")).map((leak) => `${relative(root, path)}: ${leak}`))).toEqual([]);
});

// ---- Asked in the Screen ----
// These files have riders' names, so what they ask is part of the screen, with the
// privacy cover over it, and never an iOS alert, which is a window of its own.

/** Each way a file could put up an iOS alert: React Native's own, or confirm.ts, which wraps it. */
const alerts = (source: string) => source.match(/\bAlert\b|\/confirm"|\bconfirmFirst\b/g) ?? [];

test("no pass hook or part of a pass screen puts up an iOS alert", () => {
  expect(alerts('import { Alert } from "react-native"; import { confirmFirst } from "../rides/confirm";')).toEqual(["Alert", "confirmFirst", '/confirm"']);
  expect(alerts('import { confirmPickupCheck } from "./api";')).toEqual([]);
  const files = ["src/pass", "src/components/pass"].flatMap((dir) => screenFiles(join(root, dir)));
  expect(files.length).toBeGreaterThan(10);
  expect(files.filter((path) => alerts(readFileSync(path, "utf8")).length).map((path) => relative(root, path))).toEqual([]);
});
