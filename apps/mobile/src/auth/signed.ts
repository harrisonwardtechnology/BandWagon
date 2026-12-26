// A sign-in request, signed with App Attest.
import { request } from "../api/client";
import { withAttestRetry } from "../integrity/attest";

/** The body is turned into text once, so what's signed is exactly what's sent. */
export function signedPost<T>(path: string, body: object): Promise<T> {
  const bodyText = JSON.stringify(body);
  return withAttestRetry((headers) => request<T>(path, { method: "POST", bodyText, headers }), "POST", path, bodyText);
}
