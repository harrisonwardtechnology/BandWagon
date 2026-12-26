/**
 * Checks an App Attest attestation: Apple's word that a key was made inside the
 * Secure Enclave of a real device by our own app. Then checks assertions: the
 * requests that key signs afterwards. Both follow the steps in Apple's
 * "Validating apps that connect to your server".
 *
 * Pure: no database, no environment and no network. The caller passes in the
 * roots to trust. The certificate chain is checked with node:crypto and not
 * with validateCertificatePath from @simplewebauthn/server, which downloads
 * from addresses named inside the certificates it's given and accepts any
 * chain when it's given no roots.
 */
import crypto, { X509Certificate } from "node:crypto";
import { convertCOSEtoPKCS, decodeAttestationObject, getCertificateInfo, isoCBOR, parseAuthenticatorData } from "@simplewebauthn/server/helpers";

export type AttestReason =
  | "bad_format"
  | "untrusted_chain"
  | "wrong_nonce"
  | "wrong_app"
  | "wrong_key"
  | "counter_not_zero"
  | "wrong_environment"
  | "bad_signature"
  | "counter_replayed"
  // The rest come from store.ts, which looks up keys, challenges and settings.
  /** Never registered, revoked, or a development key where those aren't accepted. */
  | "unknown_key"
  /** Not one of ours, expired or used before. */
  | "bad_challenge"
  /** Registering a key that was revoked. */
  | "revoked_key"
  /** The server has no well formed APPLE_TEAM_ID and IOS_BUNDLE_ID, so it can't register any key. */
  | "no_app_id";

export class AttestError extends Error {
  reason: AttestReason;
  constructor(reason: AttestReason) {
    super(`App Attest check refused: ${reason}`);
    this.name = "AttestError";
    this.reason = reason;
  }
}

export type AttestEnvironment = "production" | "development";

export type AttestationInput = {
  /** Base64 of the key's SHA-256, as the device gives it. */
  keyId: string;
  attestation: Uint8Array;
  /** The text the server issued. The app attests its SHA-256. */
  challenge: string;
};

export type AttestationTrust = {
  /** PEM certificates. A chain has to end at one of these. */
  roots: string[];
  /** <team ID>.<bundle ID> */
  appId: string;
  allowDevelopment: boolean;
};

const MAX_CERTIFICATES = 4;
const NONCE_EXTENSION = "1.2.840.113635.100.8.2";
/** SEQUENCE { [1] { OCTET STRING (32 bytes) } }, up to where the 32 bytes start. */
const NONCE_PREFIX = Buffer.from("3024a1220420", "hex");
const AAGUIDS: [AttestEnvironment, Buffer][] = [
  ["production", Buffer.from("appattest\0\0\0\0\0\0\0", "latin1")],
  ["development", Buffer.from("appattestdevelop", "latin1")],
];

const sha256 = (...parts: Uint8Array[]) => crypto.createHash("sha256").update(Buffer.concat(parts)).digest();

function refuseUnless(condition: unknown, reason: AttestReason): asserts condition {
  if (!condition) throw new AttestError(reason);
}

/** Runs a parser over what was sent. Whatever it throws means the bytes weren't what they should be. */
function parse<T>(read: () => T): T {
  try {
    return read();
  } catch {
    throw new AttestError("bad_format");
  }
}

function readCertificate(der: unknown): X509Certificate {
  refuseUnless(der instanceof Uint8Array, "bad_format");
  const certificate = parse(() => new X509Certificate(der));
  // Exactly one DER certificate. PEM and trailing bytes are also readable here,
  // but the nonce is read by a second parser and both have to see the same thing.
  refuseUnless(certificate.raw.equals(der), "bad_format");
  return certificate;
}

function readAttestation(bytes: Uint8Array) {
  return parse(() => {
    const object = decodeAttestationObject(new Uint8Array(bytes));
    const authData: unknown = object.get("authData");
    const x5c: unknown = object.get("attStmt").get("x5c");
    // decodeAttestationObject's types only know the WebAuthn formats.
    refuseUnless((object.get("fmt") as string) === "apple-appattest", "bad_format");
    refuseUnless(authData instanceof Uint8Array, "bad_format");
    refuseUnless(Array.isArray(x5c) && x5c.length > 0 && x5c.length <= MAX_CERTIFICATES, "bad_format");
    // The parser may touch the bytes it reads, so it gets its own copy.
    return { authData, fields: parseAuthenticatorData(new Uint8Array(authData)), certificates: x5c.map(readCertificate) };
  });
}

/** False too when a date can't be read. */
function isCurrent(certificate: X509Certificate, now: number) {
  return Date.parse(certificate.validFrom) <= now && now <= Date.parse(certificate.validTo);
}

function isIssuedBy(certificate: X509Certificate, issuer: X509Certificate) {
  try {
    return issuer.ca && certificate.checkIssued(issuer) && certificate.verify(issuer.publicKey);
  } catch {
    return false; // A key or signature that can't be used
  }
}

/** Each certificate has to be issued by the next one, and the last by a trusted root. */
function chainsToRoot(certificates: X509Certificate[], roots: X509Certificate[]) {
  const now = Date.now();
  return certificates.every((certificate) => isCurrent(certificate, now))
    && certificates.slice(1).every((issuer, i) => isIssuedBy(certificates[i], issuer))
    && roots.some((root) => isCurrent(root, now) && isIssuedBy(certificates[certificates.length - 1], root));
}

/** The nonce extension's value, or null when there isn't exactly one. */
function nonceExtension(certificate: X509Certificate): Buffer | null {
  const { parsedCertificate } = parse(() => getCertificateInfo(new Uint8Array(certificate.raw)));
  const found = parsedCertificate.tbsCertificate.extensions?.filter((extension) => extension.extnID === NONCE_EXTENSION) ?? [];
  return found.length === 1 ? Buffer.from(found[0].extnValue.buffer) : null;
}

/** The certificate's P-256 public key as an uncompressed point: 4, then x, then y. */
function publicKeyPoint(certificate: X509Certificate): Buffer {
  const key = parse(() => certificate.publicKey);
  refuseUnless(key.asymmetricKeyType === "ec" && key.asymmetricKeyDetails?.namedCurve === "prime256v1", "wrong_key");
  const { x, y } = key.export({ format: "jwk" });
  return Buffer.concat([Buffer.from([4]), Buffer.from(x!, "base64url"), Buffer.from(y!, "base64url")]);
}

/** The attested public key (65 bytes). Throws AttestError for anything Apple didn't vouch for. */
export async function verifyAttestation(
  { keyId, attestation, challenge }: AttestationInput,
  trust: AttestationTrust,
): Promise<{ publicKey: Uint8Array; environment: AttestEnvironment }> {
  // Unreadable roots are our own mistake, not the sender's, so that error isn't an AttestError.
  const roots = trust.roots.map((pem) => new X509Certificate(pem));
  const { authData, fields, certificates } = readAttestation(attestation);
  const [leaf] = certificates;

  // Step 1. The certificates lead to a trusted root.
  refuseUnless(chainsToRoot(certificates, roots), "untrusted_chain");

  // Steps 2 to 4. Apple signed this authenticator data for this challenge.
  const nonce = sha256(authData, sha256(Buffer.from(challenge)));
  refuseUnless(nonceExtension(leaf)?.equals(Buffer.concat([NONCE_PREFIX, nonce])), "wrong_nonce");

  // Step 5. The key ID is the hash of the certificate's key. Compared as text so a key has one spelling.
  const publicKey = publicKeyPoint(leaf);
  const keyHash = sha256(publicKey);
  refuseUnless(keyHash.toString("base64") === keyId, "wrong_key");

  // Step 6. The key belongs to our app.
  refuseUnless(sha256(Buffer.from(trust.appId)).equals(fields.rpIdHash), "wrong_app");

  // Step 7. The key has never signed anything.
  refuseUnless(fields.counter === 0, "counter_not_zero");

  // Step 8. The key comes from an environment we accept.
  const environment = AAGUIDS.find(([, aaguid]) => fields.aaguid && aaguid.equals(fields.aaguid))?.[0];
  refuseUnless(environment === "production" || (environment === "development" && trust.allowDevelopment), "wrong_environment");

  // Step 9. The credential inside is this same key, by ID and by value.
  const { credentialID, credentialPublicKey } = fields;
  refuseUnless(credentialID && keyHash.equals(credentialID), "wrong_key");
  refuseUnless(credentialPublicKey && publicKey.equals(parse(() => convertCOSEtoPKCS(credentialPublicKey))), "wrong_key");

  return { publicKey: new Uint8Array(publicKey), environment };
}

export type AssertionInput = {
  assertion: Uint8Array;
  /** What the phone should have signed, from signedPayload. */
  payload: string;
  /** The attested key: 65 bytes, as verifyAttestation returned it. */
  publicKey: Uint8Array;
  storedCount: number;
};

/** An app ID's SHA-256 (32 bytes), flags (1) and a counter (4). */
const AUTHENTICATOR_DATA_BYTES = 37;

/** The text a phone signs for one request. The body is hashed as UTF-8. */
export function signedPayload(method: string, path: string, bodyText: string, challenge: string): string {
  return [method.toUpperCase(), path, sha256(Buffer.from(bodyText)).toString("base64url"), challenge].join("\n");
}

function readAssertion(bytes: Uint8Array) {
  return parse(() => {
    const object: unknown = isoCBOR.decodeFirst(new Uint8Array(bytes));
    refuseUnless(object instanceof Map, "bad_format");
    const signature: unknown = object.get("signature");
    const authenticatorData: unknown = object.get("authenticatorData");
    refuseUnless(signature instanceof Uint8Array && authenticatorData instanceof Uint8Array, "bad_format");
    refuseUnless(authenticatorData.length >= AUTHENTICATOR_DATA_BYTES, "bad_format");
    // Read by position. parseAuthenticatorData expects a key when the flags
    // promise one, and an assertion never carries it.
    const data = Buffer.from(authenticatorData);
    return { signature, authenticatorData: data, appIdHash: data.subarray(0, 32), counter: data.readUInt32BE(33) };
  });
}

/** Throws a plain error, not an AttestError, when the stored key can't be read: that's our mistake and not the sender's. */
function keyFromPoint(point: Uint8Array) {
  const bytes = Buffer.from(point);
  const [x, y] = [bytes.subarray(1, 33), bytes.subarray(33)].map((half) => half.toString("base64url"));
  return crypto.createPublicKey({ key: { kty: "EC", crv: "P-256", x, y }, format: "jwk" });
}

/** The assertion's counter, to be stored. Throws AttestError unless this key signed this payload for our app, for the first time. */
export function verifyAssertion({ assertion, payload, publicKey, storedCount }: AssertionInput, appId: string): { newCount: number } {
  const key = keyFromPoint(publicKey);
  const { signature, authenticatorData, appIdHash, counter } = readAssertion(assertion);

  // The signature is over the nonce, which signing hashes once more.
  const nonce = sha256(authenticatorData, sha256(Buffer.from(payload)));
  refuseUnless(crypto.verify("sha256", nonce, key, signature), "bad_signature");
  refuseUnless(sha256(Buffer.from(appId)).equals(appIdHash), "wrong_app");
  refuseUnless(counter > storedCount, "counter_replayed");
  return { newCount: counter };
}
