import { renderHook, waitFor } from "@testing-library/react-native";
import { readFileSync, readdirSync } from "node:fs";
import { join, relative } from "node:path";
import type { ReactNode } from "react";
import ts from "typescript";

import { SessionProvider, useSession } from "../src/session/SessionProvider";
import { KEYS } from "../src/session/keys";

/** What was done to the Keychain and the marker, in order. */
let mockDone: string[] = [];
const mockStore = new Map<string, string>();
let mockRefused: string | null = null;
jest.mock("expo-secure-store", () => ({
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: 6,
  getItemAsync: jest.fn(async (key: string) => {
    mockDone.push(`read ${key}`);
    return mockStore.get(key) ?? null;
  }),
  setItemAsync: jest.fn(async (key: string, value: string) => void mockStore.set(key, value)),
  deleteItemAsync: jest.fn(async (key: string) => {
    if (key === mockRefused) throw new Error("keychain");
    mockDone.push(`delete ${key}`);
    mockStore.delete(key);
  }),
}));
const mockFiles = new Map<string, string>();
let mockDisk: "works" | "unreadable" | "unwritable" = "works";
jest.mock("expo-file-system", () => ({
  Paths: { cache: "file:///cache", document: "file:///documents" },
  File: class {
    uri: string;
    constructor(folder: string, name: string) {
      this.uri = `${folder}/${name}`;
    }
    get exists() {
      if (mockDisk === "unreadable") throw new Error("disk");
      return mockFiles.has(this.uri);
    }
    create() {
      if (mockDisk === "unwritable") throw new Error("disk");
      mockDone.push(`create ${this.uri}`);
      mockFiles.set(this.uri, "");
    }
    delete() {
      mockFiles.delete(this.uri);
    }
  },
}));
jest.mock("../src/config", () => ({ apiBaseUrl: () => "https://bandwagon.club" }));
jest.mock("react-native-passkeys", () => ({}));
jest.mock("@expo/app-integrity", () => ({ isSupported: true }));

const MARKER = "file:///documents/installed";
const ALL_KEYS = Object.values(KEYS);

beforeEach(() => {
  mockDone = [];
  mockStore.clear();
  // Left in the Keychain by the copy of the app that was deleted.
  for (const key of ALL_KEYS) mockStore.set(key, "left over");
  mockFiles.clear();
  mockDisk = "works";
  mockRefused = null;
  global.fetch = jest.fn() as unknown as typeof fetch;
});

/** A copy of a module as it is at a new start of the app. */
function fresh<T>(path: string): T {
  let loaded!: T;
  jest.isolateModules(() => (loaded = require(path) as T));
  return loaded;
}
const start = () => fresh<typeof import("../src/session/freshInstall")>("../src/session/freshInstall").clearIfFreshInstall();

// First, so the app's own copy of the check hasn't run yet.
test("the session wipes a fresh install before it reads the token", async () => {
  const { result } = await renderHook(() => useSession(), {
    wrapper: ({ children }: { children: ReactNode }) => <SessionProvider>{children}</SessionProvider>,
  });
  await waitFor(() => expect(result.current.status).toBe("signedOut"));
  const firstRead = mockDone.findIndex((done) => done.startsWith("read "));
  const before = mockDone.slice(0, firstRead).filter((done) => !done.endsWith(".probe"));
  expect(before).toEqual([...ALL_KEYS.map((key) => `delete ${key}`), `create ${MARKER}`]);
  expect(global.fetch).not.toHaveBeenCalled();
});

test("with no marker every key is wiped, and then the marker is written", async () => {
  await start();
  expect(mockStore.size).toBe(0);
  const deleted = mockDone.filter((done) => done.startsWith("delete "));
  expect(deleted).toEqual(ALL_KEYS.map((key) => `delete ${key}`));
  expect(mockDone.at(-1)).toBe(`create ${MARKER}`);
  // The marker holds nothing, and it's the only file left.
  expect([...mockFiles]).toEqual([[MARKER, ""]]);
});

test("with the marker there, nothing is wiped", async () => {
  mockFiles.set(MARKER, "");
  await start();
  expect(mockDone).toEqual([]);
  expect(mockStore.size).toBe(ALL_KEYS.length);
});

test.each(["unreadable", "unwritable"] as const)("a marker that's %s wipes nothing and doesn't fail", async (disk) => {
  mockDisk = disk;
  await expect(start()).resolves.toBeUndefined();
  expect(mockDone).toEqual([]);
  expect(mockStore.size).toBe(ALL_KEYS.length);
});

test("a key the Keychain won't delete leaves no marker, so the next start tries again", async () => {
  mockRefused = KEYS.sessionToken;
  await expect(start()).resolves.toBeUndefined();
  expect(mockFiles.has(MARKER)).toBe(false);
  expect(mockStore.size).toBe(1);
  mockRefused = null;
  await start();
  expect(mockStore.size).toBe(0);
  expect(mockFiles.has(MARKER)).toBe(true);
});

test("one start checks only once, however many ask", async () => {
  const { clearIfFreshInstall } = fresh<typeof import("../src/session/freshInstall")>("../src/session/freshInstall");
  await Promise.all([clearIfFreshInstall(), clearIfFreshInstall()]);
  await clearIfFreshInstall();
  expect(mockDone.filter((done) => done.startsWith("delete "))).toHaveLength(ALL_KEYS.length);
});

test("a problem report doesn't send a deleted copy's sign-in", async () => {
  const { report } = fresh<typeof import("../src/reporting/report")>("../src/reporting/report");
  // Loading React Native afresh puts its own fetch back.
  const send = jest.fn();
  global.fetch = send;
  report(new Error("boom"), "(auth)/sign-in");
  await new Promise((done) => setTimeout(done, 20));
  expect(mockStore.size).toBe(0);
  expect(send).not.toHaveBeenCalled();
});

// ---- The List of Keys ----

/**
 * Every use of SecureStore that could name a key missing from KEYS: the key has
 * to be KEYS.something, or a parameter typed KeychainKey.
 */
function unlisted(source: string): string[] {
  const file = ts.createSourceFile("source.tsx", source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const found: string[] = [];

  const listed = (key: ts.Expression): boolean => {
    if (ts.isPropertyAccessExpression(key)) return key.expression.getText() === "KEYS" && key.name.text in KEYS;
    for (let node: ts.Node | undefined = key; node; node = node.parent) {
      if (!ts.isFunctionLike(node)) continue;
      const parameter = node.parameters.find((one) => one.name.getText() === key.getText());
      if (parameter) return parameter.type?.getText() === "KeychainKey";
    }
    return false;
  };

  const visit = (node: ts.Node) => {
    // Any other way of importing it would get past the check below.
    if (ts.isImportDeclaration(node) && (node.moduleSpecifier as ts.StringLiteral).text === "expo-secure-store") {
      const bindings = node.importClause?.namedBindings;
      if (!bindings || !ts.isNamespaceImport(bindings) || bindings.name.text !== "SecureStore") found.push(node.getText());
    }
    if (ts.isPropertyAccessExpression(node) && node.expression.getText() === "SecureStore" && /Item(Async)?$/.test(node.name.text)) {
      const call = node.parent;
      const key = ts.isCallExpression(call) && call.expression === node ? call.arguments[0] : undefined;
      if (!key || !listed(key)) found.push(call.getText());
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  return found;
}

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(path);
    return /\.tsx?$/.test(entry.name) ? [path] : [];
  });
}

test("the key check catches a key that isn't on the list", () => {
  for (const bad of [
    'SecureStore.getItemAsync("bandwagon.other");',
    'const OTHER = "x"; SecureStore.setItemAsync(OTHER, "1");',
    "SecureStore.deleteItemAsync(KEYS.nope);",
    "const save = (name: string) => SecureStore.setItemAsync(name, '1');",
    "const read = SecureStore.getItemAsync;",
    'import { getItemAsync } from "expo-secure-store";',
  ]) {
    expect(unlisted(bad)).toHaveLength(1);
  }
  expect(unlisted("SecureStore.getItemAsync(KEYS.sessionToken);")).toEqual([]);
  expect(unlisted("const save = (name: KeychainKey) => inTurn(() => SecureStore.setItemAsync(name, '1'));")).toEqual([]);
});

test("every Keychain key used in the app is on the one list", () => {
  const root = join(__dirname, "../src");
  const offenders = sourceFiles(root).flatMap((path) =>
    unlisted(readFileSync(path, "utf8")).map((use) => `${relative(root, path)}: ${use}`),
  );
  expect(offenders).toEqual([]);
});
