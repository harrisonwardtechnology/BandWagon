// Builds one Apple Wallet pass (.pkpass): pass.json, the pictures, a manifest of
// their hashes and a signature of the manifest. The key names are from Apple's
// Pass, PassFields, PassFieldContent, Pass.Barcodes and Pass.RelevantDates
// reference pages. A pass sits on a phone's lock screen and can be shown to
// anyone, so it says nothing about who, where or which event, and the input has
// no field for any of that. Keep imports relative so tests can load this file.
import crypto from "node:crypto";
import { PASS_ART } from "./art.ts";
import type { WalletConfig } from "./config.ts";
import { signDetached } from "./signed-data.ts";
import { storedZip } from "./stored-zip.ts";

export type RidePassInput = {
  /** What a phone knows the pass by. Never the code or made from it. */
  serial: string;
  /** The exact text inside the QR. */
  code: string;
  /** Null when nobody has set a time. */
  pickupAt: Date | null;
  /** When the code stops working. Null when the ride has no time. */
  closesAt: Date | null;
  riderNumber: number;
  /** How many riders the family has on the ride. */
  riderCount: number;
};

/** Apple asks for the hours and minutes and takes the seconds, but doesn't mention parts of one. */
const isoTime = (time: Date) => time.toISOString().replace(/\.\d+Z$/, "Z");

/** The fields on the front. Apple allows one large one and up to four small ones. */
function fields({ pickupAt, riderNumber, riderCount }: RidePassInput) {
  return {
    primaryFields: [{ key: "pass", label: "Ride Pass", value: "Show This to Your Driver" }],
    ...(riderCount > 1 ? { secondaryFields: [{ key: "rider", label: "For", value: `Rider ${riderNumber} of ${riderCount}` }] } : {}),
    // The phone writes the time in its own time zone and language.
    ...(pickupAt ? { auxiliaryFields: [{ key: "pickup", label: "Pickup", value: isoTime(pickupAt), dateStyle: "PKDateStyleMedium", timeStyle: "PKDateStyleShort" }] } : {}),
  };
}

function passJson(input: RidePassInput, { passTypeId, teamId }: WalletConfig) {
  const { serial, code, pickupAt, closesAt } = input;
  return {
    formatVersion: 1,
    passTypeIdentifier: passTypeId,
    teamIdentifier: teamId,
    serialNumber: serial,
    organizationName: "BandWagon",
    description: "BandWagon Ride Pass",
    logoText: "BandWagon",
    // Takes away the Share button. It can't stop a screenshot.
    sharingProhibited: true,
    // White on navy with gold labels, from docs/BRANDING.md.
    foregroundColor: "rgb(255, 255, 255)",
    backgroundColor: "rgb(7, 26, 51)",
    labelColor: "rgb(245, 168, 0)",
    // relevantDates took the place of relevantDate, which Apple has deprecated. iOS 18 and later read it.
    ...(pickupAt ? { relevantDates: [{ date: isoTime(pickupAt) }] } : {}),
    ...(closesAt ? { expirationDate: isoTime(closesAt) } : {}),
    barcodes: [{ format: "PKBarcodeFormatQR", message: code, messageEncoding: "iso-8859-1" }],
    generic: fields(input),
  };
}

/** The bytes of a signed pass. They hold a code that checks a rider in, so never log or report them. */
export function buildRidePass(input: RidePassInput, config: WalletConfig): Buffer {
  const source = [{ name: "pass.json", data: Buffer.from(JSON.stringify(passJson(input, config))) }, ...PASS_ART];
  // SHA-1 is what Apple's format says. The signature over the list has its own digest, config.digest.
  const hashes = source.map(({ name, data }) => [name, crypto.createHash("sha1").update(data).digest("hex")]);
  const manifest = Buffer.from(JSON.stringify(Object.fromEntries(hashes)));
  return storedZip([...source, { name: "manifest.json", data: manifest }, { name: "signature", data: signDetached(manifest, config, [config.wwdrPem], config.digest) }]);
}
