import { v1 } from "@/lib/api-v1/handler";
import { badInput } from "@/lib/api-v1/policy";
import { passkeyRegisterRequest } from "@/lib/api-v1/schemas";
import { finishPasskeyRegistrationForApp } from "@/lib/passkeys";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Finishes adding a passkey. It then works in the app, on the product site and on every community address. */
export const POST = v1({ auth: "session", organization: false }, async ({ identity, body }) => {
  const input = passkeyRegisterRequest.safeParse(body);
  if (!input.success) throw badInput();
  return { passkey: await finishPasskeyRegistrationForApp(identity!, input.data) };
});
