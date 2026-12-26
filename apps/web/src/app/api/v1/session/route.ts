import { recordAccountAudit } from "@/lib/accounts";
import { sessionFor } from "@/lib/api-v1/communities";
import { v1 } from "@/lib/api-v1/handler";
import { parseBearer } from "@/lib/api-v1/policy";
import { revokeSessionByToken } from "@/lib/auth-service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = v1({ auth: "session", organization: false }, async ({ identity }) => sessionFor(identity!));

/** Signs this phone out. Other phones and the website stay signed in. */
export const DELETE = v1({ auth: "session", organization: false }, async ({ request, identity }) => {
  await revokeSessionByToken(parseBearer(request.headers.get("authorization"))!, ["ios", "android"]);
  await recordAccountAudit({ personId: identity!.personId, action: "app_signed_out", targetType: "auth_session", targetId: identity!.sessionId });
  return { ok: true };
});
