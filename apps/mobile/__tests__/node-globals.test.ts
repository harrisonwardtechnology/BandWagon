// The iPhone has no Node, but jest does, so app code that used something of Node's
// would pass every other test here and crash on the phone. The type check catches it.
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import ts from "typescript";

import pkg from "../package.json";

const root = join(__dirname, "..");
const config = ts.getParsedCommandLineOfConfigFile(join(root, "tsconfig.json"), {}, {
  ...ts.sys,
  onUnRecoverableConfigFileDiagnostic: (problem) => {
    throw new Error(String(problem.messageText));
  },
})!;

/** What `npm run typecheck` says about each of these, as files in src. */
function typecheck(sources: Record<string, string>): Record<string, string[]> {
  const files = new Map(Object.entries(sources).map(([name, text]) => [join(root, "src", `${name}.probe.ts`), text]));
  const host = ts.createCompilerHost(config.options);
  const { getSourceFile, fileExists, readFile } = host;
  host.fileExists = (path) => files.has(path) || fileExists(path);
  host.readFile = (path) => files.get(path) ?? readFile(path);
  host.getSourceFile = (path, ...rest) =>
    files.has(path) ? ts.createSourceFile(path, files.get(path)!, rest[0]) : getSourceFile(path, ...rest);
  // The rest of the app comes along, in case something it imports brings Node's types with it.
  const program = ts.createProgram([...config.fileNames, ...files.keys()], config.options, host);
  return Object.fromEntries(
    [...files.keys()].map((path, index) => [
      Object.keys(sources)[index],
      program.getSemanticDiagnostics(program.getSourceFile(path)).map((one) => ts.flattenDiagnosticMessageText(one.messageText, " ")),
    ]),
  );
}

test("app code that uses something of Node's fails the type check", () => {
  const found = typecheck({
    fine: "export const length = new TextEncoder().encode(process.env.EXPO_PUBLIC_API_BASE_URL ?? '').length;",
    buffer: 'export const bytes = Buffer.from("x");',
    folder: "export const here = __dirname;",
    module: 'import { readFileSync } from "node:fs";\nexport const read = readFileSync;',
    jest: "export const mock = jest.fn();",
  });
  expect(found.fine).toEqual([]);
  expect(found.buffer.join()).toMatch(/Cannot find name 'Buffer'/);
  expect(found.folder.join()).toMatch(/Cannot find name '__dirname'/);
  expect(found.module.join()).toMatch(/Cannot find name 'node:fs'|Cannot find module 'node:fs'/);
  expect(found.jest.join()).toMatch(/Cannot find name 'jest'/);
}, 120_000);

test("the type check covers the app and the tests, each with its own types", () => {
  expect(pkg.scripts.typecheck).toBe("tsc --noEmit && tsc --noEmit -p __tests__");
  const checked = config.fileNames.map((path) => relative(root, path));
  expect(checked).toContain("src/app/_layout.tsx");
  expect(checked.filter((path) => !/^(src|\.expo)\/|^expo-env/.test(path))).toEqual([]);
});

/** Members of `process` other than `env`, which the build fills in. */
function processUses(source: string): string[] {
  const file = ts.createSourceFile("app.tsx", source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const found: string[] = [];
  const visit = (node: ts.Node) => {
    if (ts.isIdentifier(node) && node.text === "process") {
      const { parent } = node;
      const isName = (ts.isPropertyAccessExpression(parent) && parent.name === node) || ts.isPropertyAssignment(parent);
      const isEnv = ts.isPropertyAccessExpression(parent) && parent.expression === node && parent.name.text === "env";
      if (!isName && !isEnv) found.push(parent.getText());
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  return found;
}

// Expo's own types let any member of `process` through, so the type check can't.
test("app code uses nothing of process but process.env", () => {
  expect(processUses("const a = process.cwd(); const b = process.env.X; const { version } = process;")).toEqual([
    "process.cwd",
    "{ version } = process",
  ]);
  const files = readdirSync(join(root, "src"), { recursive: true, encoding: "utf8" }).filter((name) => /\.tsx?$/.test(name));
  expect(files.length).toBeGreaterThan(20);
  expect(files.flatMap((name) => processUses(readFileSync(join(root, "src", name), "utf8")).map((use) => `${name}: ${use}`))).toEqual([]);
});
