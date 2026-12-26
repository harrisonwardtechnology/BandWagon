import assert from "node:assert/strict";
import crypto from "node:crypto";
import { readFileSync } from "node:fs";
import net from "node:net";
import test from "node:test";
import { isoCBOR } from "@simplewebauthn/server/helpers";
import { readBodyText } from "../src/lib/api-v1/policy.ts";
import { APPLE_APP_ATTEST_ROOT_PEM, appleRootIsIntact } from "../src/lib/app-attest/apple-root.ts";
import { AttestError, signedPayload, verifyAssertion, verifyAttestation, type AttestationInput, type AttestationTrust, type AttestReason } from "../src/lib/app-attest/verify.ts";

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

test("the root's self-check notices a missing, broken or swapped certificate", () => {
  assert.equal(appleRootIsIntact(), true);
  for (const pem of ["", "not a certificate", APPLE_APP_ATTEST_ROOT_PEM.replace("MIIC", "MIID"), testRootPem]) {
    assert.equal(appleRootIsIntact(pem), false, pem.slice(0, 40));
  }
});

// ---- Signed Requests ----

const { method, path, publicKeys, assertions } = JSON.parse(fixture("assertions.json"));
const bytesOf = (base64: string) => new Uint8Array(Buffer.from(base64, "base64"));
const publicKey = bytesOf(publicKeys.valid);
const signed = (name: string) => ({
  assertion: bytesOf(assertions[name].assertion),
  payload: signedPayload(method, path, Buffer.from(assertions[name].body, "base64").toString(), assertions[name].challenge),
  publicKey,
  storedCount: 0,
});
const first = signed("first");

test("the signed text is the method, path, body hash and challenge on four lines", () => {
  // SHA-256 of nothing, in base64url.
  assert.equal(signedPayload("post", "/api/v1/ping", "", "abc"), "POST\n/api/v1/ping\n47DEQpj8HBSa-_TImW-5JCeuQeRkm5NMpJWZG3hSuFU\nabc");
});

test("the key that signs requests is the one that was attested", async () => {
  assert.deepEqual((await verifyAttestation(valid, trust)).publicKey, publicKey);
});

test("a valid assertion passes and moves the counter", () => {
  assert.deepEqual(verifyAssertion(first, appId), { newCount: 1 });
  assert.deepEqual(verifyAssertion({ ...signed("second"), storedCount: 1 }, appId), { newCount: 2 });
  assert.deepEqual(verifyAssertion({ ...signed("highestCount"), storedCount: 0xfffffffe }, appId), { newCount: 0xffffffff });
});

test("the same assertion again is a replay, and so is any count that isn't higher", () => {
  assert.throws(() => verifyAssertion({ ...first, storedCount: 1 }, appId), refusedFor("counter_replayed"));
  assert.throws(() => verifyAssertion({ ...first, storedCount: 5 }, appId), refusedFor("counter_replayed"));
  assert.throws(() => verifyAssertion(signed("countZero"), appId), refusedFor("counter_replayed"));
});

test("a different method, path, body or challenge breaks the signature", () => {
  const { challenge } = assertions.first;
  const body = Buffer.from(assertions.first.body, "base64").toString();
  for (const payload of [
    signedPayload("GET", path, body, challenge),
    signedPayload("POST", "/api/v1/session", body, challenge),
    signedPayload("POST", `${path}/`, body, challenge),
    signedPayload("POST", path, `${body} `, challenge),
    signedPayload("POST", path, "", challenge),
    signedPayload("POST", path, body, "x"),
    signedPayload("POST", path, body, assertions.second.challenge),
  ]) {
    assert.throws(() => verifyAssertion({ ...first, payload }, appId), refusedFor("bad_signature"), payload);
  }
});

test("another key's signature and another app's ID are refused", () => {
  assert.throws(() => verifyAssertion({ ...first, publicKey: bytesOf(publicKeys.development) }, appId), refusedFor("bad_signature"));
  assert.throws(() => verifyAssertion(signed("development"), appId), refusedFor("bad_signature"));
  assert.throws(() => verifyAssertion(first, "ABCDE12345.com.example.other"), refusedFor("wrong_app"));
});

/** The first assertion with some of its parts swapped. */
function reassembled(change: { signature?: unknown; authenticatorData?: unknown }) {
  const parts = isoCBOR.decodeFirst<Map<string, any>>(new Uint8Array(first.assertion));
  for (const [name, value] of Object.entries(change)) parts.set(name, value);
  return { ...first, assertion: isoCBOR.encode(parts as any) };
}

test("any changed byte of the signed data is refused", () => {
  const { authenticatorData } = Object.fromEntries(isoCBOR.decodeFirst<Map<string, Uint8Array>>(new Uint8Array(first.assertion)));
  assert.deepEqual(verifyAssertion(reassembled({}), appId), { newCount: 1 });
  for (let i = 0; i < authenticatorData.length; i++) {
    const changed = new Uint8Array(authenticatorData);
    changed[i] ^= 1;
    assert.throws(() => verifyAssertion(reassembled({ authenticatorData: changed }), appId), refusedFor("bad_signature"), `byte ${i}`);
  }
});

test("anything that isn't an assertion is refused", () => {
  const cbor = (value: unknown) => isoCBOR.encode(value as any);
  for (const assertion of [new Uint8Array(), new Uint8Array([1, 2, 3]), new Uint8Array(300).fill(0x81), cbor("text"), cbor([1]), cbor(new Map()), first.assertion.slice(0, -1)]) {
    assert.throws(() => verifyAssertion({ ...first, assertion }, appId), refusedFor("bad_format"), Buffer.from(assertion).toString("hex"));
  }
  for (const change of [{ signature: "text" }, { signature: undefined }, { authenticatorData: "text" }, { authenticatorData: new Uint8Array(36) }]) {
    assert.throws(() => verifyAssertion(reassembled(change), appId), refusedFor("bad_format"));
  }
  for (const signature of [new Uint8Array(), new Uint8Array([1, 2, 3]), new Uint8Array(64)]) {
    assert.throws(() => verifyAssertion(reassembled({ signature }), appId), refusedFor("bad_signature"));
  }
});

test("a stored key that can't be read is our fault, not a refusal", () => {
  assert.throws(() => verifyAssertion({ ...first, publicKey: new Uint8Array(65) }, appId), (error) => !(error instanceof AttestError));
});

for (const name of ["byteOrderMark", "invalidUtf8"]) {
  test(`a body whose bytes are lost when it's read as text fails its signature: ${name}`, async () => {
    const bytes = bytesOf(assertions[name].body);
    const { challenge } = assertions[name];
    // The phone did sign these exact bytes...
    const bodyHash = crypto.createHash("sha256").update(bytes).digest("base64url");
    assert.deepEqual(verifyAssertion({ ...signed(name), payload: `${method}\n${path}\n${bodyHash}\n${challenge}` }, appId), { newCount: 1 });
    // ...but the server hashes the text it read, which is no longer them.
    const text = await readBodyText(new Request(`https://bandwagon.club${path}`, { method, body: bytes }));
    assert.throws(() => verifyAssertion({ ...signed(name), payload: signedPayload(method, path, text, challenge) }, appId), refusedFor("bad_signature"));
  });
}
