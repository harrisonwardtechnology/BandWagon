import crypto from "node:crypto";
import { isoCBOR } from "@simplewebauthn/server/helpers";

const sha256 = (data: crypto.BinaryLike) => crypto.createHash("sha256").update(data).digest();
const b64url = (data: Uint8Array | string) => Buffer.from(data).toString("base64url");

const USER_PRESENT_AND_VERIFIED = 0x05;
const HOLDS_A_NEW_KEY = 0x40;

/** A passkey kept in memory. It answers the way an iPhone does: the origin is https and the RP ID, with no port. */
export function softPasskey() {
  const { privateKey, publicKey } = crypto.generateKeyPairSync("ec", { namedCurve: "P-256" });
  const { x, y } = publicKey.export({ format: "jwk" });
  const coseKey = isoCBOR.encode(new Map<number, number | Uint8Array>([
    [1, 2], [3, -7], [-1, 1],
    [-2, new Uint8Array(Buffer.from(x!, "base64url"))],
    [-3, new Uint8Array(Buffer.from(y!, "base64url"))],
  ]));
  const rawId = crypto.randomBytes(20);
  const id = b64url(rawId);
  const clientData = (type: string, challenge: string, origin: string) => JSON.stringify({ type, challenge, origin, crossOrigin: false });
  const authenticatorData = (rpId: string, flags: number, counter: number, newKey: Uint8Array = Buffer.alloc(0)) => {
    const head = Buffer.alloc(5);
    head.writeUInt8(flags, 0);
    head.writeUInt32BE(counter, 1);
    return Buffer.concat([sha256(rpId), head, newKey]);
  };

  return {
    id,
    /** Answers registration options. */
    register(options: { challenge: string; rp: { id?: string } }, origin = `https://${options.rp.id}`) {
      const length = Buffer.alloc(2);
      length.writeUInt16BE(rawId.length);
      const authData = authenticatorData(options.rp.id!, USER_PRESENT_AND_VERIFIED | HOLDS_A_NEW_KEY, 0, Buffer.concat([Buffer.alloc(16), length, rawId, coseKey]));
      const attestationObject = isoCBOR.encode(new Map<string, unknown>([["fmt", "none"], ["attStmt", new Map()], ["authData", new Uint8Array(authData)]]) as never);
      return {
        id, rawId: id, type: "public-key", clientExtensionResults: {},
        response: { clientDataJSON: b64url(clientData("webauthn.create", options.challenge, origin)), attestationObject: b64url(attestationObject), transports: ["internal", "hybrid"] },
      };
    },
    /** Answers sign-in options. */
    signIn(options: { challenge: string; rpId?: string }, { origin = `https://${options.rpId}`, counter = 0, userHandle }: { origin?: string; counter?: number; userHandle?: string } = {}) {
      const clientDataJSON = clientData("webauthn.get", options.challenge, origin);
      const authData = authenticatorData(options.rpId!, USER_PRESENT_AND_VERIFIED, counter);
      const signature = crypto.sign("sha256", Buffer.concat([authData, sha256(clientDataJSON)]), privateKey);
      return {
        id, rawId: id, type: "public-key", clientExtensionResults: {}, authenticatorAttachment: "platform",
        response: { clientDataJSON: b64url(clientDataJSON), authenticatorData: b64url(authData), signature: b64url(signature), ...(userHandle ? { userHandle } : {}) },
      };
    },
  };
}

/** A registered copy of the app, kept in memory, that signs requests the way App Attest does. */
export function softAppKey(appId: string) {
  const { privateKey, publicKey } = crypto.generateKeyPairSync("ec", { namedCurve: "P-256" });
  const { x, y } = publicKey.export({ format: "jwk" });
  const point = Buffer.concat([Buffer.from([4]), Buffer.from(x!, "base64url"), Buffer.from(y!, "base64url")]);
  let counter = 0;
  return {
    keyId: sha256(point).toString("base64"),
    publicKey: point,
    /** The three headers for one request. */
    sign(path: string, body: string, challenge: string) {
      const tail = Buffer.alloc(5);
      tail.writeUInt32BE(++counter, 1);
      const authData = Buffer.concat([sha256(appId), tail]);
      const payload = ["POST", path, sha256(body).toString("base64url"), challenge].join("\n");
      const signature = crypto.sign("sha256", sha256(Buffer.concat([authData, sha256(payload)])), privateKey);
      const assertion = isoCBOR.encode(new Map([["signature", new Uint8Array(signature)], ["authenticatorData", new Uint8Array(authData)]]));
      return { "x-bandwagon-attest-key": this.keyId, "x-bandwagon-attest-challenge": challenge, "x-bandwagon-attest-assertion": Buffer.from(assertion).toString("base64") };
    },
  };
}
