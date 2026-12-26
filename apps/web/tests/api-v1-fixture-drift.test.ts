import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { buildOpenApiDocument } from "../src/lib/api-v1/openapi.ts";

const REFRESH = `node --experimental-strip-types -e "import('./src/lib/api-v1/openapi.ts').then(m => require('fs').writeFileSync('../mobile/__tests__/fixtures/openapi.json', JSON.stringify(m.buildOpenApiDocument(), null, 2) + '\\n'))"`;
const read = (path: string) => readFile(new URL(`../../mobile/${path}`, import.meta.url), "utf8");

test("the iPhone app's saved API document is the one the server builds", async () => {
  const saved: unknown = JSON.parse(await read("__tests__/fixtures/openapi.json"));
  const built: unknown = JSON.parse(JSON.stringify(buildOpenApiDocument()));
  assert.deepEqual(saved, built, `The saved copy in apps/mobile is out of date. In apps/web, run:\n${REFRESH}\nThen run npm test in apps/mobile and fix any type it names.`);
});

test("the refresh command above is the one in the app's README", async () => {
  assert.ok((await read("README.md")).includes(REFRESH));
});
