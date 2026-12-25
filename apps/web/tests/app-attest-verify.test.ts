import assert from "node:assert/strict";
import crypto from "node:crypto";
import { readFileSync } from "node:fs";
import net from "node:net";
import test from "node:test";
import { isoCBOR } from "@simplewebauthn/server/helpers";
import { APPLE_APP_ATTEST_ROOT_PEM } from "../src/lib/app-attest/apple-root.ts";
import { AttestError, verifyAttestation, type AttestationInput, type AttestationTrust, type AttestReason } from "../src/lib/app-attest/verify.ts";

// Made by scripts/make-app-attest-fixtures.mjs. Nothing in them is real.
const fixture = (name: string) => readFileSync(new URL(`./fixtures/app-attest/${name}`, import.meta.url), "utf8");
const testRootPem = fixture("test-root.pem");
const otherRootPem = fixture("other-root.pem");
const { appId, challenge, attestations } = JSON.parse(fixture("attestations.json"));

const input = (name: string): AttestationInput => ({
  keyId: attestations[name].keyId,
  attestation: new Uint8Array(Buffer.from(attestations[name].attestation, "base64")),
  challenge,
});

const trust = { roots: [testRootPem], appId: appId as string, allowDevelopment: false };
const valid = input("valid");
const otherKeyId = attestations.counterOne.keyId as string;

// Compared by a person with Apple's Private PKI page before APP_ATTEST_MODE=enforce. See docs/API-V1.md.
const EXPECTED_APPLE_ROOT_SHA256 = "1C:B9:82:3B:A2:8B:A6:AD:2D:33:A0:06:94:1D:E2:AE:4F:51:3E:F1:D4:E8:31:B9:F7:E0:FA:7B:62:42:C9:32";

const refusedFor = (reason: AttestReason) => (error: unknown) => {
  assert.ok(error instanceof AttestError, String(error));
  assert.equal(error.reason, reason);
  return true;
};

type Parts = { fmt: unknown; x5c: unknown[]; authData: Uint8Array };

/** The valid attestation with some of its parts swapped. */
function rebuilt(change: (parts: Parts) => Partial<Parts>): AttestationInput {
  const object = isoCBOR.decodeFirst<Map<string, any>>(new Uint8Array(valid.attestation));
  const parts: Parts = { fmt: object.get("fmt"), x5c: object.get("attStmt").get("x5c"), authData: object.get("authData") };
  const next = { ...parts, ...change(parts) };
  const attestation = isoCBOR.encode(new Map<string, any>([["fmt", next.fmt], ["attStmt", new Map([["x5c", next.x5c]])], ["authData", next.authData]]) as any);
  return { ...valid, attestation };
}

test("a valid attestation yields the public key", async () => {
  const out = await verifyAttestation(valid, trust);
  assert.equal(out.environment, "production");
  assert.equal(out.publicKey.length, 65);
  assert.equal(crypto.createHash("sha256").update(out.publicKey).digest("base64"), valid.keyId);
});

test("taking the attestation apart and putting it back together still verifies", async () => {
  await verifyAttestation(rebuilt(() => ({})), trust);
});

test("the right root is found among several, whatever the order", async () => {
  await verifyAttestation(valid, { ...trust, roots: [otherRootPem, testRootPem] });
  await verifyAttestation(valid, { ...trust, roots: [testRootPem, otherRootPem] });
});

const refusals: [string, AttestationInput, Partial<AttestationTrust>, AttestReason][] = [
  ["a chain to a different root with the same name", valid, { roots: [otherRootPem] }, "untrusted_chain"],
  ["a test chain when Apple's root is the one passed in", valid, { roots: [APPLE_APP_ATTEST_ROOT_PEM] }, "untrusted_chain"],
  ["no roots passed in", valid, { roots: [] }, "untrusted_chain"],
  ["another app's ID", valid, { appId: "ABCDE12345.com.example.other" }, "wrong_app"],
  ["a challenge that was not the one attested", { ...valid, challenge: "other" }, {}, "wrong_nonce"],
  ["a key ID that does not match the certificate key", { ...valid, keyId: otherKeyId }, {}, "wrong_key"],
  ["a key ID spelled another way", { ...valid, keyId: valid.keyId.replace(/=$/, "") }, {}, "wrong_key"],
  ["a counter above zero", input("counterOne"), {}, "counter_not_zero"],
  ["a development attestation in production", input("development"), {}, "wrong_environment"],
  ["an environment Apple doesn't use", input("unknownEnvironment"), { allowDevelopment: true }, "wrong_environment"],
  ["garbage bytes", { ...valid, attestation: new Uint8Array([1, 2, 3]) }, {}, "bad_format"],
  ["no bytes", { ...valid, attestation: new Uint8Array() }, {}, "bad_format"],
  ["a certificate with no nonce", input("noNonce"), {}, "wrong_nonce"],
  ["a credential ID for another key", input("otherCredentialId"), {}, "wrong_key"],
  ["a credential public key for another key", input("otherCredentialKey"), {}, "wrong_key"],
  ["a certificate signed by an app's own attested key", input("signedByAnAppKey"), {}, "untrusted_chain"],
  ["another attestation format", rebuilt(() => ({ fmt: "apple" })), {}, "bad_format"],
  ["no certificates", rebuilt(() => ({ x5c: [] })), {}, "bad_format"],
  ["more than four certificates", rebuilt(({ x5c }) => ({ x5c: [...x5c, x5c[1], x5c[1], x5c[1]] })), {}, "bad_format"],
  ["a chain with the intermediate left out", rebuilt(({ x5c }) => ({ x5c: [x5c[0]] })), {}, "untrusted_chain"],
  ["a chain in the wrong order", rebuilt(({ x5c }) => ({ x5c: [x5c[1], x5c[0]] })), {}, "untrusted_chain"],
  ["a certificate that isn't bytes", rebuilt(({ x5c }) => ({ x5c: ["leaf", x5c[1]] })), {}, "bad_format"],
  ["a certificate written as PEM", rebuilt(({ x5c }) => ({ x5c: [new Uint8Array(Buffer.from(new crypto.X509Certificate(x5c[0] as Uint8Array).toString())), x5c[1]] })), {}, "bad_format"],
  ["a certificate with bytes after its end", rebuilt(({ x5c }) => ({ x5c: [new Uint8Array([...(x5c[0] as Uint8Array), 0]), x5c[1]] })), {}, "bad_format"],
  ["a certificate with one signature byte changed", rebuilt(({ x5c }) => {
    const leaf = new Uint8Array(x5c[0] as Uint8Array);
    leaf[leaf.length - 1] ^= 1;
    return { x5c: [leaf, x5c[1]] };
  }), {}, "untrusted_chain"],
  ["authenticator data changed after it was attested", rebuilt(({ authData }) => {
    const changed = new Uint8Array(authData);
    changed[32] ^= 1;
    return { authData: changed };
  }), {}, "wrong_nonce"],
];

for (const [name, attempt, trustOverride, reason] of refusals) {
  test(`refuses ${name}`, async () => {
    await assert.rejects(verifyAttestation(attempt, { ...trust, ...trustOverride }), refusedFor(reason));
  });
}

test("a development attestation is accepted only when the caller allows it", async () => {
  const out = await verifyAttestation(input("development"), { ...trust, allowDevelopment: true });
  assert.equal(out.environment, "development");
});

test("refuses a chain outside any certificate's dates", async (t) => {
  // The leaf ends in 2109, the intermediate in 2117 and the root in 2125. All of them start when they were made.
  for (const [when, trusted] of [["2020-01-01", false], ["2100-01-01", true], ["2112-01-01", false], ["2120-01-01", false], ["2130-01-01", false]] as const) {
    t.mock.timers.enable({ apis: ["Date"], now: new Date(when) });
    const check = verifyAttestation(valid, trust);
    if (trusted) await check;
    else await assert.rejects(check, refusedFor("untrusted_chain"), when);
    t.mock.timers.reset();
  }
});

test("verifying never uses the network, even when a certificate names an address", async (t) => {
  const fetched = t.mock.method(globalThis, "fetch", async () => new Response());
  const connected = t.mock.method(net.Socket.prototype, "connect", () => { throw new Error("no network here"); });
  await verifyAttestation(input("revocationAddress"), trust);
  await assert.rejects(verifyAttestation(input("revocationAddress"), { ...trust, roots: [otherRootPem] }), refusedFor("untrusted_chain"));
  assert.equal(fetched.mock.callCount(), 0);
  assert.equal(connected.mock.callCount(), 0);
});

test("the committed Apple root is the real one", () => {
  const root = new crypto.X509Certificate(APPLE_APP_ATTEST_ROOT_PEM);
  assert.equal(root.fingerprint256, EXPECTED_APPLE_ROOT_SHA256);
  assert.equal(root.subject, "CN=Apple App Attestation Root CA\nO=Apple Inc.\nST=California");
  assert.ok(root.ca && root.verify(root.publicKey));
});
