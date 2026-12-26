import { v1 } from "@/lib/api-v1/handler";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Lets the app check its sign-in and community before loading anything else. */
export const GET = v1({ auth: "session", organization: true }, async ({ organizationId }) => ({ ok: true, organizationId }));
