import { v1 } from "@/lib/api-v1/handler";
import { badInput, V1Problem } from "@/lib/api-v1/policy";
import { attestRegisterRequest } from "@/lib/api-v1/schemas";
import { appAttestTrust, registerKey } from "@/lib/app-attest/store";
import { APP_UNAVAILABLE_MESSAGE, integrityMode } from "@/lib/app-integrity";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Registers an app install's key once Apple's attestation for it checks out. One answer for every refusal. */
export const POST = v1({ auth: "none", organization: false }, async ({ body }) => {
  // Pass process.env whole, so the server's own settings are read and not ones baked into the build.
  if (integrityMode(process.env) === "closed") throw new V1Problem("unavailable", APP_UNAVAILABLE_MESSAGE);

  const input = attestRegisterRequest.safeParse(body);
  if (!input.success) throw badInput();
  const { keyId, attestation, challenge } = input.data;
  const registered = await registerKey({ keyId, attestation: Buffer.from(attestation, "base64"), challenge }, appAttestTrust(process.env));
  if (!registered) throw new V1Problem("not_allowed", "This copy of BandWagon can't be checked. Update the app and try again.");
  return { ok: true };
});
