import { v1 } from "@/lib/api-v1/handler";
import { startPasskeyRegistrationForApp } from "@/lib/passkeys";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Starts adding a passkey. The person has to have signed in within the last ten minutes. */
export const POST = v1({ auth: "session", organization: false }, ({ identity }) => startPasskeyRegistrationForApp(identity!));
