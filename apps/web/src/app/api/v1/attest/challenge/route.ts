import { v1 } from "@/lib/api-v1/handler";
import { V1Problem } from "@/lib/api-v1/policy";
import { issueChallenge } from "@/lib/app-attest/store";
import { APP_UNAVAILABLE_MESSAGE, integrityMode } from "@/lib/app-integrity";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Gives the app something fresh to sign. Nothing is stored. */
export const POST = v1({ auth: "none", organization: false }, async () => {
  if (integrityMode(process.env) === "closed") throw new V1Problem("unavailable", APP_UNAVAILABLE_MESSAGE);
  return { challenge: issueChallenge() };
});
