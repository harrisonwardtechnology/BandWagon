// The one kind of signature a Wallet pass needs: a detached PKCS #7 (CMS)
// SignedData, RFC 5652, with one RSA signer and SHA-256. Node can sign bytes but
// can't write this envelope, so its DER is written here by hand. This isn't an
// ASN.1 library: it writes exactly this, and reads only a certificate's issuer
// and serial number.
import crypto from "node:crypto";

const SEQUENCE = 0x30;
const SET = 0x31;
const INTEGER = 0x02;
const OCTET_STRING = 0x04;
const UTC_TIME = 0x17;
/** [0], as a wrapper around something or in place of its own tag. */
const CONTEXT_0 = 0xa0;

/** One DER value: its tag, its length and what's in it. */
function der(tag: number, ...parts: Buffer[]): Buffer {
  const content = Buffer.concat(parts);
  if (content.length < 0x80) return Buffer.concat([Buffer.from([tag, content.length]), content]);
  // Longer than 127: how many bytes the length takes, then the length.
  const hex = content.length.toString(16);
  const length = Buffer.from(hex.padStart(hex.length + (hex.length % 2), "0"), "hex");
  return Buffer.concat([Buffer.from([tag, 0x80 | length.length]), length, content]);
}

/** An object identifier, from its encoded bytes in hex. */
const oid = (hex: string) => der(0x06, Buffer.from(hex, "hex"));
const DATA = oid("2a864886f70d010701"); // 1.2.840.113549.1.7.1
const SIGNED_DATA = oid("2a864886f70d010702"); // 1.2.840.113549.1.7.2
const CONTENT_TYPE = oid("2a864886f70d010903"); // 1.2.840.113549.1.9.3
const MESSAGE_DIGEST = oid("2a864886f70d010904"); // 1.2.840.113549.1.9.4
const SIGNING_TIME = oid("2a864886f70d010905"); // 1.2.840.113549.1.9.5
/** SHA-256 has no parameters (RFC 5754), and rsaEncryption's are NULL (RFC 3370). */
const SHA_256 = der(SEQUENCE, oid("608648016503040201")); // 2.16.840.1.101.3.4.2.1
const RSA = der(SEQUENCE, oid("2a864886f70d010101"), Buffer.from([0x05, 0x00])); // 1.2.840.113549.1.1.1
const VERSION_1 = der(INTEGER, Buffer.from([1]));

/** Where the DER value at `at` has its content and where it ends. */
function valueAt(bytes: Buffer, at: number) {
  let length = bytes[at + 1];
  let start = at + 2;
  if (length >= 0x80) {
    const size = length & 0x7f;
    length = bytes.readUIntBE(start, size);
    start += size;
  }
  return { start, end: start + length };
}

/** The issuer and serial number that name a certificate, as it wrote them itself. */
function issuerAndSerialNumber(certificate: Buffer): Buffer {
  // Certificate, then TBSCertificate, which begins: [0] version, serialNumber, signature, issuer.
  let at = valueAt(certificate, valueAt(certificate, 0).start).start;
  const next = () => {
    const value = certificate.subarray(at, valueAt(certificate, at).end);
    at += value.length;
    return value;
  };
  if (certificate[at] === CONTEXT_0) next();
  const serialNumber = next();
  next();
  const issuer = next();
  return der(SEQUENCE, issuer, serialNumber);
}

/** YYMMDDHHMMSSZ, which is what CMS asks for until 2050. */
const utcTime = (date: Date) => der(UTC_TIME, Buffer.from(`${date.toISOString().replace(/\.\d+Z$/, "").replace(/\D/g, "").slice(2)}Z`));

const attribute = (type: Buffer, value: Buffer) => der(SEQUENCE, type, der(SET, value));

/** A signature of `content` that doesn't hold it, with the signer's certificate and the others inside. */
export function signDetached(content: Buffer, signer: { certPem: string; keyPem: string }, extraCertsPem: string[]): Buffer {
  try {
    const [certificate, ...extras] = [signer.certPem, ...extraCertsPem].map((pem) => new crypto.X509Certificate(pem).raw);

    const attributes = Buffer.concat([
      attribute(CONTENT_TYPE, DATA),
      attribute(SIGNING_TIME, utcTime(new Date())),
      attribute(MESSAGE_DIGEST, der(OCTET_STRING, crypto.createHash("sha256").update(content).digest())),
      // DER puts the members of a set in the order of their bytes.
    ].sort(Buffer.compare));
    // What's signed is the attributes as a SET. What's stored is the same bytes with [0] for a tag.
    const signature = crypto.sign("sha256", der(SET, attributes), signer.keyPem);

    const signerInfo = der(SEQUENCE,
      VERSION_1,
      issuerAndSerialNumber(certificate),
      SHA_256,
      der(CONTEXT_0, attributes),
      RSA,
      der(OCTET_STRING, signature),
    );
    const signedData = der(SEQUENCE,
      VERSION_1,
      der(SET, SHA_256),
      der(SEQUENCE, DATA), // no content, which makes it detached
      der(CONTEXT_0, certificate, ...extras),
      der(SET, signerInfo),
    );
    return der(SEQUENCE, SIGNED_DATA, der(CONTEXT_0, signedData));
  } catch {
    // The error could be about the key, so it goes no further.
    throw new Error("The Wallet pass couldn't be signed");
  }
}
