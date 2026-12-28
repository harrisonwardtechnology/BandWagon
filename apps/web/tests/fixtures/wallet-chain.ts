// A throwaway certificate chain in the shape of Apple's, made with the openssl
// command line tool each time a test runs, so no certificate or key is ever in
// the repo. The root and the middle one stand in for Apple's.
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

export const PASS_TYPE_ID = "pass.org.example.ride";
export const TEAM_ID = "ABCDE12345";

const missing = [["openssl", "version"], ["python3", "--version"]].filter(([tool, argument]) => spawnSync(tool, [argument]).status !== 0).map(([tool]) => tool);
// In CI a skip would pass for a run, so a missing tool fails there.
if (missing.length && process.env.CI) throw new Error(`The Wallet pass tests need tools that are not on the path: ${missing.join(" and ")}`);
/** False, or why the tests that make or read a pass can't run here. */
export const noWalletTools = missing.length ? `not on the path: ${missing.join(" and ")}` : false;

export function makeWalletChain() {
  const dir = mkdtempSync(join(tmpdir(), "bandwagon-wallet-"));
  const path = (name: string) => join(dir, name);
  const read = (name: string) => readFileSync(path(name), "utf8");
  const openssl = (...args: string[]) => execFileSync("openssl", args, { cwd: dir, stdio: ["ignore", "pipe", "pipe"] });

  writeFileSync(path("ca.ext"), "basicConstraints=critical,CA:TRUE\nkeyUsage=critical,keyCertSign,cRLSign\nsubjectKeyIdentifier=hash\n");
  writeFileSync(path("leaf.ext"), "basicConstraints=CA:FALSE\nkeyUsage=digitalSignature\n");

  /** Makes <name>.pem and <name>.key. Without an issuer it signs itself. */
  const certificate = (name: string, subject: string, { issuer, ca = false, key = ["-algorithm", "RSA", "-pkeyopt", "rsa_keygen_bits:2048"] }: { issuer?: string; ca?: boolean; key?: string[] } = {}) => {
    openssl("genpkey", ...key, "-out", `${name}.key`);
    openssl("req", "-new", "-key", `${name}.key`, "-subj", subject, "-out", `${name}.csr`);
    const signedBy = issuer ? ["-CA", `${issuer}.pem`, "-CAkey", `${issuer}.key`, "-CAcreateserial"] : ["-signkey", `${name}.key`];
    openssl("x509", "-req", "-in", `${name}.csr`, ...signedBy, "-sha256", "-days", ca ? "3650" : "365", "-extfile", ca ? "ca.ext" : "leaf.ext", "-out", `${name}.pem`);
    return { cert: read(`${name}.pem`), key: read(`${name}.key`) };
  };

  const subject = (passTypeId: string, team: string) => `/UID=${passTypeId}/CN=Pass Type ID: ${passTypeId}/OU=${team}/O=Example Rides/C=US`;
  const root = certificate("root", "/CN=Test Root/O=Example Authority/C=US", { ca: true });
  const wwdr = certificate("wwdr", "/CN=Test Developer Relations/OU=G4/O=Example Authority/C=US", { issuer: "root", ca: true });
  const leaf = certificate("leaf", subject(PASS_TYPE_ID, TEAM_ID), { issuer: "wwdr" });

  return {
    dir,
    path,
    openssl,
    root,
    wwdr,
    leaf,
    /** Another certificate from the same authority, for a mistake somebody could make. */
    another: (name: string, { passTypeId = PASS_TYPE_ID, team = TEAM_ID, issuer = "wwdr", key }: { passTypeId?: string; team?: string; issuer?: string; key?: string[] } = {}) =>
      certificate(name, subject(passTypeId, team), { issuer, key }),
    settings: {
      WALLET_MODE: "on",
      WALLET_PASS_TYPE_ID: PASS_TYPE_ID,
      WALLET_PASS_CERT: leaf.cert,
      WALLET_PASS_KEY: leaf.key,
      WALLET_WWDR_CERT: wwdr.cert,
      APPLE_TEAM_ID: TEAM_ID,
    },
    /** Whether openssl accepts the signature over the content, trusting only the root. */
    verifies(signature: Buffer, content: Buffer) {
      writeFileSync(path("signature"), signature);
      writeFileSync(path("content"), content);
      return spawnSync("openssl", ["cms", "-verify", "-binary", "-inform", "DER", "-in", "signature", "-content", "content", "-CAfile", "root.pem", "-out", "verified"], { cwd: dir }).status === 0;
    },
    remove: () => rmSync(dir, { recursive: true, force: true }),
  };
}

/** The files in a zip, read by Python's own zip reader, which checks each CRC-32. */
export function unzipWithPython(zip: Buffer): Record<string, Buffer> {
  const script = "import sys,io,json,base64,zipfile\nz=zipfile.ZipFile(io.BytesIO(sys.stdin.buffer.read()))\nassert z.testzip() is None\nassert all(i.compress_type==0 for i in z.infolist())\nprint(json.dumps([[i.filename,base64.b64encode(z.read(i)).decode()] for i in z.infolist()]))";
  const listed = JSON.parse(execFileSync("python3", ["-I", "-c", script], { input: zip, encoding: "utf8" })) as [string, string][];
  return Object.fromEntries(listed.map(([name, data]) => [name, Buffer.from(data, "base64")]));
}
