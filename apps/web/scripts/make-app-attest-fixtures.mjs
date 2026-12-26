// Makes the App Attest test fixtures in tests/fixtures/app-attest. They're made
// once and committed, so the tests never need openssl. Every value is made up,
// and every private key is thrown away when this finishes.
//
//   node scripts/make-app-attest-fixtures.mjs
//
// Real attestations chain to Apple's root. These chain to a test root that only
// the tests pass to the verifier.
import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { isoCBOR } from "@simplewebauthn/server/helpers";

const APP_ID = "ABCDE12345.club.bandwagon.app";
// Signs the fixture challenge, so the tests can also register a fixture key.
const AUTH_SECRET = "app-attest-fixture-auth-secret-not-used-anywhere";
const CHALLENGE_EXPIRES = Date.UTC(2100, 0, 1);

const out = fileURLToPath(new URL("../tests/fixtures/app-attest/", import.meta.url));
const work = fs.mkdtempSync(path.join(os.tmpdir(), "app-attest-"));
const file = (name) => path.join(work, name);
const openssl = (...args) => execFileSync("openssl", args, { stdio: ["ignore", "pipe", "pipe"] });
const sha256 = (...parts) => crypto.createHash("sha256").update(Buffer.concat(parts)).digest();
const der = (name) => new crypto.X509Certificate(fs.readFileSync(file(`${name}.pem`))).raw;

// No key identifiers, so a chain to the wrong key can only be caught by its signature.
const NO_KEY_IDS = "subjectKeyIdentifier=none\nauthorityKeyIdentifier=none\n";
const CA = `${NO_KEY_IDS}basicConstraints=critical,CA:TRUE\nkeyUsage=critical,keyCertSign,cRLSign\n`;
const LEAF = `${NO_KEY_IDS}basicConstraints=critical,CA:FALSE\nkeyUsage=critical,digitalSignature\n`;

function newKey(name, namedCurve) {
  const { privateKey, publicKey } = crypto.generateKeyPairSync("ec", { namedCurve });
  fs.writeFileSync(file(`${name}.key`), privateKey.export({ type: "pkcs8", format: "pem" }));
  const { x, y } = publicKey.export({ format: "jwk" });
  return { x: Buffer.from(x, "base64url"), y: Buffer.from(y, "base64url") };
}

/** Signs a certificate for an existing key. Without an issuer it signs itself. */
function certify(name, subject, extensions, days, issuer) {
  fs.writeFileSync(file(`${name}.ext`), extensions);
  openssl("req", "-new", "-key", file(`${name}.key`), "-subj", subject, "-out", file(`${name}.csr`));
  const signer = issuer ? ["-CA", file(`${issuer}.pem`), "-CAkey", file(`${issuer}.key`)] : ["-signkey", file(`${name}.key`)];
  openssl("x509", "-req", "-sha384", "-in", file(`${name}.csr`), ...signer, "-set_serial", `0x${crypto.randomBytes(8).toString("hex").replace(/^./, "1")}`,
    "-days", String(days), "-extfile", file(`${name}.ext`), "-out", file(`${name}.pem`));
}

/** A challenge the way the server issues one, good until 2100. */
function newChallenge() {
  const bytes = Buffer.alloc(24);
  crypto.randomFillSync(bytes, 0, 16);
  bytes.writeBigUInt64BE(BigInt(CHALLENGE_EXPIRES), 16);
  const payload = bytes.toString("base64url");
  return `${payload}.${crypto.createHmac("sha256", AUTH_SECRET).update(`attest-challenge:${payload}`).digest("hex")}`;
}

const challenge = newChallenge();

const point = ({ x, y }) => Buffer.concat([Buffer.from([4]), x, y]);
const coseKey = ({ x, y }) => Buffer.from(isoCBOR.encode(new Map([[1, 2], [3, -7], [-1, 1], [-2, new Uint8Array(x)], [-3, new Uint8Array(y)]])));

function attest(name, options = {}) {
  const key = newKey(name, "P-256");
  const keyId = sha256(point(key));
  const credentialId = options.credentialId ?? keyId;
  const counter = Buffer.alloc(4);
  counter.writeUInt32BE(options.counter ?? 0);
  const length = Buffer.alloc(2);
  length.writeUInt16BE(credentialId.length);
  const authData = Buffer.concat([
    sha256(Buffer.from(APP_ID)), Buffer.from([0x40]), counter, Buffer.from(options.aaguid ?? "appattest\0\0\0\0\0\0\0", "latin1"),
    length, credentialId, coseKey(options.credentialKey ?? key),
  ]);
  const nonce = sha256(authData, sha256(Buffer.from(challenge)));
  // SEQUENCE { [1] { OCTET STRING nonce } }
  const nonceExtension = options.leaveOutNonce ? "" : `1.2.840.113635.100.8.2=DER:3024a1220420${nonce.toString("hex")}\n`;
  const issuer = options.issuer ?? "intermediate";
  certify(name, `/CN=${keyId.toString("hex")}/OU=AAA Certification/O=Fixture/ST=Texas`, LEAF + nonceExtension + (options.extensions ?? ""), 30000, issuer);
  const chain = options.issuer ? [name, issuer, "intermediate"] : [name, issuer];
  const attestation = isoCBOR.encode(new Map([
    ["fmt", "apple-appattest"],
    ["attStmt", new Map([["x5c", chain.map((cert) => new Uint8Array(der(cert)))], ["receipt", new Uint8Array([1, 2, 3])]])],
    ["authData", new Uint8Array(authData)],
  ]));
  return { keyId: keyId.toString("base64"), attestation: Buffer.from(attestation).toString("base64") };
}

const REQUEST = { method: "POST", path: "/api/v1/auth/code/request" };
const BODY = Buffer.from('{"identifier":"someone@example.org"}');

/**
 * A request signed the way the phone does it. What gets signed is written out
 * here and not imported from src, so the fixtures pin the format down.
 */
function sign(keyName, signedChallenge, count, body = BODY) {
  const counter = Buffer.alloc(4);
  counter.writeUInt32BE(count);
  // 0x40 says a key follows, and none does, so a WebAuthn parser can't read this.
  const authenticatorData = Buffer.concat([sha256(Buffer.from(APP_ID)), Buffer.from([0x40]), counter]);
  const text = `${REQUEST.method}\n${REQUEST.path}\n${sha256(body).toString("base64url")}\n${signedChallenge}`;
  const nonce = sha256(authenticatorData, sha256(Buffer.from(text)));
  // sign() hashes the nonce once more, and so does Apple.
  const signature = crypto.sign("sha256", nonce, fs.readFileSync(file(`${keyName}.key`)));
  const assertion = isoCBOR.encode(new Map([["signature", new Uint8Array(signature)], ["authenticatorData", new Uint8Array(authenticatorData)]]));
  return { challenge: signedChallenge, count, body: body.toString("base64"), assertion: Buffer.from(assertion).toString("base64") };
}

try {
  // The two roots share a name, so only the signature tells them apart.
  const ROOT = "/CN=Fixture App Attestation Root CA/O=Fixture/ST=Texas";
  for (const name of ["root", "other-root"]) {
    newKey(name, "P-384");
    certify(name, ROOT, CA, 36000);
  }
  newKey("intermediate", "P-384");
  certify("intermediate", "/CN=Fixture App Attestation CA 1/O=Fixture/ST=Texas", CA, 33000, "root");

  const attestations = {
    valid: attest("valid"),
    counterOne: attest("counterOne", { counter: 1 }),
    development: attest("development", { aaguid: "appattestdevelop" }),
    unknownEnvironment: attest("unknownEnvironment", { aaguid: "somethingelse\0\0\0" }),
    otherCredentialId: attest("otherCredentialId", { credentialId: crypto.randomBytes(32) }),
    otherCredentialKey: attest("otherCredentialKey", { credentialKey: newKey("spare", "P-256") }),
    noNonce: attest("noNonce", { leaveOutNonce: true }),
    // Names an address to download a revocation list from. Nothing may fetch it.
    revocationAddress: attest("revocationAddress", { extensions: "crlDistributionPoints=URI:http://crl.example.invalid/fixture.crl\n" }),
    // A real app key, whose certificate is good, used to sign a certificate for another key.
    signedByAnAppKey: attest("signedByAnAppKey", { issuer: "valid" }),
  };

  const [one, two] = [newChallenge(), newChallenge()];
  const assertions = {
    first: sign("valid", one, 1),
    second: sign("valid", two, 2),
    sameCount: sign("valid", two, 1),
    countZero: sign("valid", one, 0),
    highestCount: sign("valid", one, 0xffffffff),
    // Bodies whose bytes the server can't get back from the text it reads.
    byteOrderMark: sign("valid", one, 1, Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), BODY])),
    invalidUtf8: sign("valid", one, 1, Buffer.from('{"identifier":"some\xffone@example.org"}', "latin1")),
    // Good in every way, for the key named "development".
    development: sign("development", one, 1),
  };
  const publicKeyOf = (name) => {
    const { x, y } = crypto.createPublicKey(fs.readFileSync(file(`${name}.key`))).export({ format: "jwk" });
    return point({ x: Buffer.from(x, "base64url"), y: Buffer.from(y, "base64url") }).toString("base64");
  };
  const publicKeys = { valid: publicKeyOf("valid"), development: publicKeyOf("development") };

  fs.mkdirSync(out, { recursive: true });
  fs.copyFileSync(file("root.pem"), path.join(out, "test-root.pem"));
  fs.copyFileSync(file("other-root.pem"), path.join(out, "other-root.pem"));
  fs.writeFileSync(path.join(out, "attestations.json"), `${JSON.stringify({ appId: APP_ID, authSecret: AUTH_SECRET, challenge, attestations }, null, 2)}\n`);
  fs.writeFileSync(path.join(out, "assertions.json"), `${JSON.stringify({ ...REQUEST, publicKeys, assertions }, null, 2)}\n`);
} finally {
  fs.rmSync(work, { recursive: true, force: true });
}
