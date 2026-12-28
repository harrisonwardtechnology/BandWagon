import assert from "node:assert/strict";
import crypto from "node:crypto";
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { registerHooks } from "node:module";
import test, { after, type TestContext } from "node:test";
import { inspect } from "node:util";
import { passesToShow } from "../src/lib/api-v1/ride-pass.ts";
import { walletLinkResponse } from "../src/lib/api-v1/schemas.ts";
import { walletConfig, walletMode, walletProblems } from "../src/lib/wallet/config.ts";
import { walletHealth } from "../src/lib/wallet/health.ts";
import { buildRidePass, type RidePassInput } from "../src/lib/wallet/pass.ts";
import { signDetached } from "../src/lib/wallet/signed-data.ts";
import { storedZip } from "../src/lib/wallet/stored-zip.ts";
import { makeWalletChain, noWalletTools, PASS_TYPE_ID, TEAM_ID, unzipWithPython } from "./fixtures/wallet-chain.ts";

// The real Platform Health route, with the sign-in check and the other checks replaced.
const world = { allowed: true };
Object.assign(globalThis, { world });
const STUBS: Record<string, string> = {
  "next/server": `export const NextResponse = { json: (body, init) => Response.json(body, init) };`,
  "@/lib/auth": `export const requirePlatformRole = async () => { if (!world.allowed) throw new Error("Platform administrator access is required"); return {}; };`,
  "@/lib/platform-health": `export const getPlatformHealth = async () => ({ overall: "healthy", integrations: [{ key: "database", status: "healthy" }], summary: { healthy: 1, degraded: 0, failed: 0 } });`,
  "@/lib/domain-health": `export const getCustomDomainHealth = async () => ({ domains: [], provider: {}, summary: { healthy: 2, degraded: 0, failed: 0 } });`,
  "@/lib/error-monitoring": `export const resolveApplicationError = async () => ({});`,
};
registerHooks({
  resolve(specifier, context, next) {
    if (Object.hasOwn(STUBS, specifier)) return { url: `data:text/javascript,${encodeURIComponent(STUBS[specifier])}`, shortCircuit: true };
    if (!specifier.startsWith("@/")) return next(specifier, context);
    const file = new URL(`../src/${specifier.slice(2)}.ts`, import.meta.url);
    return next(existsSync(file) ? file.href : specifier, context);
  },
});
const { GET: platformHealth } = await import("../src/app/api/admin/health/route.ts");

const needsTools = { skip: noWalletTools };
const DAY = 86_400_000;
const CODE = `https://rides.example.org/app/rides/scan#p=${"Ab3_-".repeat(9).slice(0, 43)}`;
const PICKUP = new Date("2027-01-02T23:30:15.250Z");
const REDIS_URL = "redis://redis.example.org:6379";
const CLOSES = new Date("2027-01-03T11:30:15.250Z");

let made: ReturnType<typeof makeWalletChain> | undefined;
const chain = () => (made ??= makeWalletChain());
after(() => made?.remove());

const signer = () => ({ certPem: chain().leaf.cert, keyPem: chain().leaf.key });
const input = (more: Partial<RidePassInput> = {}): RidePassInput => ({ serial: "0123456789abcdef".repeat(2), code: CODE, pickupAt: PICKUP, closesAt: CLOSES, riderNumber: 1, riderCount: 1, ...more });
const build = (more: Partial<RidePassInput> = {}) => buildRidePass(input(more), walletConfig(chain().settings)!);
const passJson = (more: Partial<RidePassInput> = {}) => JSON.parse(unzipWithPython(build(more))["pass.json"].toString("utf8"));

/** Fails when what's shown holds a line of a certificate or the key, or the code. */
function assertNoSecrets(shown: unknown, env: Record<string, string | undefined> = chain().settings) {
  const text = typeof shown === "string" ? shown : `${JSON.stringify(shown)}${inspect(shown, { depth: 9 })}`;
  for (const value of Object.values(env)) for (const line of (value ?? "").split(/\n|\\n/)) if (line.length > 3) assert.ok(!text.includes(line), "a setting's value is shown");
  assert.ok(!text.includes(CODE) && !text.includes("BEGIN "), "a code or a PEM is shown");
}

// ---- The signature ----

test("a signature verifies with openssl, and not once a byte has changed", needsTools, () => {
  const content = Buffer.from('{ "pass.json" : "ef3f648e787a16ac49fff2c0daa8615e1fa15df9" }\n');
  const signature = signDetached(content, signer(), [chain().wwdr.cert]);
  assert.equal(chain().verifies(signature, content), true);
  const changed = Buffer.from(content);
  changed[5] ^= 1;
  assert.equal(chain().verifies(signature, changed), false);
  const broken = Buffer.from(signature);
  broken[broken.length - 1] ^= 1;
  assert.equal(chain().verifies(broken, content), false);
  // The middle certificate travels in the signature. Without it nothing leads to the root.
  assert.equal(chain().verifies(signDetached(content, signer(), []), content), false);
  assert.equal(signature.includes(content), false);
});

test("a signature says what it's of, when it was made and by whom, in the form Apple asks for", needsTools, async () => {
  const signature = signDetached(Buffer.from("manifest"), signer(), [chain().wwdr.cert]);
  await writeFile(chain().path("printed"), signature);
  const printed = chain().openssl("cms", "-cmsout", "-print", "-noout", "-inform", "DER", "-in", "printed").toString();
  for (const part of [/eContent: <ABSENT>/, /object: contentType/, /object: signingTime/, /object: messageDigest/, /algorithm: rsaEncryption/, /algorithm: sha256 /, /d\.issuerAndSerialNumber/]) assert.match(printed, part);
  assert.equal(printed.match(/d\.certificate:/g)?.length, 2);
  // DER puts a set in the order of its bytes, which here is shortest first. openssl accepts any order, so it's checked.
  assert.match(printed, /object: contentType[\s\S]*object: signingTime[\s\S]*object: messageDigest/);
  const signedAt = printed.match(/UTCTIME:(.+) GMT/)?.[1];
  assert.ok(Math.abs(Date.parse(`${signedAt} GMT`) - Date.now()) < 60_000, signedAt);
});

test("content of any size is signed, whatever the lengths come to", needsTools, () => {
  for (const size of [0, 1, 127, 128, 70_000]) {
    const content = crypto.randomBytes(size);
    assert.equal(chain().verifies(signDetached(content, signer(), [chain().wwdr.cert, chain().root.cert]), content), true, `${size} bytes`);
  }
});

test("a signature that can't be made says so without quoting the key", needsTools, () => {
  const { certPem, keyPem } = signer();
  for (const wrong of [{ certPem, keyPem: keyPem.slice(0, 300) }, { certPem: keyPem, keyPem }, { certPem: certPem.slice(0, 300), keyPem }]) {
    assert.throws(() => signDetached(Buffer.from(CODE), wrong, []), (error: Error) => {
      assert.equal(error.message, "The Wallet pass couldn't be signed");
      assert.equal(error.cause, undefined);
      assertNoSecrets(error);
      return true;
    });
  }
});

test("either digest makes a signature openssl verifies, and it says which one in both places", needsTools, async () => {
  for (const [digest, printedAs] of [["sha256", "sha256"], ["sha1", "sha1"]] as const) {
    const content = Buffer.from("manifest");
    const signature = signDetached(content, signer(), [chain().wwdr.cert], digest);
    assert.equal(chain().verifies(signature, content), true, digest);
    assert.equal(chain().verifies(signature, Buffer.from("manifesT")), false, digest);
    await writeFile(chain().path("printed"), signature);
    const printed = chain().openssl("cms", "-cmsout", "-print", "-noout", "-inform", "DER", "-in", "printed").toString();
    // The signed data's list of digests and the signer's own, and no other digest anywhere outside the certificates.
    assert.equal(printed.match(new RegExp(`algorithm: ${printedAs} \\(`, "g"))?.length, 2, digest);
  }
});

// ---- The zip ----

const files = [
  { name: "pass.json", data: Buffer.from("{}") },
  { name: "icon@2x.png", data: crypto.randomBytes(70_000) },
  { name: "empty", data: Buffer.alloc(0) },
  { name: "en.lproj/logo.png", data: Buffer.from("123456789") },
];

test("a zip gives every file back byte for byte, with a CRC-32 that's right", needsTools, () => {
  const zip = storedZip(files);
  const back = unzipWithPython(zip);
  assert.deepEqual(Object.keys(back), files.map((file) => file.name));
  for (const { name, data } of files) assert.ok(back[name].equals(data), name);
  // The published check value for CRC-32.
  assert.ok(zip.includes(Buffer.from([0x26, 0x39, 0xf4, 0xcb])));
  // The same files make the same bytes, whenever that is.
  assert.ok(storedZip(files).equals(zip));
});

// ---- The pass ----

const FILES = ["pass.json", "icon.png", "icon@2x.png", "icon@3x.png", "logo.png", "logo@2x.png", "manifest.json", "signature"];

test("a pass holds exactly its files, each one's hash, and a signature over them", needsTools, () => {
  const inside = unzipWithPython(build());
  assert.deepEqual(Object.keys(inside).sort(), [...FILES].sort());
  const manifest = JSON.parse(inside["manifest.json"].toString("utf8"));
  const hashes = Object.fromEntries(FILES.slice(0, -2).map((name) => [name, crypto.createHash("sha1").update(inside[name]).digest("hex")]));
  assert.deepEqual(manifest, hashes);
  assert.equal(chain().verifies(inside.signature, inside["manifest.json"]), true);
  assert.equal(chain().verifies(inside.signature, Buffer.concat([inside["manifest.json"], Buffer.from(" ")])), false);
});

test("the pictures are PNGs at the sizes Apple lists", needsTools, () => {
  const inside = unzipWithPython(build());
  const sizes = Object.fromEntries(FILES.filter((name) => name.endsWith(".png")).map((name) => {
    assert.ok(inside[name].subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])), name);
    return [name, [inside[name].readUInt32BE(16), inside[name].readUInt32BE(20)]];
  }));
  assert.deepEqual(sizes, { "icon.png": [29, 29], "icon@2x.png": [58, 58], "icon@3x.png": [87, 87], "logo.png": [50, 50], "logo@2x.png": [100, 100] });
});

test("pass.json is these keys and words and nothing else", needsTools, () => {
  const always = {
    formatVersion: 1,
    passTypeIdentifier: PASS_TYPE_ID,
    teamIdentifier: TEAM_ID,
    serialNumber: input().serial,
    organizationName: "BandWagon",
    description: "BandWagon Ride Pass",
    logoText: "BandWagon",
    sharingProhibited: true,
    foregroundColor: "rgb(255, 255, 255)",
    backgroundColor: "rgb(7, 26, 51)",
    labelColor: "rgb(245, 168, 0)",
    barcodes: [{ format: "PKBarcodeFormatQR", message: CODE, messageEncoding: "iso-8859-1" }],
  };
  const primaryFields = [{ key: "pass", label: "Ride Pass", value: "Show This to Your Driver" }];
  const pickup = { key: "pickup", label: "Pickup", value: "2027-01-02T23:30:15Z", dateStyle: "PKDateStyleMedium", timeStyle: "PKDateStyleShort" };
  const rider = { key: "rider", label: "For", value: "Rider 1 of 2" };
  const timed = { relevantDates: [{ date: "2027-01-02T23:30:15Z" }], expirationDate: "2027-01-03T11:30:15Z" };

  assert.deepEqual(passJson(), { ...always, ...timed, generic: { primaryFields, auxiliaryFields: [pickup] } });
  assert.deepEqual(passJson({ riderCount: 2 }), { ...always, ...timed, generic: { primaryFields, secondaryFields: [rider], auxiliaryFields: [pickup] } });
  assert.deepEqual(passJson({ riderNumber: 2, riderCount: 3 }).generic.secondaryFields, [{ ...rider, value: "Rider 2 of 3" }]);
  assert.deepEqual(passJson({ pickupAt: null, closesAt: null }), { ...always, generic: { primaryFields } });
  assert.deepEqual(passJson({ pickupAt: null }), { ...always, expirationDate: timed.expirationDate, generic: { primaryFields } });
});

test("anything else handed to the builder by mistake goes nowhere", needsTools, () => {
  const mistake = { name: "Riley Testperson", title: "Marching Practice", address: "1 Test Way", community: "Test Band", driver: "Dana" };
  const { signature: _signed, ...inside } = unzipWithPython(buildRidePass({ ...input(), ...mistake } as RidePassInput, walletConfig(chain().settings)!));
  const everything = Object.values(inside).map((data) => data.toString("latin1")).join("\n");
  for (const words of Object.values(mistake)) assert.equal(everything.includes(words), false, words);
});

// ---- The settings ----

const withSetting = (change: Record<string, string | undefined>) => ({ ...chain().settings, ...change });

test("good settings are on, with real line breaks or \\n, and a space around a value is forgiven", needsTools, () => {
  const { settings } = chain();
  const oneLine = Object.fromEntries(Object.entries(settings).map(([name, value]) => [name, ` ${value.replaceAll("\n", "\\n")} `]));
  for (const env of [settings, oneLine]) {
    assert.deepEqual(walletProblems(env), []);
    assert.equal(walletMode(env), "on");
  }
  // A line break written as two characters still makes a pass that verifies.
  const inside = unzipWithPython(buildRidePass(input(), walletConfig(oneLine)!));
  assert.equal(chain().verifies(inside.signature, inside["manifest.json"]), true);
});

test("a PEM with its line breaks written as \\r\\n is read", needsTools, () => {
  const written = Object.fromEntries(Object.entries(chain().settings).map(([name, value]) => [name, value.replaceAll("\n", "\\r\\n")]));
  assert.deepEqual(walletProblems(written), []);
  const inside = unzipWithPython(buildRidePass(input(), walletConfig(written)!));
  assert.equal(chain().verifies(inside.signature, inside["manifest.json"]), true);
});

test("the signature digest is sha256 unless WALLET_SIGNATURE_DIGEST says sha1, and the pass is signed with it", needsTools, async () => {
  for (const [value, digest] of [[undefined, "sha256"], ["", "sha256"], [" ", "sha256"], ["sha256", "sha256"], [" sha1 ", "sha1"]] as const) {
    const env = withSetting({ WALLET_SIGNATURE_DIGEST: value });
    assert.deepEqual(walletProblems(env), [], `${value}`);
    const inside = unzipWithPython(buildRidePass(input(), walletConfig(env)!));
    assert.equal(chain().verifies(inside.signature, inside["manifest.json"]), true);
    await writeFile(chain().path("printed"), inside.signature);
    const printed = chain().openssl("cms", "-cmsout", "-print", "-noout", "-inform", "DER", "-in", "printed").toString();
    assert.equal(printed.match(new RegExp(`algorithm: ${digest} \\(`, "g"))?.length, 2, `${value}`);
  }
});

test("without openssl or python3 these tests skip on a computer and fail in CI", () => {
  const fixture = new URL("./fixtures/wallet-chain.ts", import.meta.url).href;
  const load = (env: Record<string, string>) => spawnSync(process.execPath,
    ["--experimental-strip-types", "--input-type=module", "-e", `console.log((await import(${JSON.stringify(fixture)})).noWalletTools)`],
    { env: { NODE_ENV: "test", PATH: "", ...env }, encoding: "utf8" });
  const local = load({});
  assert.deepEqual([local.status, local.stdout.trim()], [0, "not on the path: openssl and python3"]);
  const ci = load({ CI: "true" });
  assert.notEqual(ci.status, 0);
  assert.match(ci.stderr, /not on the path: openssl and python3/);
});

test("each thing that keeps Wallet passes off is named, and no value is shown", needsTools, () => {
  const { settings, leaf, wwdr, root, another } = chain();
  const wrongId = another("wrong-id", { passTypeId: "pass.org.example.other" });
  const wrongTeam = another("wrong-team", { team: "ZZZZZ99999" });
  const strangers = another("strangers", { issuer: "root" });
  const elliptic = another("elliptic", { key: ["-algorithm", "EC", "-pkeyopt", "ec_paramgen_curve:P-256"] });
  const mistakes: [Record<string, string | undefined>, RegExp][] = [
    [{ WALLET_MODE: undefined }, /^WALLET_MODE is not on\.$/],
    [{ WALLET_MODE: "yes" }, /^WALLET_MODE is not on\.$/],
    [{ WALLET_SIGNATURE_DIGEST: "sha512" }, /^WALLET_SIGNATURE_DIGEST is not sha256 or sha1\.$/],
    [{ WALLET_SIGNATURE_DIGEST: "SHA1" }, /^WALLET_SIGNATURE_DIGEST is not sha256 or sha1\.$/],
    [{ WALLET_PASS_TYPE_ID: "" }, /^WALLET_PASS_TYPE_ID is missing\.$/],
    [{ WALLET_PASS_TYPE_ID: "org.example.ride" }, /^WALLET_PASS_TYPE_ID doesn't start with pass\./],
    [{ APPLE_TEAM_ID: undefined }, /^APPLE_TEAM_ID is missing or is not 10 capital letters and digits\.$/],
    [{ APPLE_TEAM_ID: "abcde12345" }, /^APPLE_TEAM_ID /],
    [{ WALLET_PASS_CERT: " " }, /^WALLET_PASS_CERT is missing\.$/],
    [{ WALLET_PASS_CERT: "hello" }, /^WALLET_PASS_CERT is not a certificate in PEM form\.$/],
    [{ WALLET_PASS_CERT: leaf.key }, /^WALLET_PASS_CERT is not a certificate in PEM form\.$/],
    [{ WALLET_WWDR_CERT: undefined }, /^WALLET_WWDR_CERT is missing\.$/],
    [{ WALLET_WWDR_CERT: wwdr.cert.slice(0, 400) }, /^WALLET_WWDR_CERT is not a certificate in PEM form\.$/],
    [{ WALLET_PASS_KEY: undefined }, /^WALLET_PASS_KEY is missing\.$/],
    [{ WALLET_PASS_KEY: leaf.key.replaceAll("\n", "") }, /^WALLET_PASS_KEY is not a private key in PEM form/],
    [{ WALLET_PASS_KEY: leaf.cert }, /^WALLET_PASS_KEY is not a private key in PEM form/],
    [{ WALLET_PASS_KEY: wrongId.key }, /^WALLET_PASS_KEY does not belong to WALLET_PASS_CERT\.$/],
    [{ WALLET_PASS_CERT: elliptic.cert, WALLET_PASS_KEY: elliptic.key }, /^WALLET_PASS_KEY is not an RSA key\.$/],
    [{ WALLET_PASS_CERT: wrongId.cert, WALLET_PASS_KEY: wrongId.key }, /^WALLET_PASS_CERT is not for the pass type in WALLET_PASS_TYPE_ID\.$/],
    [{ WALLET_PASS_CERT: wrongTeam.cert, WALLET_PASS_KEY: wrongTeam.key }, /^WALLET_PASS_CERT is not from the team in APPLE_TEAM_ID\.$/],
    [{ WALLET_PASS_CERT: strangers.cert, WALLET_PASS_KEY: strangers.key }, /^WALLET_WWDR_CERT did not issue WALLET_PASS_CERT\.$/],
    [{ WALLET_WWDR_CERT: root.cert }, /^WALLET_WWDR_CERT did not issue WALLET_PASS_CERT\.$/],
  ];
  for (const [change, words] of mistakes) {
    const env = withSetting(change);
    const problems = walletProblems(env);
    // One mistake is one line, so the list says what to fix.
    assert.equal(problems.length, 1, `${words}: ${problems.join(" ")}`);
    assert.match(problems[0], words);
    assert.deepEqual([walletMode(env), walletConfig(env)], ["off", null]);
    assertNoSecrets(problems, { ...settings, ...env, WALLET_MODE: "" });
  }
  assert.equal(walletProblems({ WALLET_MODE: "on" }).length, 5);
});

test("a certificate that has run out or hasn't started is named, and one about to run out is only a warning", needsTools, () => {
  const { settings } = chain();
  const ends = Date.parse(new crypto.X509Certificate(settings.WALLET_PASS_CERT).validTo);
  const starts = Date.parse(new crypto.X509Certificate(settings.WALLET_PASS_CERT).validFrom);
  assert.deepEqual([walletProblems(settings, ends + 1000), walletConfig(settings, ends + 1000)], [["WALLET_PASS_CERT has expired."], null]);
  assert.deepEqual(walletProblems(settings, starts - DAY), ["WALLET_PASS_CERT is not valid yet.", "WALLET_WWDR_CERT is not valid yet."]);
  assert.deepEqual(walletProblems(settings, ends + 3650 * DAY), ["WALLET_PASS_CERT has expired.", "WALLET_WWDR_CERT has expired."]);
  assert.deepEqual(walletProblems(settings, ends - 12.5 * DAY), ["WALLET_PASS_CERT expires in 12 days."]);
  assert.deepEqual(walletProblems(settings, ends - 1.5 * DAY), ["WALLET_PASS_CERT expires in 1 day."]);
  assert.ok(walletConfig(settings, ends - 12.5 * DAY));
  assert.deepEqual(walletProblems(settings, ends - 31 * DAY), []);
});

function withSettings(t: TestContext, settings: Record<string, string>) {
  const saved = { ...process.env };
  for (const name of Object.keys(chain().settings)) delete process.env[name];
  Object.assign(process.env, settings);
  t.after(() => { process.env = saved; world.allowed = true; });
}

test("the passes answer says whether the server can make a Wallet pass", needsTools, async (t) => {
  const found = { rideId: "r", status: "arrived", title: "Your Ride", pickupAt: null, scheduledPickupAt: null, eventStartsAt: null, eventAllDay: false, driverName: "Dana", vehicle: null, opensAt: null, passes: [] };
  withSettings(t, {});
  assert.equal((await passesToShow(found, "https://rides.example.org")).walletReady, false);
  // Read when it's asked, not when the server started.
  Object.assign(process.env, chain().settings, { REDIS_URL });
  assert.equal((await passesToShow(found, "https://rides.example.org")).walletReady, true);
  // A link needs Redis, so without it there's nothing to offer, and Platform Health agrees.
  for (const missing of ["", " "]) {
    process.env.REDIS_URL = missing;
    assert.equal((await passesToShow(found, "https://rides.example.org")).walletReady, false);
    assert.equal(walletHealth()?.configured, false);
  }
  delete process.env.REDIS_URL;
  assert.equal((await passesToShow(found, "https://rides.example.org")).walletReady, false);
  Object.assign(process.env, { REDIS_URL, WALLET_MODE: "off" });
  assert.equal((await passesToShow(found, "https://rides.example.org")).walletReady, false);
});

test("a link answer is an address and a time, and nothing else", () => {
  const link = { url: "https://rides.example.org/api/wallet-pass/x", expiresAt: "2027-01-02T03:04:05.000Z" };
  assert.deepEqual(walletLinkResponse.parse(link), link);
  for (const wrong of [{ url: link.url }, { ...link, expiresAt: "soon" }, { ...link, ticket: "x" }]) assert.equal(walletLinkResponse.safeParse(wrong).success, false);
});

// ---- Platform Health ----

test("the Wallet Passes line names what's wrong, and isn't there until WALLET_MODE is set", needsTools, () => {
  const settings = { ...chain().settings, REDIS_URL };
  for (const mode of [undefined, "", " "]) assert.equal(walletHealth(withSetting({ WALLET_MODE: mode, WALLET_PASS_KEY: "bad" })), null);
  assert.deepEqual([walletHealth(settings)?.status, walletHealth(settings)?.configured], ["healthy", true]);
  assert.deepEqual([walletHealth({ WALLET_MODE: "off" })?.status, walletHealth({ WALLET_MODE: "off" })?.configured], ["healthy", false]);
  const mismatched = walletHealth(withSetting({ WALLET_PASS_TYPE_ID: "pass.org.example.other" }));
  assert.deepEqual([mismatched?.status, mismatched?.configured], ["failed", false]);
  assert.match(mismatched!.detail, /WALLET_PASS_CERT is not for the pass type in WALLET_PASS_TYPE_ID/);
  assertNoSecrets(mismatched, { ...chain().settings, WALLET_PASS_TYPE_ID: "pass.org.example.other", WALLET_MODE: "" });
  const ends = Date.parse(new crypto.X509Certificate(settings.WALLET_PASS_CERT).validTo);
  const warned = walletHealth(settings, ends - 5.5 * DAY);
  assert.deepEqual([warned?.status, warned?.configured], ["degraded", true]);
  assert.match(warned!.detail, /expires in 5 days/);
});

test("the Wallet Passes line says when there's no Redis, which a link needs", needsTools, () => {
  const words = "REDIS_URL is not set. A Wallet pass link needs it.";
  const { settings } = chain();
  for (const missing of [undefined, ""]) {
    const line = walletHealth({ ...settings, REDIS_URL: missing });
    assert.deepEqual([line?.status, line?.configured, line?.detail], ["failed", false, `No Wallet pass can be made. ${words}`]);
  }
  const both = walletHealth({ WALLET_MODE: "on" })!;
  assert.ok(both.detail.includes("WALLET_PASS_KEY is missing.") && both.detail.endsWith(words));
  const line = walletHealth({ ...settings, REDIS_URL })!;
  assert.deepEqual([line.status, line.detail], ["healthy", "Settings are in place."]);
  assertNoSecrets(walletHealth({ WALLET_MODE: "on", REDIS_URL }), { REDIS_URL });
  // Turned off on purpose, or never set up, it isn't a problem.
  assert.equal(walletHealth({ WALLET_MODE: "off" })?.status, "healthy");
  assert.equal(walletHealth({}), null);
});

test("Platform Health lists it for platform administrators only, and counts it", needsTools, async (t) => {
  const env = withSetting({ WALLET_PASS_KEY: "not a key at all" }) as Record<string, string>;
  withSettings(t, env);
  const { health } = await (await platformHealth()).json();
  assert.deepEqual(health.integrations.map((one: { key: string; status: string }) => [one.key, one.status]), [["database", "healthy"], ["wallet_passes", "failed"]]);
  assert.deepEqual([health.overall, health.summary], ["failed", { healthy: 3, degraded: 0, failed: 1 }]);
  assertNoSecrets(health, { ...chain().settings, ...env, WALLET_MODE: "" });
  world.allowed = false;
  const refused = await platformHealth();
  assert.equal(refused.status, 403);
  assert.doesNotMatch(await refused.text(), /WALLET|wallet_passes/);
});

test("the health routes anyone can open say nothing about Wallet passes", async () => {
  for (const file of ["lib/platform-health.ts", "app/api/health/deep/route.ts", "app/api/health/ready/route.ts", "app/api/health/route.ts", "app/api/health/live/route.ts"]) {
    assert.doesNotMatch(await readFile(new URL(`../src/${file}`, import.meta.url), "utf8"), /wallet/i, file);
  }
});
