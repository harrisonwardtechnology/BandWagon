// Passkeys: signing in with one, and adding one once signed in. The site a
// passkey belongs to comes from the server's options, never from the app.
import * as Passkeys from "react-native-passkeys";

import type { CodeVerifyResponse, PasskeyOptionsResponse } from "../api/types";
import { withSystemSheet } from "../session/sheets";
import { authedRequest } from "../session/store";
import { clearPending } from "./code";
import { signInDevice } from "./device";
import { signedPost } from "./signed";

/** The person closed the passkey sheet. Screens say nothing about it. */
export class PasskeyCancelled extends Error {}

async function fromSheet<T>(sheet: () => Promise<T | null>): Promise<T> {
  const answer = await withSystemSheet(sheet).catch((error: { code?: unknown }) => {
    if (error?.code === "ERR_USER_CANCELLED") throw new PasskeyCancelled();
    throw error;
  });
  if (!answer) throw new PasskeyCancelled();
  return answer;
}

/** Signs in with a passkey and gives back the session token. */
export async function signInWithPasskey(): Promise<string> {
  const { flowId, options } = await signedPost<PasskeyOptionsResponse>("/api/v1/auth/passkey/options", {});
  const response = await fromSheet(() => Passkeys.get(options as unknown as Parameters<typeof Passkeys.get>[0]));
  const { token } = await signedPost<CodeVerifyResponse>("/api/v1/auth/passkey/verify", {
    flowId,
    response,
    device: signInDevice(),
  });
  await clearPending();
  return token;
}

/** Adds a passkey to the signed-in account. The server allows it for 10 minutes after sign-in. */
export async function addPasskey(): Promise<void> {
  const { flowId, options } = await authedRequest<PasskeyOptionsResponse>("/api/v1/passkeys/options", { method: "POST" });
  const response = await fromSheet(() => Passkeys.create(options as unknown as Parameters<typeof Passkeys.create>[0]));
  await authedRequest("/api/v1/passkeys/verify", { method: "POST", body: { flowId, response } });
}
