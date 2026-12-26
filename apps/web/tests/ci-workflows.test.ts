import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { readdir, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

const WORKFLOW = new URL("../../../.github/workflows/production-synthetic.yml", import.meta.url);

// The shell of the "Check configuration" step, without the YAML indentation.
async function configStepScript() {
  const workflow = await readFile(WORKFLOW, "utf8");
  const start = workflow.indexOf("- name: Check configuration");
  const end = workflow.indexOf("- name: Verify live, ready, and deep health");
  assert.ok(start > 0 && end > start, "both steps exist");
  const step = workflow.slice(start, end);
  const run = step.slice(step.indexOf("run: |") + "run: |".length);
  return { workflow, step, script: run.split("\n").map((line) => line.replace(/^ {10}/, "")).join("\n") };
}

function runConfigStep(script: string, productionUrl: string) {
  const dir = mkdtempSync(join(tmpdir(), "bandwagon-synthetic-"));
  try {
    const output = join(dir, "output");
    const summary = join(dir, "summary");
    const stdout = execFileSync("bash", ["-e", "-c", script], {
      env: { ...process.env, SYNTHETIC_BASE_URL: productionUrl, GITHUB_OUTPUT: output, GITHUB_STEP_SUMMARY: summary },
      encoding: "utf8",
    });
    const read = (file: string) => { try { return readFileSync(file, "utf8"); } catch { return ""; } };
    return { stdout, output: read(output), summary: read(summary) };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

// The step is bash, as on the GitHub runner. On Windows these two are skipped; the static checks below still run.
const noBash = process.platform === "win32" ? "bash step is only executed on Linux and macOS" : false;

test("the synthetic check skips with a notice when PRODUCTION_URL is unset", { skip: noBash }, async () => {
  const { script } = await configStepScript();
  // Exit code 0: execFileSync would throw on anything else.
  const skipped = runConfigStep(script, "");
  assert.match(skipped.stdout, /^::notice title=Synthetic check skipped::.*PRODUCTION_URL/m);
  assert.equal(skipped.output.trim(), "configured=false");
  assert.match(skipped.summary, /PRODUCTION_URL is not set/);
});

test("the synthetic check still runs when PRODUCTION_URL is set", { skip: noBash }, async () => {
  const { script } = await configStepScript();
  const configured = runConfigStep(script, "https://bandwagon.club");
  assert.equal(configured.output.trim(), "configured=true");
  assert.doesNotMatch(configured.stdout, /::notice/);
});

test("the health step only runs when configured, and the schedule is unchanged", async () => {
  const { workflow, step } = await configStepScript();
  assert.match(step, /id: config/);
  assert.doesNotMatch(step, /exit 1/);
  assert.match(step, /::notice title=Synthetic check skipped::/);
  assert.match(step, /echo "configured=false" >> "\$GITHUB_OUTPUT"/);
  const health = workflow.slice(workflow.indexOf("- name: Verify live, ready, and deep health"));
  assert.match(health, /^\s+if: steps\.config\.outputs\.configured == 'true'$/m);
  // A real health failure must still fail the run.
  assert.match(health, /throw new Error\(`\$\{path\} failed with HTTP/);
  assert.match(workflow, /schedule:\s+- cron: "17 \* \* \* \*"/);
});

test("the domain change guide uses a reserved example domain", async () => {
  const guide = await readFile(new URL("../../../docs/operations/CHANGING-TENANT-DOMAIN.md", import.meta.url), "utf8");
  assert.doesNotMatch(guide, /bandwagonrides\.com/);
  assert.match(guide, /Moving from `bandwagon\.club` to a new product domain, `example\.org`/);
  assert.match(guide, /TENANT_BASE_DOMAIN=example\.org/);
});

test("mobile checks run on Linux only when apps/mobile changes", async () => {
  const wf = await readFile(new URL("../../../.github/workflows/mobile-check.yml", import.meta.url), "utf8");
  assert.match(wf, /pull_request:\s+paths:\s+- "apps\/mobile\/\*\*"/);
  assert.match(wf, /runs-on: ubuntu-latest/);
  assert.doesNotMatch(wf, /macos/);
  assert.match(wf, /npm run typecheck/);
  assert.match(wf, /npm test/);
  assert.match(wf, /permissions:\s+contents: read/);
});

test("the iPhone build starts by hand only and skips cleanly without a token", async () => {
  const wf = await readFile(new URL("../../../.github/workflows/mobile-build.yml", import.meta.url), "utf8");
  assert.match(wf, /^on:\s+workflow_dispatch:/m);
  assert.doesNotMatch(wf, /pull_request|pull_request_target|push:|schedule:/);
  assert.doesNotMatch(wf, /macos/);
  assert.match(wf, /::notice title=iPhone build skipped::.*EXPO_TOKEN/);
  assert.match(wf, /eas build --platform ios --profile "\$BUILD_PROFILE" --non-interactive --no-wait --auto-submit/);
  assert.match(wf, /permissions:\s+contents: read/);
  assert.match(wf, /^\s+if: steps\.config\.outputs\.configured == 'true'$/m);
});

/** The shell of the step that starts the build, without the YAML indentation. */
async function buildStepScript() {
  const workflow = await readFile(new URL("../../../.github/workflows/mobile-build.yml", import.meta.url), "utf8");
  const step = workflow.slice(workflow.indexOf("- name: Start the iPhone build"));
  const run = step.slice(step.indexOf("run: |") + "run: |".length);
  return { workflow, step, script: run.split("\n").map((line) => line.replace(/^ {10}/, "")).join("\n") };
}

test("the iPhone build offers production or staging, and the choice never enters the script unchecked", async () => {
  const { workflow, step } = await buildStepScript();
  assert.match(
    workflow,
    /workflow_dispatch:\s+inputs:\s+profile:\s+description: .+\s+type: choice\s+options:\s+- production\s+- staging\s+default: production\s/,
  );
  assert.match(step, /BUILD_PROFILE: \$\{\{ inputs\.profile \}\}/);
  // The only place the input appears is that env: line.
  assert.equal(workflow.match(/inputs\./g)?.length, 1);
});

test("only the two known profiles reach eas build", { skip: noBash }, async () => {
  const { script } = await buildStepScript();
  // eas is replaced by a function that prints what it was asked for.
  const run = (profile: string) =>
    execFileSync("bash", ["-e", "-c", `eas() { echo "eas $*"; }\n${script}`], {
      env: { ...process.env, BUILD_PROFILE: profile },
      encoding: "utf8",
    });
  for (const profile of ["production", "staging"]) {
    assert.equal(run(profile).trim(), `eas build --platform ios --profile ${profile} --non-interactive --no-wait --auto-submit`);
  }
  for (const profile of ["", "preview", "Staging", "staging production", "production|staging", "$(echo staging)", "staging; echo no"]) {
    assert.throws(() => run(profile), (error: { stdout: string }) => !/^eas /m.test(error.stdout), profile);
  }
});

test("mobile checks also run when the build workflow or the mobile docs change, and run the guard tests", async () => {
  const wf = await readFile(new URL("../../../.github/workflows/mobile-check.yml", import.meta.url), "utf8");
  assert.match(wf, /- "\.github\/workflows\/mobile-build\.yml"/);
  assert.match(wf, /- "docs\/mobile\/\*\*"/);
  assert.match(wf, /node --test --experimental-strip-types tests\/ci-workflows\.test\.ts tests\/mobile-setup-guide\.test\.ts tests\/mobile-docs\.test\.ts/);
});

test("the iPhone build skips with a notice until the App Store Connect app ID is in eas.json", async () => {
  const wf = await readFile(new URL("../../../.github/workflows/mobile-build.yml", import.meta.url), "utf8");
  assert.match(wf, /::notice title=iPhone build skipped::.*ascAppId/);
  assert.ok(wf.indexOf("uses: actions/checkout@v4") < wf.indexOf("id: config"), "checkout comes before the configuration check");
});

test("the root .gitignore keeps key files and local settings out of the repo and EAS uploads", async () => {
  const lines = (await readFile(new URL("../../../.gitignore", import.meta.url), "utf8")).split(/\r?\n/);
  for (const entry of ["*.p8", "*.p12", "*.mobileprovision", "credentials.json", ".env", ".env.*"]) {
    assert.ok(lines.includes(entry), `.gitignore lists ${entry}`);
  }
});

async function easignoreFiles(dir: URL): Promise<string[]> {
  const found: string[] = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    if (entry.name === "node_modules" || entry.name === ".git") continue;
    if (entry.name === ".easignore") found.push(new URL(entry.name, dir).pathname);
    else if (entry.isDirectory()) found.push(...(await easignoreFiles(new URL(`${encodeURIComponent(entry.name)}/`, dir))));
  }
  return found;
}

test("the repo has no .easignore", async () => {
  assert.deepEqual(
    await easignoreFiles(new URL("../../../", import.meta.url)),
    [],
    "EAS reads .easignore only at the repo root, and one there replaces every .gitignore for uploads. Use .gitignore instead.",
  );
});
